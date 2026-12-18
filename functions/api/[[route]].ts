import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { handle } from 'hono/cloudflare-pages';
import type { CustomerWithRep, Env, Inquiry, LeadInput, SalesRep, SettingsMap } from './types';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  hashPassword,
  issueAdminToken,
  recordLoginFailure,
  timingSafeEqual,
  verifyAdminToken,
  verifyPassword,
} from './services/auth';
import {
  FEATURE_FLAG_KEYS,
  getSettingsMap,
  isFeatureEnabled,
  parseCsvList,
  sanitizePublicSettings,
  upsertSettings,
} from './services/settings';
import {
  cleanText,
  getCustomerWithRepById,
  normalizeCompany,
  normalizeEmail,
  normalizeGrade,
  normalizePhone,
  processIncomingLead,
  searchCustomersRealtime,
} from './services/dedup';
import {
  buildForwardText,
  sendAssignNotification,
  sendDualNotifications,
  sendTestNotifications,
} from './services/notify';
import { ensureSchemaUpToDate } from './services/migrate';
import { inferCountryFromPhone } from './services/country';
import {
  buildForwardEmailContent,
  dispatchEmail,
  parseEmailList,
} from './services/email';

export const app = new Hono<{ Bindings: Env }>().basePath('/api');

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-API-Secret'],
  })
);

app.use('*', async (c, next) => {
  if (c.req.method !== 'OPTIONS' && c.env?.DB) {
    await ensureSchemaUpToDate(c.env.DB);
  }
  await next();
});

app.onError((err, c) => {
  console.error('[SoloTrade API Error]', err);
  return c.json(
    {
      ok: false,
      error: err instanceof Error ? err.message : 'Internal server error',
    },
    500
  );
});

app.get('/health', (c) => c.json({ ok: true, service: 'solotrade-crm', version: '2.1.0' }));

function getClientIp(c: { req: { header: (name: string) => string | undefined } }): string {
  return (
    c.req.header('CF-Connecting-IP') ||
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function isValidIsoDate(val?: string | null): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

function buildDateWhere(
  colExpr: string,
  dateRange?: string,
  dateFrom?: string,
  dateTo?: string
): { sql: string | null; bindings: string[] } {
  const parts: string[] = [];
  const bindings: string[] = [];

  if (isValidIsoDate(dateFrom)) {
    parts.push(`${colExpr} >= ?`);
    bindings.push(`${dateFrom.trim()} 00:00:00`);
  }
  if (isValidIsoDate(dateTo)) {
    parts.push(`${colExpr} <= ?`);
    bindings.push(`${dateTo.trim()} 23:59:59`);
  }

  if (parts.length > 0) {
    return { sql: parts.join(' AND '), bindings };
  }

  if (dateRange === 'today') {
    return { sql: `${colExpr} >= datetime('now', 'start of day')`, bindings: [] };
  }
  if (dateRange === '7d') {
    return { sql: `${colExpr} >= datetime('now', '-7 days')`, bindings: [] };
  }
  if (dateRange === '30d') {
    return { sql: `${colExpr} >= datetime('now', '-30 days')`, bindings: [] };
  }
  return { sql: null, bindings: [] };
}

function extractUrlPath(rawUrl?: string | null): string {
  if (!rawUrl) return '未记录页面';
  try {
    const u = new URL(rawUrl);
    return u.pathname || '/';
  } catch {
    return rawUrl.split('?')[0] || '未记录页面';
  }
}

// 1. 管理员登录鉴权
app.post('/auth/login', async (c) => {
  const ip = getClientIp(c);
  const limit = await checkLoginRateLimit(c.env.DB, ip);
  if (!limit.allowed) {
    return c.json(
      {
        ok: false,
        error: `密码连续错误次数过多，请 ${Math.ceil(limit.retryAfterSeconds / 60)} 分钟后重试`,
      },
      429
    );
  }

  const body = await c.req.json<{ password?: string }>().catch(() => ({ password: '' }));
  const password = typeof body.password === 'string' ? body.password : '';
  let settings = await getSettingsMap(c.env.DB);

  const check = await verifyPassword(password, settings.admin_password);
  if (!check.valid) {
    const fail = await recordLoginFailure(c.env.DB, ip);
    const hint = fail.locked
      ? '密码连续输错 5 次，已临时锁定 5 分钟'
      : `管理员密码错误（还可重试 ${fail.remainingAttempts} 次）`;
    return c.json({ ok: false, error: hint }, fail.locked ? 429 : 401);
  }

  await clearLoginFailures(c.env.DB, ip);

  if (check.needsUpgrade) {
    const hashed = await hashPassword(password);
    await upsertSettings(c.env.DB, { admin_password: hashed });
    settings = { ...settings, admin_password: hashed };
  }

  const { token, expiresAt } = await issueAdminToken(c.env, settings);
  return c.json({ ok: true, token, expiresAt });
});

// 2. WordPress Fluent Forms Pro & Catalog / Ads Webhook 接收入口
app.post('/webhook/lead', async (c) => {
  const secretHeader = c.req.header('X-API-Secret') ?? '';
  const settings = await getSettingsMap(c.env.DB);

  if (!secretHeader || !timingSafeEqual(secretHeader, settings.wp_api_secret)) {
    return c.json({ ok: false, error: 'Invalid X-API-Secret' }, 401);
  }

  const rawBody = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!rawBody || typeof rawBody !== 'object') {
    return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const leadInput: LeadInput = {
    name: typeof rawBody.name === 'string' ? rawBody.name : null,
    email: typeof rawBody.email === 'string' ? rawBody.email : null,
    phone:
      typeof rawBody.phone === 'string'
        ? rawBody.phone
        : typeof rawBody.phone_raw === 'string'
          ? rawBody.phone_raw
          : null,
    company: typeof rawBody.company === 'string' ? rawBody.company : null,
    country: typeof rawBody.country === 'string' ? rawBody.country : null,
    source_channel:
      typeof rawBody.source_channel === 'string' ? rawBody.source_channel : 'WP_FORM',
    source_url: typeof rawBody.source_url === 'string' ? rawBody.source_url : null,
    landing_url: typeof rawBody.landing_url === 'string' ? rawBody.landing_url : null,
    form_name: typeof rawBody.form_name === 'string' ? rawBody.form_name : null,
    content: typeof rawBody.content === 'string' ? rawBody.content : null,
    utm_source: typeof rawBody.utm_source === 'string' ? rawBody.utm_source : null,
    utm_medium: typeof rawBody.utm_medium === 'string' ? rawBody.utm_medium : null,
    utm_campaign: typeof rawBody.utm_campaign === 'string' ? rawBody.utm_campaign : null,
    raw_payload: rawBody,
  };

  if (!leadInput.email && !leadInput.phone && !leadInput.name && !leadInput.content) {
    return c.json({ ok: false, error: '至少需要提供姓名、邮箱、电话或询盘内容之一' }, 400);
  }

  const result = await processIncomingLead(c.env.DB, leadInput, settings);

  let notifications = null;
  let emailResult = null;
  if (!result.isSpam && !result.isRapidDuplicate) {
    const reqUrl = new URL(c.req.url);
    notifications = await sendDualNotifications(settings, {
      customer: result.customer,
      inquiry: result.inquiry,
      isDuplicate: result.isDuplicate,
      matchReason: result.matchReason,
      domain: reqUrl.host,
    });

    // 选配开关：撞单二次询盘时自动邮件提醒归属业务员并抄送 CC
    if (
      result.isDuplicate &&
      isFeatureEnabled(settings, 'feature_email_on_duplicate') &&
      result.customer.assigned_rep_email &&
      settings.email_provider !== 'mailto'
    ) {
      const content = buildForwardEmailContent({
        customer: result.customer,
        latestInquiry: result.inquiry,
        domain: reqUrl.host,
        mode: 'duplicate',
      });
      emailResult = await dispatchEmail(settings, {
        to: [result.customer.assigned_rep_email],
        subject: content.subject,
        html: content.html,
        text: content.text,
      });
    }
  }

  return c.json({
    ok: true,
    customer_id: result.customer.id,
    inquiry_id: result.inquiry.id,
    is_duplicate: result.isDuplicate,
    is_rapid_duplicate: result.isRapidDuplicate,
    match_reason: result.matchReason,
    is_spam: result.isSpam,
    assigned_rep_name: result.customer.assigned_rep_name,
    notifications,
    email_result: emailResult,
  });
});

// Admin 鉴权中间件
app.use('/admin/*', async (c, next) => {
  const authHeader = c.req.header('Authorization') ?? '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return c.json({ ok: false, error: '未登录或登录已过期' }, 401);
  }
  const settings = await getSettingsMap(c.env.DB);
  const payload = await verifyAdminToken(match[1], c.env, settings);
  if (!payload) {
    return c.json({ ok: false, error: '登录凭证无效或已过期，请重新登录' }, 401);
  }
  await next();
});

// 3. 顶部今日/本周极简数据概览统计
app.get('/admin/stats', async (c) => {
  const [todayLeads, weekLeads, weekDuplicates, unassignedCount, dueFollowups, repWeekRows] =
    await Promise.all([
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM inquiries
         WHERE is_spam = 0 AND created_at >= datetime('now', 'start of day')`
      ).first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM inquiries
         WHERE is_spam = 0 AND created_at >= datetime('now', '-7 days')`
      ).first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM inquiries
         WHERE is_spam = 0 AND is_duplicate = 1 AND created_at >= datetime('now', '-7 days')`
      ).first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM customers c
         WHERE c.assigned_rep_id IS NULL
           AND EXISTS (SELECT 1 FROM inquiries i WHERE i.customer_id = c.id AND i.is_spam = 0)`
      ).first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM customers c
         WHERE c.next_follow_up_at IS NOT NULL
           AND c.next_follow_up_at <= date('now')
           AND COALESCE(c.stage, 'NEW') NOT IN ('WON', 'LOST')`
      ).first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT assigned_rep_id AS rep_id, COUNT(*) AS cnt
         FROM customers
         WHERE assigned_rep_id IS NOT NULL
           AND assigned_at >= datetime('now', '-7 days')
         GROUP BY assigned_rep_id`
      ).all<{ rep_id: number; cnt: number }>(),
    ]);

  const repWeekCounts: Record<number, number> = {};
  for (const row of repWeekRows.results ?? []) {
    repWeekCounts[row.rep_id] = Number(row.cnt ?? 0);
  }

  return c.json({
    ok: true,
    stats: {
      today_leads: Number(todayLeads?.cnt ?? 0),
      week_leads: Number(weekLeads?.cnt ?? 0),
      week_duplicates: Number(weekDuplicates?.cnt ?? 0),
      unassigned_count: Number(unassignedCount?.cnt ?? 0),
      due_followups: Number(dueFollowups?.cnt ?? 0),
      rep_week_counts: repWeekCounts,
    },
  });
});

// 4. 周报 / 月报数据复盘分析看板接口
app.get('/admin/analytics', async (c) => {
  const dateRange = c.req.query('date_range') || '30d';
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');

  const inqDate = buildDateWhere('i.created_at', dateRange, dateFrom, dateTo);
  const inqWhere = inqDate.sql ? `i.is_spam = 0 AND ${inqDate.sql}` : 'i.is_spam = 0';

  const { results: rows } = await c.env.DB.prepare(
    `SELECT
       i.id,
       i.customer_id,
       i.source_channel,
       i.source_url,
       i.landing_url,
       i.form_name,
       i.is_duplicate,
       i.utm_source,
       i.utm_campaign,
       i.created_at,
       c.country,
       COALESCE(c.stage, 'NEW') AS stage,
       c.assigned_rep_id,
       r.name AS assigned_rep_name
     FROM inquiries i
     INNER JOIN customers c ON c.id = i.customer_id
     LEFT JOIN sales_reps r ON c.assigned_rep_id = r.id
     WHERE ${inqWhere}
     ORDER BY i.created_at DESC`
  )
    .bind(...inqDate.bindings)
    .all<{
      id: number;
      customer_id: number;
      source_channel: string;
      source_url: string | null;
      landing_url: string | null;
      form_name: string | null;
      is_duplicate: number;
      utm_source: string | null;
      utm_campaign: string | null;
      created_at: string;
      country: string | null;
      stage: string;
      assigned_rep_id: number | null;
      assigned_rep_name: string | null;
    }>();

  const items = rows ?? [];

  const uniqueCustomers = new Map<
    number,
    {
      repId: number | null;
      repName: string;
      stage: string;
      country: string;
      inquiryCount: number;
    }
  >();

  let adsInquiries = 0;
  let duplicateBlocks = 0;

  const sourceMap = new Map<string, { label: string; isAds: boolean; count: number }>();
  const pageMap = new Map<
    string,
    { path: string; sampleUrl: string; utmSource: string | null; count: number }
  >();
  const formMap = new Map<string, number>();

  for (const row of items) {
    if (row.is_duplicate) duplicateBlocks++;

    // 来源渠道与广告归因统计
    const utm = cleanText(row.utm_source);
    let sourceKey: string;
    let sourceLabel: string;
    let isAds = false;
    if (utm) {
      isAds = true;
      adsInquiries++;
      sourceKey = `ads:${utm.toLowerCase()}`;
      const friendly: Record<string, string> = {
        google_ads: 'Google Ads (自动标记)',
        google: 'Google Ads / UTM',
        facebook_ads: 'Facebook Ads',
        bing_ads: 'Bing Ads',
        tiktok_ads: 'TikTok Ads',
      };
      sourceLabel = friendly[utm.toLowerCase()] || `广告/UTM: ${utm}`;
    } else if (row.source_channel === 'WHATSAPP') {
      sourceKey = 'ch:whatsapp';
      sourceLabel = 'WhatsApp 人工查重建档';
    } else if (row.source_channel === 'EMAIL') {
      sourceKey = 'ch:email';
      sourceLabel = '邮件直接询盘';
    } else {
      sourceKey = 'ch:wp_organic';
      sourceLabel = '独立站自然流量表单';
    }
    const prevSrc = sourceMap.get(sourceKey);
    sourceMap.set(sourceKey, {
      label: sourceLabel,
      isAds,
      count: (prevSrc?.count ?? 0) + 1,
    });

    // 落地页/来源页统计（优先统计广告落地页 landing_url，方便追踪西班牙等各 Ads 页表现）
    const effectiveUrl = cleanText(row.landing_url) || cleanText(row.source_url);
    if (effectiveUrl) {
      const path = extractUrlPath(effectiveUrl);
      const pageKey = `${path}::${utm || 'organic'}`;
      const prevPage = pageMap.get(pageKey);
      pageMap.set(pageKey, {
        path,
        sampleUrl: effectiveUrl,
        utmSource: utm,
        count: (prevPage?.count ?? 0) + 1,
      });
    }

    // 表单名统计
    const fName = cleanText(row.form_name) || (row.source_channel === 'WHATSAPP' ? 'WhatsApp 录入' : '未命名表单');
    formMap.set(fName, (formMap.get(fName) ?? 0) + 1);

    // 客户级聚合
    const existingCust = uniqueCustomers.get(row.customer_id);
    if (existingCust) {
      existingCust.inquiryCount++;
    } else {
      uniqueCustomers.set(row.customer_id, {
        repId: row.assigned_rep_id,
        repName: row.assigned_rep_name || '待分配',
        stage: row.stage || 'NEW',
        country: cleanText(row.country) || '未知国家',
        inquiryCount: 1,
      });
    }
  }

  // 按业务员统计（含所有在职业务员，哪怕本期为 0 也能看清谁分得少）
  const { results: allReps } = await c.env.DB.prepare(
    'SELECT id, name, is_active FROM sales_reps ORDER BY is_active DESC, id ASC'
  ).all<{ id: number; name: string; is_active: number }>();

  const repStatsMap = new Map<
    string,
    {
      rep_id: number | null;
      rep_name: string;
      customer_count: number;
      inquiry_count: number;
      quoted_count: number;
      won_count: number;
    }
  >();

  for (const r of allReps ?? []) {
    if (r.is_active === 1) {
      repStatsMap.set(String(r.id), {
        rep_id: r.id,
        rep_name: r.name,
        customer_count: 0,
        inquiry_count: 0,
        quoted_count: 0,
        won_count: 0,
      });
    }
  }

  let assignedCustomers = 0;
  let unassignedCustomers = 0;
  let wonCustomers = 0;
  const countryMap = new Map<string, number>();

  for (const cust of uniqueCustomers.values()) {
    if (cust.repId !== null) assignedCustomers++;
    else unassignedCustomers++;
    if (cust.stage === 'WON') wonCustomers++;

    countryMap.set(cust.country, (countryMap.get(cust.country) ?? 0) + 1);

    const key = cust.repId !== null ? String(cust.repId) : 'unassigned';
    const cur = repStatsMap.get(key) ?? {
      rep_id: cust.repId,
      rep_name: cust.repName,
      customer_count: 0,
      inquiry_count: 0,
      quoted_count: 0,
      won_count: 0,
    };
    cur.customer_count++;
    cur.inquiry_count += cust.inquiryCount;
    if (cust.stage === 'QUOTED' || cust.stage === 'SAMPLE') cur.quoted_count++;
    if (cust.stage === 'WON') cur.won_count++;
    repStatsMap.set(key, cur);
  }

  const byRep = Array.from(repStatsMap.values()).sort(
    (a, b) => b.inquiry_count - a.inquiry_count || b.customer_count - a.customer_count
  );
  const bySource = Array.from(sourceMap.values()).sort((a, b) => b.count - a.count);
  const byLandingPage = Array.from(pageMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);
  const byCountry = Array.from(countryMap.entries())
    .map(([country, count]) => ({ country, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  const byForm = Array.from(formMap.entries())
    .map(([form_name, count]) => ({ form_name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return c.json({
    ok: true,
    analytics: {
      summary: {
        total_inquiries: items.length,
        unique_customers: uniqueCustomers.size,
        ads_inquiries: adsInquiries,
        duplicate_blocks: duplicateBlocks,
        assigned_customers: assignedCustomers,
        unassigned_customers: unassignedCustomers,
        won_customers: wonCustomers,
      },
      by_rep: byRep,
      by_source: bySource,
      by_landing_page: byLandingPage,
      by_country: byCountry,
      by_form: byForm,
    },
  });
});

// 5. WhatsApp 场景实时查重接口
app.get('/admin/search', async (c) => {
  const q = c.req.query('q') ?? '';
  const settings = await getSettingsMap(c.env.DB);
  const items = await searchCustomersRealtime(c.env.DB, q, settings);
  return c.json({ ok: true, items });
});

interface LeadsFilterParams {
  status: string;
  repId?: string;
  channel?: string;
  stage?: string;
  grade?: string;
  dateRange?: string;
  dateFrom?: string;
  dateTo?: string;
  dueFollowup?: string;
  q?: string;
}

function buildLeadsFilterClause(params: LeadsFilterParams): {
  spamFlag: number;
  whereSql: string;
  bindings: (string | number)[];
} {
  const spamFlag = params.status === 'spam' ? 1 : 0;
  const where: string[] = ['agg.inquiry_count > 0'];
  const bindings: (string | number)[] = [];

  if (params.status === 'unassigned') {
    where.push('c.assigned_rep_id IS NULL');
  }

  if (params.repId) {
    if (params.repId === 'unassigned') {
      where.push('c.assigned_rep_id IS NULL');
    } else if (/^\d+$/.test(params.repId)) {
      where.push('c.assigned_rep_id = ?');
      bindings.push(Number(params.repId));
    }
  }

  if (params.channel && ['WP_FORM', 'WHATSAPP', 'EMAIL'].includes(params.channel.toUpperCase())) {
    where.push(
      'EXISTS (SELECT 1 FROM inquiries ic WHERE ic.customer_id = c.id AND ic.source_channel = ? AND ic.is_spam = ?)'
    );
    bindings.push(params.channel.toUpperCase(), spamFlag);
  }

  if (
    params.stage &&
    ['NEW', 'FOLLOWING', 'QUOTED', 'SAMPLE', 'WON', 'LOST'].includes(params.stage.toUpperCase())
  ) {
    where.push("COALESCE(c.stage, 'NEW') = ?");
    bindings.push(params.stage.toUpperCase());
  }

  if (params.grade) {
    const g = params.grade.toUpperCase();
    if (g === 'UNGRADED') {
      where.push("(c.grade IS NULL OR TRIM(c.grade) = '')");
    } else if (['A', 'B', 'C'].includes(g)) {
      where.push('c.grade = ?');
      bindings.push(g);
    }
  }

  if (params.dueFollowup === '1') {
    where.push(
      "c.next_follow_up_at IS NOT NULL AND c.next_follow_up_at <= date('now') AND COALESCE(c.stage, 'NEW') NOT IN ('WON', 'LOST')"
    );
  }

  const dateFilter = buildDateWhere(
    'COALESCE(lat.created_at, c.updated_at)',
    params.dateRange,
    params.dateFrom,
    params.dateTo
  );
  if (dateFilter.sql) {
    where.push(dateFilter.sql);
    bindings.push(...dateFilter.bindings);
  }

  const q = (params.q || '').trim().toLowerCase();
  if (q) {
    const like = `%${q}%`;
    const digits = q.replace(/\D/g, '');
    const searchParts = [
      "LOWER(COALESCE(c.name, '')) LIKE ?",
      "LOWER(COALESCE(c.email, '')) LIKE ?",
      "LOWER(COALESCE(c.company, '')) LIKE ?",
      "LOWER(COALESCE(c.country, '')) LIKE ?",
      "LOWER(COALESCE(c.phone_raw, '')) LIKE ?",
      "LOWER(COALESCE(c.notes, '')) LIKE ?",
      "EXISTS (SELECT 1 FROM inquiries iq WHERE iq.customer_id = c.id AND (LOWER(COALESCE(iq.content, '')) LIKE ? OR LOWER(COALESCE(iq.landing_url, '')) LIKE ? OR LOWER(COALESCE(iq.source_url, '')) LIKE ? OR LOWER(COALESCE(iq.utm_source, '')) LIKE ?))",
    ];
    bindings.push(like, like, like, like, like, like, like, like, like, like);
    if (digits.length >= 4) {
      searchParts.push("COALESCE(c.phone_clean, '') LIKE ?");
      bindings.push(`%${digits}%`);
    }
    where.push(`(${searchParts.join(' OR ')})`);
  }

  return {
    spamFlag,
    whereSql: where.join(' AND '),
    bindings,
  };
}

function buildLeadsCteSql(spamFlag: number): string {
  return `
    WITH agg AS (
      SELECT
        customer_id,
        COUNT(*) AS inquiry_count,
        SUM(CASE WHEN is_duplicate = 1 THEN 1 ELSE 0 END) AS duplicate_count
      FROM inquiries
      WHERE is_spam = ${spamFlag}
      GROUP BY customer_id
    ),
    ranked AS (
      SELECT
        id,
        customer_id,
        source_channel,
        source_url,
        landing_url,
        form_name,
        content,
        match_reason,
        utm_source,
        utm_medium,
        utm_campaign,
        created_at,
        ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC, id DESC) AS rn
      FROM inquiries
      WHERE is_spam = ${spamFlag}
    ),
    lat AS (
      SELECT * FROM ranked WHERE rn = 1
    )
  `;
}

// 6. 获取客户与询盘列表
app.get('/admin/leads', async (c) => {
  const status = c.req.query('status') || 'unassigned';
  const page = Math.max(1, Number(c.req.query('page')) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(c.req.query('page_size')) || 30));
  const offset = (page - 1) * pageSize;

  const filter = buildLeadsFilterClause({
    status,
    repId: c.req.query('rep_id'),
    channel: c.req.query('channel'),
    stage: c.req.query('stage'),
    grade: c.req.query('grade'),
    dateRange: c.req.query('date_range'),
    dateFrom: c.req.query('date_from'),
    dateTo: c.req.query('date_to'),
    dueFollowup: c.req.query('due_followup'),
    q: c.req.query('q'),
  });

  const cte = buildLeadsCteSql(filter.spamFlag);
  const fromClause = `
    FROM customers c
    INNER JOIN agg ON agg.customer_id = c.id
    LEFT JOIN lat ON lat.customer_id = c.id
    LEFT JOIN sales_reps r ON c.assigned_rep_id = r.id
    WHERE ${filter.whereSql}
  `;

  const listSql = `
    ${cte}
    SELECT
      c.*,
      COALESCE(c.stage, 'NEW') AS stage,
      c.grade AS grade,
      r.name AS assigned_rep_name,
      agg.inquiry_count,
      agg.duplicate_count,
      lat.id AS latest_inquiry_id,
      lat.source_channel AS latest_channel,
      lat.source_url AS latest_source_url,
      lat.landing_url AS latest_landing_url,
      lat.form_name AS latest_form_name,
      lat.content AS latest_content,
      lat.match_reason AS latest_match_reason,
      lat.utm_source AS latest_utm_source,
      lat.utm_campaign AS latest_utm_campaign,
      lat.created_at AS latest_inquiry_at
    ${fromClause}
    ORDER BY COALESCE(lat.created_at, c.updated_at) DESC, c.id DESC
    LIMIT ? OFFSET ?
  `;

  const countSql = `
    ${cte}
    SELECT COUNT(*) AS total
    ${fromClause}
  `;

  const [listRes, totalRow, unassignedCount, allCount, spamCount] = await Promise.all([
    c.env.DB.prepare(listSql).bind(...filter.bindings, pageSize, offset).all(),
    c.env.DB.prepare(countSql).bind(...filter.bindings).first<{ total: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM customers c
       WHERE c.assigned_rep_id IS NULL
         AND EXISTS (SELECT 1 FROM inquiries i WHERE i.customer_id = c.id AND i.is_spam = 0)`
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM customers c
       WHERE EXISTS (SELECT 1 FROM inquiries i WHERE i.customer_id = c.id AND i.is_spam = 0)`
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM customers c
       WHERE EXISTS (SELECT 1 FROM inquiries i WHERE i.customer_id = c.id AND i.is_spam = 1)`
    ).first<{ cnt: number }>(),
  ]);

  const total = Number(totalRow?.total ?? 0);

  return c.json({
    ok: true,
    items: listRes.results ?? [],
    counts: {
      unassigned: Number(unassignedCount?.cnt ?? 0),
      all: Number(allCount?.cnt ?? 0),
      spam: Number(spamCount?.cnt ?? 0),
    },
    pagination: {
      page,
      page_size: pageSize,
      total,
      total_pages: Math.max(1, Math.ceil(total / pageSize)),
    },
  });
});

// 7. 导出 CSV（支持 mode=customers | inquiries | summary，带 UTF-8 BOM Excel 双击不乱码）
function csvEscape(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const STAGE_CN: Record<string, string> = {
  NEW: '待跟进',
  FOLLOWING: '跟进中',
  QUOTED: '已报价',
  SAMPLE: '已寄样',
  WON: '已成交',
  LOST: '已流失',
};

const GRADE_CN: Record<string, string> = {
  A: 'A 重点',
  B: 'B 普通',
  C: 'C 潜客/目录',
};

app.get('/admin/export', async (c) => {
  const mode = c.req.query('mode') || 'customers';
  const status = c.req.query('status') || 'all';
  const dateRange = c.req.query('date_range');
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');
  const dateStr = new Date().toISOString().slice(0, 10);

  if (mode === 'inquiries') {
    const inqDate = buildDateWhere('i.created_at', dateRange, dateFrom, dateTo);
    const whereSql = inqDate.sql ? `i.is_spam = 0 AND ${inqDate.sql}` : 'i.is_spam = 0';
    const { results } = await c.env.DB.prepare(
      `SELECT
         i.id AS inquiry_id,
         i.created_at AS inquiry_time,
         c.id AS customer_id,
         c.name,
         c.email,
         c.phone_raw,
         c.company,
         c.country,
         c.grade,
         COALESCE(c.stage, 'NEW') AS stage,
         r.name AS assigned_rep_name,
         i.source_channel,
         i.form_name,
         i.utm_source,
         i.utm_medium,
         i.utm_campaign,
         i.landing_url,
         i.source_url,
         i.is_duplicate,
         i.match_reason,
         i.content
       FROM inquiries i
       INNER JOIN customers c ON c.id = i.customer_id
       LEFT JOIN sales_reps r ON c.assigned_rep_id = r.id
       WHERE ${whereSql}
       ORDER BY i.created_at DESC, i.id DESC
       LIMIT 5000`
    )
      .bind(...inqDate.bindings)
      .all<Record<string, unknown>>();

    const headers = [
      '询盘ID',
      '询盘时间',
      '客户ID',
      '客户姓名',
      '邮箱',
      '电话/WhatsApp',
      '公司',
      '国家地区',
      '线索分级',
      '跟进阶段',
      '归属业务员',
      '来源渠道',
      '来源表单',
      '广告来源(UTM/Ads)',
      '广告媒介',
      '广告系列',
      '广告落地页',
      '提交表单页面',
      '是否撞单',
      '撞单原因',
      '询盘正文',
    ];
    const rows = [headers.map(csvEscape).join(',')];
    for (const r of results ?? []) {
      rows.push(
        [
          r.inquiry_id,
          r.inquiry_time,
          r.customer_id,
          r.name,
          r.email,
          r.phone_raw,
          r.company,
          r.country,
          r.grade ? GRADE_CN[String(r.grade)] || r.grade : '未分级',
          STAGE_CN[String(r.stage || 'NEW')] || r.stage,
          r.assigned_rep_name || '待分配',
          r.source_channel,
          r.form_name,
          r.utm_source,
          r.utm_medium,
          r.utm_campaign,
          r.landing_url,
          r.source_url,
          r.is_duplicate ? '是' : '否',
          r.match_reason,
          r.content,
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    return new Response(`\uFEFF${rows.join('\r\n')}`, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="solotrade-inquiries-${dateStr}.csv"`,
      },
    });
  }

  const filter = buildLeadsFilterClause({
    status,
    repId: c.req.query('rep_id'),
    channel: c.req.query('channel'),
    stage: c.req.query('stage'),
    grade: c.req.query('grade'),
    dateRange,
    dateFrom,
    dateTo,
    q: c.req.query('q'),
  });

  const cte = buildLeadsCteSql(filter.spamFlag);
  const sql = `
    ${cte}
    SELECT
      c.id,
      c.name,
      c.email,
      c.phone_raw,
      c.company,
      c.country,
      c.grade,
      COALESCE(c.stage, 'NEW') AS stage,
      r.name AS assigned_rep_name,
      agg.inquiry_count,
      lat.source_channel AS latest_channel,
      lat.form_name AS latest_form_name,
      lat.utm_source AS latest_utm_source,
      lat.utm_campaign AS latest_utm_campaign,
      lat.landing_url AS latest_landing_url,
      lat.source_url AS latest_source_url,
      lat.content AS latest_content,
      c.next_follow_up_at,
      c.notes,
      c.created_at,
      lat.created_at AS latest_inquiry_at
    FROM customers c
    INNER JOIN agg ON agg.customer_id = c.id
    LEFT JOIN lat ON lat.customer_id = c.id
    LEFT JOIN sales_reps r ON c.assigned_rep_id = r.id
    WHERE ${filter.whereSql}
    ORDER BY COALESCE(lat.created_at, c.updated_at) DESC, c.id DESC
    LIMIT 3000
  `;

  const { results } = await c.env.DB.prepare(sql)
    .bind(...filter.bindings)
    .all<Record<string, unknown>>();
  const headers = [
    '客户ID',
    '姓名',
    '邮箱',
    '电话/WhatsApp',
    '公司',
    '国家地区',
    '线索分级',
    '跟进阶段',
    '归属业务员',
    '询盘次数',
    '最近渠道',
    '来源表单',
    '广告来源(UTM/Ads)',
    '广告系列',
    '广告落地页',
    '提交页面',
    '最近询盘内容',
    '下次跟进日',
    '内部备注',
    '首次建档时间',
    '最近询盘时间',
  ];

  const rows = [headers.map(csvEscape).join(',')];
  for (const r of results ?? []) {
    rows.push(
      [
        r.id,
        r.name,
        r.email,
        r.phone_raw,
        r.company,
        r.country,
        r.grade ? GRADE_CN[String(r.grade)] || r.grade : '未分级',
        STAGE_CN[String(r.stage || 'NEW')] || r.stage,
        r.assigned_rep_name || '待分配',
        r.inquiry_count,
        r.latest_channel,
        r.latest_form_name,
        r.latest_utm_source,
        r.latest_utm_campaign,
        r.latest_landing_url,
        r.latest_source_url,
        r.latest_content,
        r.next_follow_up_at,
        r.notes,
        r.created_at,
        r.latest_inquiry_at,
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  return new Response(`\uFEFF${rows.join('\r\n')}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="solotrade-leads-${dateStr}.csv"`,
    },
  });
});

// 8. 整库全量数据 JSON 备份（自动脱敏 admin_password）
app.get('/admin/backup', async (c) => {
  const [repsRes, customersRes, inquiriesRes, settings] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM sales_reps ORDER BY id ASC').all(),
    c.env.DB.prepare('SELECT * FROM customers ORDER BY id ASC').all(),
    c.env.DB.prepare('SELECT * FROM inquiries ORDER BY id ASC').all(),
    getSettingsMap(c.env.DB),
  ]);

  const payload = {
    service: 'SoloTrade CRM',
    version: '2.1.0',
    exported_at: new Date().toISOString(),
    counts: {
      sales_reps: repsRes.results?.length ?? 0,
      customers: customersRes.results?.length ?? 0,
      inquiries: inquiriesRes.results?.length ?? 0,
    },
    data: {
      sales_reps: repsRes.results ?? [],
      customers: customersRes.results ?? [],
      inquiries: inquiriesRes.results ?? [],
      settings: sanitizePublicSettings(settings),
    },
  };

  const dateStr = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="solotrade-backup-${dateStr}.json"`,
    },
  });
});

// 9. 老客户 CSV 批量导入（防撞单底库建档）
app.post('/admin/customers/import', async (c) => {
  const body = await c.req
    .json<{
      rows?: Array<{
        name?: string;
        email?: string;
        phone?: string;
        company?: string;
        country?: string;
        rep_name?: string;
        stage?: string;
        grade?: string;
        notes?: string;
        content?: string;
        source_channel?: string;
      }>;
    }>()
    .catch(() => null);

  if (!body || !Array.isArray(body.rows) || body.rows.length === 0) {
    return c.json({ ok: false, error: '没有可导入的数据行' }, 400);
  }
  if (body.rows.length > 500) {
    return c.json({ ok: false, error: '单次最多支持导入 500 条记录，请分批导入' }, 400);
  }

  const [settings, repsRes] = await Promise.all([
    getSettingsMap(c.env.DB),
    c.env.DB.prepare('SELECT id, name FROM sales_reps').all<{ id: number; name: string }>(),
  ]);

  const repByName = new Map<string, number>();
  for (const r of repsRes.results ?? []) {
    repByName.set(r.name.trim().toLowerCase(), r.id);
  }

  let created = 0;
  let merged = 0;
  let skipped = 0;

  for (const row of body.rows) {
    const hasIdentity =
      cleanText(row.name) || cleanText(row.email) || cleanText(row.phone) || cleanText(row.company);
    if (!hasIdentity) {
      skipped++;
      continue;
    }

    const repId = row.rep_name ? repByName.get(row.rep_name.trim().toLowerCase()) ?? null : null;
    const res = await processIncomingLead(
      c.env.DB,
      {
        name: row.name,
        email: row.email,
        phone: row.phone,
        company: row.company,
        country: row.country,
        stage: row.stage,
        grade: row.grade,
        notes: row.notes,
        source_channel: row.source_channel || 'EMAIL',
        form_name: '老客户 CSV 批量导入',
        content: cleanText(row.content) || '历史老客户导入建档',
        assigned_rep_id: repId,
        skip_spam_check: true,
        skip_rapid_guard: true,
      },
      settings
    );

    if (res.isDuplicate) merged++;
    else created++;
  }

  return c.json({ ok: true, created, merged, skipped });
});

// 10. 获取单个客户详情及历史所有询盘时间轴
app.get('/admin/customers/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的客户 ID' }, 400);
  }

  const customer = await getCustomerWithRepById(c.env.DB, id);
  if (!customer) {
    return c.json({ ok: false, error: '客户不存在' }, 404);
  }

  const { results: inquiries } = await c.env.DB.prepare(
    'SELECT * FROM inquiries WHERE customer_id = ? ORDER BY created_at DESC, id DESC'
  )
    .bind(id)
    .all<Inquiry>();

  const latest = (inquiries ?? []).find((i) => i.is_spam === 0) ?? inquiries?.[0] ?? null;
  const forwardText = buildForwardText({
    assignedRepName: customer.assigned_rep_name,
    customerName: customer.name,
    company: customer.company,
    country: customer.country,
    email: customer.email,
    phoneRaw: customer.phone_raw,
    formName: latest?.form_name,
    sourceUrl: latest?.source_url,
    landingUrl: latest?.landing_url,
    utmSource: latest?.utm_source,
    utmCampaign: latest?.utm_campaign,
    content: latest?.content,
  });

  return c.json({
    ok: true,
    customer: {
      ...customer,
      stage: customer.stage || 'NEW',
      grade: customer.grade || null,
    },
    inquiries: inquiries ?? [],
    forward_text: forwardText,
  });
});

// 11. 编辑客户资料、跟进阶段、线索分级、下次跟进日与备注（自动重算索引）
app.put('/admin/customers/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的客户 ID' }, 400);
  }

  const existing = await getCustomerWithRepById(c.env.DB, id);
  if (!existing) {
    return c.json({ ok: false, error: '客户不存在' }, 404);
  }

  const body = await c.req
    .json<{
      name?: string | null;
      email?: string | null;
      phone_raw?: string | null;
      company?: string | null;
      country?: string | null;
      stage?: string | null;
      grade?: string | null;
      notes?: string | null;
      next_follow_up_at?: string | null;
    }>()
    .catch(() => null);

  if (!body) {
    return c.json({ ok: false, error: '无效的请求体' }, 400);
  }

  const settings = await getSettingsMap(c.env.DB);
  const publicDomains = parseCsvList(settings.public_email_domains);

  const nextName = body.name !== undefined ? cleanText(body.name) : existing.name;
  const emailInfo =
    body.email !== undefined
      ? normalizeEmail(body.email, publicDomains)
      : { email: existing.email, emailDomain: existing.email_domain };
  const phoneInfo =
    body.phone_raw !== undefined
      ? normalizePhone(body.phone_raw)
      : {
          phoneRaw: existing.phone_raw,
          phoneClean: existing.phone_clean,
          phoneLast8: existing.phone_last8,
        };
  const nextCompany = body.company !== undefined ? cleanText(body.company) : existing.company;
  const nextCompanyNorm =
    body.company !== undefined ? normalizeCompany(body.company) : existing.company_norm;
  const rawNextCountry = body.country !== undefined ? cleanText(body.country) : existing.country;
  const nextCountry = rawNextCountry || inferCountryFromPhone(phoneInfo.phoneRaw);
  const nextNotes = body.notes !== undefined ? cleanText(body.notes) : existing.notes;
  const nextFollowUpAt =
    body.next_follow_up_at !== undefined
      ? isValidIsoDate(body.next_follow_up_at)
        ? body.next_follow_up_at.trim()
        : null
      : existing.next_follow_up_at;

  const validStages = ['NEW', 'FOLLOWING', 'QUOTED', 'SAMPLE', 'WON', 'LOST'];
  const nextStage =
    body.stage !== undefined && body.stage && validStages.includes(body.stage.toUpperCase())
      ? body.stage.toUpperCase()
      : existing.stage || 'NEW';

  const nextGrade = body.grade !== undefined ? normalizeGrade(body.grade) : existing.grade ?? null;

  await c.env.DB.prepare(
    `UPDATE customers
     SET name = ?,
         email = ?,
         email_domain = ?,
         phone_raw = ?,
         phone_clean = ?,
         phone_last8 = ?,
         company = ?,
         company_norm = ?,
         country = ?,
         stage = ?,
         grade = ?,
         notes = ?,
         next_follow_up_at = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  )
    .bind(
      nextName,
      emailInfo.email,
      emailInfo.emailDomain,
      phoneInfo.phoneRaw,
      phoneInfo.phoneClean,
      phoneInfo.phoneLast8,
      nextCompany,
      nextCompanyNorm,
      nextCountry,
      nextStage,
      nextGrade,
      nextNotes,
      nextFollowUpAt,
      id
    )
    .run();

  const updated = (await getCustomerWithRepById(c.env.DB, id)) as CustomerWithRep;
  return c.json({ ok: true, customer: updated });
});

// 12. 合并重复客户档案
app.post('/admin/customers/merge', async (c) => {
  const body = await c.req
    .json<{ source_customer_id?: number; target_customer_id?: number }>()
    .catch(() => null);

  const sourceId = Number(body?.source_customer_id);
  const targetId = Number(body?.target_customer_id);
  if (!Number.isInteger(sourceId) || !Number.isInteger(targetId) || sourceId <= 0 || targetId <= 0) {
    return c.json({ ok: false, error: '无效的源客户或目标客户 ID' }, 400);
  }
  if (sourceId === targetId) {
    return c.json({ ok: false, error: '不能将客户合并到自己' }, 400);
  }

  const [source, target] = await Promise.all([
    getCustomerWithRepById(c.env.DB, sourceId),
    getCustomerWithRepById(c.env.DB, targetId),
  ]);
  if (!source || !target) {
    return c.json({ ok: false, error: '源客户或目标客户不存在' }, 404);
  }

  const mergedNotes =
    [target.notes, source.notes]
      .map((n) => cleanText(n))
      .filter(Boolean)
      .join('\n---\n') || null;

  const nextRepId = target.assigned_rep_id ?? source.assigned_rep_id;
  const nextAssignedAt = target.assigned_at ?? source.assigned_at;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE inquiries
       SET customer_id = ?, is_duplicate = 1,
           match_reason = COALESCE(match_reason, '手动合并客户档案')
       WHERE customer_id = ?`
    ).bind(targetId, sourceId),
    c.env.DB.prepare(
      `UPDATE customers
       SET name = COALESCE(name, ?),
           email = COALESCE(email, ?),
           email_domain = COALESCE(email_domain, ?),
           phone_raw = COALESCE(phone_raw, ?),
           phone_clean = COALESCE(phone_clean, ?),
           phone_last8 = COALESCE(phone_last8, ?),
           company = COALESCE(company, ?),
           company_norm = COALESCE(company_norm, ?),
           country = COALESCE(country, ?),
           grade = COALESCE(grade, ?),
           notes = ?,
           assigned_rep_id = ?,
           assigned_at = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).bind(
      source.name,
      source.email,
      source.email_domain,
      source.phone_raw,
      source.phone_clean,
      source.phone_last8,
      source.company,
      source.company_norm,
      source.country,
      source.grade,
      mergedNotes,
      nextRepId,
      nextAssignedAt,
      targetId
    ),
    c.env.DB.prepare('DELETE FROM customers WHERE id = ?').bind(sourceId),
  ]);

  const updatedTarget = await getCustomerWithRepById(c.env.DB, targetId);
  return c.json({ ok: true, customer: updatedTarget });
});

// 13. 手动录入 WhatsApp / Email 询盘
app.post('/admin/customers/manual', async (c) => {
  const body = await c.req
    .json<{
      customer_id?: number | null;
      name?: string;
      email?: string;
      phone?: string;
      company?: string;
      country?: string;
      grade?: string;
      source_channel?: string;
      source_url?: string;
      content?: string;
      assigned_rep_id?: number | null;
      notify?: boolean;
    }>()
    .catch(() => null);

  if (!body) {
    return c.json({ ok: false, error: '无效的请求体' }, 400);
  }

  if (
    !body.customer_id &&
    !cleanText(body.name) &&
    !cleanText(body.email) &&
    !cleanText(body.phone) &&
    !cleanText(body.company)
  ) {
    return c.json({ ok: false, error: '请至少填写客户姓名、电话、邮箱或公司之一' }, 400);
  }

  const settings = await getSettingsMap(c.env.DB);
  const result = await processIncomingLead(
    c.env.DB,
    {
      force_customer_id: body.customer_id ?? null,
      name: body.name,
      email: body.email,
      phone: body.phone,
      company: body.company,
      country: body.country,
      grade: body.grade,
      source_channel: body.source_channel || 'WHATSAPP',
      source_url: body.source_url,
      content: body.content,
      assigned_rep_id: body.assigned_rep_id ?? null,
      skip_spam_check: true,
      skip_rapid_guard: true,
    },
    settings
  );

  let notifications = null;
  if (body.notify) {
    const reqUrl = new URL(c.req.url);
    notifications = await sendDualNotifications(settings, {
      customer: result.customer,
      inquiry: result.inquiry,
      isDuplicate: result.isDuplicate,
      matchReason: result.matchReason,
      domain: reqUrl.host,
    });
  }

  const forwardText = buildForwardText({
    assignedRepName: result.customer.assigned_rep_name,
    customerName: result.customer.name,
    company: result.customer.company,
    country: result.customer.country,
    email: result.customer.email,
    phoneRaw: result.customer.phone_raw,
    formName: result.inquiry.form_name,
    sourceUrl: result.inquiry.source_url,
    landingUrl: result.inquiry.landing_url,
    utmSource: result.inquiry.utm_source,
    utmCampaign: result.inquiry.utm_campaign,
    content: result.inquiry.content,
  });

  return c.json({
    ok: true,
    customer: result.customer,
    inquiry: result.inquiry,
    is_duplicate: result.isDuplicate,
    match_reason: result.matchReason,
    forward_text: forwardText,
    notifications,
  });
});

// 14. 分配或改派归属业务员
app.post('/admin/customers/:id/assign', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的客户 ID' }, 400);
  }

  const body = await c.req.json<{ rep_id?: number | null }>().catch(() => null);
  if (
    !body ||
    (body.rep_id !== null && body.rep_id !== undefined && !Number.isInteger(Number(body.rep_id)))
  ) {
    return c.json({ ok: false, error: '无效的业务员 ID' }, 400);
  }

  const existing = await getCustomerWithRepById(c.env.DB, id);
  if (!existing) {
    return c.json({ ok: false, error: '客户不存在' }, 404);
  }

  const repId = body.rep_id === null || body.rep_id === undefined ? null : Number(body.rep_id);
  if (repId !== null) {
    const rep = await c.env.DB.prepare('SELECT id FROM sales_reps WHERE id = ?')
      .bind(repId)
      .first<SalesRep>();
    if (!rep) {
      return c.json({ ok: false, error: '目标业务员不存在' }, 404);
    }
  }

  await c.env.DB.prepare(
    `UPDATE customers
     SET assigned_rep_id = ?,
         assigned_at = CASE
           WHEN ? IS NOT NULL AND assigned_at IS NULL THEN CURRENT_TIMESTAMP
           WHEN ? IS NULL THEN NULL
           ELSE assigned_at
         END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  )
    .bind(repId, repId, repId, id)
    .run();

  const [updated, latestInquiry, settings] = await Promise.all([
    getCustomerWithRepById(c.env.DB, id),
    c.env.DB.prepare(
      'SELECT * FROM inquiries WHERE customer_id = ? AND is_spam = 0 ORDER BY created_at DESC, id DESC LIMIT 1'
    )
      .bind(id)
      .first<Inquiry>(),
    getSettingsMap(c.env.DB),
  ]);

  const customer = updated as CustomerWithRep;
  const forwardText = buildForwardText({
    assignedRepName: customer.assigned_rep_name,
    customerName: customer.name,
    company: customer.company,
    country: customer.country,
    email: customer.email,
    phoneRaw: customer.phone_raw,
    formName: latestInquiry?.form_name,
    sourceUrl: latestInquiry?.source_url,
    landingUrl: latestInquiry?.landing_url,
    utmSource: latestInquiry?.utm_source,
    utmCampaign: latestInquiry?.utm_campaign,
    content: latestInquiry?.content,
    isFirstAssign: true,
  });

  let notifications = null;
  let emailResult = null;
  const reqUrl = new URL(c.req.url);

  if (repId !== null && isFeatureEnabled(settings, 'feature_notify_on_assign')) {
    notifications = await sendAssignNotification(settings, {
      customer,
      latestInquiry: latestInquiry ?? null,
      domain: reqUrl.host,
    });
  }

  // 选配开关：分配业务员时自动发邮件转发给该业务员并抄送 CC
  if (
    repId !== null &&
    isFeatureEnabled(settings, 'feature_email_on_assign') &&
    customer.assigned_rep_email &&
    settings.email_provider !== 'mailto'
  ) {
    const emailContent = buildForwardEmailContent({
      customer,
      latestInquiry: latestInquiry ?? null,
      domain: reqUrl.host,
      mode: 'assign',
    });
    emailResult = await dispatchEmail(settings, {
      to: [customer.assigned_rep_email],
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    });
  }

  return c.json({
    ok: true,
    customer,
    forward_text: forwardText,
    notifications,
    email_result: emailResult,
  });
});

// 14.5 手动一键邮件转发给指定业务员（支持自定义本次 CC 抄送与管理员批注）
app.post('/admin/customers/:id/forward-email', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的客户 ID' }, 400);
  }

  const body = await c.req
    .json<{
      rep_id?: number | null;
      to_email?: string;
      cc?: string;
      extra_note?: string;
    }>()
    .catch(() => ({} as { rep_id?: number | null; to_email?: string; cc?: string; extra_note?: string }));

  const [customer, latestInquiry, settings] = await Promise.all([
    getCustomerWithRepById(c.env.DB, id),
    c.env.DB.prepare(
      'SELECT * FROM inquiries WHERE customer_id = ? AND is_spam = 0 ORDER BY created_at DESC, id DESC LIMIT 1'
    )
      .bind(id)
      .first<Inquiry>(),
    getSettingsMap(c.env.DB),
  ]);

  if (!customer) {
    return c.json({ ok: false, error: '客户不存在' }, 404);
  }

  let repName = customer.assigned_rep_name;
  let toList = parseEmailList(body.to_email);

  if (toList.length === 0 && body.rep_id) {
    const rep = await c.env.DB.prepare('SELECT id, name, email FROM sales_reps WHERE id = ?')
      .bind(Number(body.rep_id))
      .first<{ id: number; name: string; email: string | null }>();
    if (rep) {
      repName = rep.name;
      toList = parseEmailList(rep.email);
    }
  }

  if (toList.length === 0 && customer.assigned_rep_email) {
    toList = parseEmailList(customer.assigned_rep_email);
  }

  if (toList.length === 0) {
    return c.json(
      { ok: false, error: '目标业务员尚未填写邮箱，请先在「业务员管理」补充其 Email 或手动输入收件邮箱' },
      400
    );
  }

  const ccList = body.cc !== undefined ? parseEmailList(body.cc) : parseEmailList(settings.email_cc);
  const reqUrl = new URL(c.req.url);
  const content = buildForwardEmailContent({
    customer,
    latestInquiry: latestInquiry ?? null,
    repName,
    domain: reqUrl.host,
    mode: 'manual',
    extraNote: body.extra_note,
  });

  const result = await dispatchEmail(settings, {
    to: toList,
    cc: ccList,
    subject: content.subject,
    html: content.html,
    text: content.text,
  });

  return c.json(
    {
      ok: result.ok,
      error: result.error,
      result,
    },
    result.ok ? 200 : 502
  );
});

// 15. 一键标为垃圾（可选加黑名单）
app.post('/admin/customers/:id/mark-spam', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的客户 ID' }, 400);
  }

  const body = await c.req
    .json<{ add_blacklist_keyword?: string }>()
    .catch(() => ({} as { add_blacklist_keyword?: string }));

  await c.env.DB.prepare('UPDATE inquiries SET is_spam = 1 WHERE customer_id = ?').bind(id).run();

  const kw = cleanText(body.add_blacklist_keyword);
  let addedKeyword: string | null = null;
  if (kw) {
    const settings = await getSettingsMap(c.env.DB);
    const existingList = parseCsvList(settings.spam_keywords);
    if (!existingList.includes(kw.toLowerCase())) {
      const nextRaw = settings.spam_keywords.trim()
        ? `${settings.spam_keywords.trim()},${kw}`
        : kw;
      await upsertSettings(c.env.DB, { spam_keywords: nextRaw });
      addedKeyword = kw;
    }
  }

  return c.json({ ok: true, added_keyword: addedKeyword });
});

// 16. 批量操作
app.post('/admin/customers/batch', async (c) => {
  const body = await c.req
    .json<{
      ids?: number[];
      action?: 'delete' | 'mark_spam' | 'assign';
      rep_id?: number | null;
    }>()
    .catch(() => null);

  const ids = Array.isArray(body?.ids)
    ? body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  if (ids.length === 0) {
    return c.json({ ok: false, error: '请先选择至少一条客户记录' }, 400);
  }
  if (ids.length > 100) {
    return c.json({ ok: false, error: '单次批量操作最多支持 100 条' }, 400);
  }

  const placeholders = ids.map(() => '?').join(',');
  if (body?.action === 'delete') {
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM inquiries WHERE customer_id IN (${placeholders})`).bind(...ids),
      c.env.DB.prepare(`DELETE FROM customers WHERE id IN (${placeholders})`).bind(...ids),
    ]);
    return c.json({ ok: true, affected: ids.length });
  }

  if (body?.action === 'mark_spam') {
    await c.env.DB.prepare(`UPDATE inquiries SET is_spam = 1 WHERE customer_id IN (${placeholders})`)
      .bind(...ids)
      .run();
    return c.json({ ok: true, affected: ids.length });
  }

  if (body?.action === 'assign') {
    const repId = body.rep_id ? Number(body.rep_id) : null;
    if (repId !== null) {
      const rep = await c.env.DB.prepare('SELECT id FROM sales_reps WHERE id = ?')
        .bind(repId)
        .first<SalesRep>();
      if (!rep) return c.json({ ok: false, error: '目标业务员不存在' }, 404);
    }
    await c.env.DB.prepare(
      `UPDATE customers
       SET assigned_rep_id = ?,
           assigned_at = CASE WHEN ? IS NOT NULL AND assigned_at IS NULL THEN CURRENT_TIMESTAMP ELSE assigned_at END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id IN (${placeholders})`
    )
      .bind(repId, repId, ...ids)
      .run();
    return c.json({ ok: true, affected: ids.length });
  }

  return c.json({ ok: false, error: '不支持的批量操作类型' }, 400);
});

app.post('/admin/inquiries/:id/restore', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的询盘 ID' }, 400);
  }
  await c.env.DB.prepare('UPDATE inquiries SET is_spam = 0 WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

app.delete('/admin/customers/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的客户 ID' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM customers WHERE id = ?')
    .bind(id)
    .first<{ id: number }>();
  if (!existing) {
    return c.json({ ok: false, error: '客户不存在或已被删除' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM inquiries WHERE customer_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM customers WHERE id = ?').bind(id),
  ]);

  return c.json({ ok: true, deleted_customer_id: id });
});

app.delete('/admin/inquiries/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的询盘 ID' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id, customer_id FROM inquiries WHERE id = ?')
    .bind(id)
    .first<{ id: number; customer_id: number }>();
  if (!existing) {
    return c.json({ ok: false, error: '询盘记录不存在或已被删除' }, 404);
  }

  await c.env.DB.prepare('DELETE FROM inquiries WHERE id = ?').bind(id).run();

  const remaining = await c.env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM inquiries WHERE customer_id = ?'
  )
    .bind(existing.customer_id)
    .first<{ cnt: number }>();

  let deletedCustomer = false;
  if (Number(remaining?.cnt ?? 0) === 0) {
    await c.env.DB.prepare('DELETE FROM customers WHERE id = ?')
      .bind(existing.customer_id)
      .run();
    deletedCustomer = true;
  }

  return c.json({
    ok: true,
    deleted_inquiry_id: id,
    deleted_customer: deletedCustomer,
  });
});

app.delete('/admin/spam', async (c) => {
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM inquiries WHERE is_spam = 1'),
    c.env.DB.prepare(
      'DELETE FROM customers WHERE NOT EXISTS (SELECT 1 FROM inquiries i WHERE i.customer_id = customers.id)'
    ),
  ]);
  return c.json({ ok: true });
});

// 17. 业务员列表管理
app.get('/admin/reps', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT
       r.*,
       (SELECT COUNT(*) FROM customers c WHERE c.assigned_rep_id = r.id) AS customer_count,
       (SELECT COUNT(*) FROM customers c WHERE c.assigned_rep_id = r.id AND c.assigned_at >= datetime('now', '-7 days')) AS week_assigned_count
     FROM sales_reps r
     ORDER BY r.is_active DESC, r.id ASC`
  ).all<SalesRep>();

  return c.json({ ok: true, items: results ?? [] });
});

app.post('/admin/reps', async (c) => {
  const body = await c.req
    .json<{
      name?: string;
      email?: string;
      wecom_userid?: string;
      feishu_openid?: string;
      is_active?: number;
    }>()
    .catch(() => null);

  const name = cleanText(body?.name);
  if (!name) {
    return c.json({ ok: false, error: '业务员姓名不能为空' }, 400);
  }

  const email = cleanText(body?.email)?.toLowerCase() ?? null;
  const res = await c.env.DB.prepare(
    `INSERT INTO sales_reps (name, email, wecom_userid, feishu_openid, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  )
    .bind(
      name,
      email,
      cleanText(body?.wecom_userid),
      cleanText(body?.feishu_openid),
      body?.is_active === 0 ? 0 : 1
    )
    .run();

  const created = await c.env.DB.prepare('SELECT * FROM sales_reps WHERE id = ?')
    .bind(Number(res.meta.last_row_id))
    .first<SalesRep>();

  return c.json({ ok: true, item: created }, 201);
});

async function handleUpdateRep(
  db: D1Database,
  id: number,
  body: {
    name?: string;
    email?: string | null;
    wecom_userid?: string | null;
    feishu_openid?: string | null;
    is_active?: number;
  }
) {
  const existing = await db
    .prepare('SELECT * FROM sales_reps WHERE id = ?')
    .bind(id)
    .first<SalesRep>();

  if (!existing) {
    return { status: 404 as const, error: '业务员不存在' };
  }

  const nextName = body.name !== undefined ? cleanText(body.name) : existing.name;
  if (!nextName) {
    return { status: 400 as const, error: '业务员姓名不能为空' };
  }

  const nextEmail =
    body.email !== undefined ? (cleanText(body.email)?.toLowerCase() ?? null) : existing.email;
  const nextWecom =
    body.wecom_userid !== undefined ? cleanText(body.wecom_userid) : existing.wecom_userid;
  const nextFeishu =
    body.feishu_openid !== undefined ? cleanText(body.feishu_openid) : existing.feishu_openid;
  const nextActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;

  await db
    .prepare(
      `UPDATE sales_reps
       SET name = ?, email = ?, wecom_userid = ?, feishu_openid = ?, is_active = ?
       WHERE id = ?`
    )
    .bind(nextName, nextEmail, nextWecom, nextFeishu, nextActive, id)
    .run();

  const updated = await db
    .prepare(
      `SELECT r.*,
         (SELECT COUNT(*) FROM customers c WHERE c.assigned_rep_id = r.id) AS customer_count,
         (SELECT COUNT(*) FROM customers c WHERE c.assigned_rep_id = r.id AND c.assigned_at >= datetime('now', '-7 days')) AS week_assigned_count
       FROM sales_reps r WHERE r.id = ?`
    )
    .bind(id)
    .first<SalesRep>();

  return { status: 200 as const, item: updated };
}

app.put('/admin/reps', async (c) => {
  const body = await c.req
    .json<{
      id?: number;
      name?: string;
      email?: string | null;
      wecom_userid?: string | null;
      feishu_openid?: string | null;
      is_active?: number;
    }>()
    .catch(() => null);

  const id = Number(body?.id);
  if (!body || !Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '缺少有效的业务员 ID' }, 400);
  }
  const res = await handleUpdateRep(c.env.DB, id, body);
  if (res.status !== 200) {
    return c.json({ ok: false, error: res.error }, res.status);
  }
  return c.json({ ok: true, item: res.item });
});

app.put('/admin/reps/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的业务员 ID' }, 400);
  }
  const body = await c.req
    .json<{
      name?: string;
      email?: string | null;
      wecom_userid?: string | null;
      feishu_openid?: string | null;
      is_active?: number;
    }>()
    .catch(() => null);
  if (!body) {
    return c.json({ ok: false, error: '无效的请求体' }, 400);
  }
  const res = await handleUpdateRep(c.env.DB, id, body);
  if (res.status !== 200) {
    return c.json({ ok: false, error: res.error }, res.status);
  }
  return c.json({ ok: true, item: res.item });
});

app.delete('/admin/reps/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ ok: false, error: '无效的业务员 ID' }, 400);
  }
  const assigned = await c.env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM customers WHERE assigned_rep_id = ?'
  )
    .bind(id)
    .first<{ cnt: number }>();

  if (Number(assigned?.cnt ?? 0) > 0) {
    return c.json(
      { ok: false, error: '该业务员名下已有归属客户，无法删除，建议设为“停用”' },
      400
    );
  }

  await c.env.DB.prepare('DELETE FROM sales_reps WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

// 18. 系统配置与功能选配开关
app.get('/admin/settings', async (c) => {
  const settings = await getSettingsMap(c.env.DB);
  return c.json({
    ok: true,
    settings: sanitizePublicSettings(settings),
  });
});

app.post('/admin/settings', async (c) => {
  const body = await c.req
    .json<
      Partial<SettingsMap> & {
        new_admin_password?: string;
      }
    >()
    .catch(() => null);

  if (!body) {
    return c.json({ ok: false, error: '无效的配置参数' }, 400);
  }

  const updates: Partial<SettingsMap> = {};
  if (typeof body.wp_api_secret === 'string') {
    const trimmed = body.wp_api_secret.trim();
    if (!trimmed) {
      return c.json({ ok: false, error: 'API Secret 不能为空' }, 400);
    }
    updates.wp_api_secret = trimmed;
  }
  if (typeof body.feishu_webhook === 'string') updates.feishu_webhook = body.feishu_webhook.trim();
  if (typeof body.wecom_webhook === 'string') updates.wecom_webhook = body.wecom_webhook.trim();
  if (typeof body.spam_keywords === 'string') updates.spam_keywords = body.spam_keywords.trim();
  if (typeof body.public_email_domains === 'string') {
    updates.public_email_domains = body.public_email_domains.trim();
  }
  if (
    typeof body.email_provider === 'string' &&
    ['mailto', 'smtp', 'wp_relay'].includes(body.email_provider.trim().toLowerCase())
  ) {
    const p = body.email_provider.trim().toLowerCase();
    updates.email_provider = p === 'wp_relay' ? 'smtp' : p;
  }
  if (typeof body.email_from === 'string') updates.email_from = body.email_from.trim();
  if (typeof body.email_from_name === 'string') {
    updates.email_from_name = body.email_from_name.trim();
  }
  if (typeof body.email_cc === 'string') updates.email_cc = body.email_cc.trim();
  if (typeof body.email_wp_site_url === 'string') {
    updates.email_wp_site_url = body.email_wp_site_url.trim().replace(/\/+$/, '');
  }
  if (typeof body.email_smtp_host === 'string') {
    updates.email_smtp_host = body.email_smtp_host.trim();
  }
  if (typeof body.email_smtp_port === 'string') {
    updates.email_smtp_port = body.email_smtp_port.trim() || '465';
  }
  if (
    typeof body.email_smtp_secure === 'string' &&
    ['ssl', 'tls', 'none'].includes(body.email_smtp_secure.trim().toLowerCase())
  ) {
    updates.email_smtp_secure = body.email_smtp_secure.trim().toLowerCase();
  }
  if (typeof body.email_smtp_user === 'string') {
    updates.email_smtp_user = body.email_smtp_user.trim();
  }
  // 留空时不覆盖已保存的 SMTP 授权码；传 clear_smtp_pass=true 时清空
  if ((body as { clear_smtp_pass?: boolean }).clear_smtp_pass) {
    updates.email_smtp_pass = '';
  } else if (typeof body.email_smtp_pass === 'string' && body.email_smtp_pass.trim()) {
    updates.email_smtp_pass = body.email_smtp_pass.trim();
  }

  for (const flagKey of FEATURE_FLAG_KEYS) {
    const rawVal = body[flagKey];
    if (typeof rawVal === 'string' && (rawVal === '1' || rawVal === '0')) {
      updates[flagKey] = rawVal;
    } else if (typeof rawVal === 'boolean') {
      updates[flagKey] = rawVal ? '1' : '0';
    }
  }

  const nextPassword =
    typeof body.new_admin_password === 'string' && body.new_admin_password.trim()
      ? body.new_admin_password.trim()
      : typeof body.admin_password === 'string' && body.admin_password.trim()
        ? body.admin_password.trim()
        : null;

  if (nextPassword) {
    if (nextPassword.length < 6) {
      return c.json({ ok: false, error: '管理员密码长度至少为 6 位' }, 400);
    }
    updates.admin_password = await hashPassword(nextPassword);
  }

  await upsertSettings(c.env.DB, updates);
  const latestSettings = await getSettingsMap(c.env.DB);

  let newToken: string | undefined;
  let expiresAt: number | undefined;
  if (updates.admin_password || updates.wp_api_secret) {
    const issued = await issueAdminToken(c.env, latestSettings);
    newToken = issued.token;
    expiresAt = issued.expiresAt;
  }

  return c.json({
    ok: true,
    token: newToken,
    expiresAt,
    settings: sanitizePublicSettings(latestSettings),
  });
});

app.post('/admin/settings/test-push', async (c) => {
  const body: { feishu_webhook?: string; wecom_webhook?: string } = await c.req
    .json<{ feishu_webhook?: string; wecom_webhook?: string }>()
    .catch(() => ({}));

  const saved = await getSettingsMap(c.env.DB);
  const feishu =
    typeof body.feishu_webhook === 'string' ? body.feishu_webhook.trim() : saved.feishu_webhook;
  const wecom =
    typeof body.wecom_webhook === 'string' ? body.wecom_webhook.trim() : saved.wecom_webhook;

  if (!feishu && !wecom) {
    return c.json({ ok: false, error: '请先至少填写一个飞书或企业微信 Webhook 地址' }, 400);
  }

  const reqUrl = new URL(c.req.url);
  const results = await sendTestNotifications(
    { feishu_webhook: feishu, wecom_webhook: wecom },
    reqUrl.host
  );

  return c.json({
    ok: results.feishu.ok || results.wecom.ok,
    results,
  });
});

// 19. 测试企业邮箱 SMTP 转发与 CC 抄送连通性
app.post('/admin/settings/test-email', async (c) => {
  const body = await c.req
    .json<{
      to?: string;
      email_provider?: string;
      email_from?: string;
      email_from_name?: string;
      email_cc?: string;
      email_wp_site_url?: string;
      email_smtp_host?: string;
      email_smtp_port?: string;
      email_smtp_secure?: string;
      email_smtp_user?: string;
      email_smtp_pass?: string;
    }>()
    .catch(() => ({} as Record<string, string | undefined>));

  const saved = await getSettingsMap(c.env.DB);
  const effective: SettingsMap = {
    ...saved,
    email_provider:
      typeof body.email_provider === 'string' ? body.email_provider.trim() : saved.email_provider,
    email_from: typeof body.email_from === 'string' ? body.email_from.trim() : saved.email_from,
    email_from_name:
      typeof body.email_from_name === 'string' ? body.email_from_name.trim() : saved.email_from_name,
    email_cc: typeof body.email_cc === 'string' ? body.email_cc.trim() : saved.email_cc,
    email_wp_site_url:
      typeof body.email_wp_site_url === 'string'
        ? body.email_wp_site_url.trim().replace(/\/+$/, '')
        : saved.email_wp_site_url,
    email_smtp_host:
      typeof body.email_smtp_host === 'string' ? body.email_smtp_host.trim() : saved.email_smtp_host,
    email_smtp_port:
      typeof body.email_smtp_port === 'string' ? body.email_smtp_port.trim() : saved.email_smtp_port,
    email_smtp_secure:
      typeof body.email_smtp_secure === 'string'
        ? body.email_smtp_secure.trim()
        : saved.email_smtp_secure,
    email_smtp_user:
      typeof body.email_smtp_user === 'string' ? body.email_smtp_user.trim() : saved.email_smtp_user,
    email_smtp_pass:
      typeof body.email_smtp_pass === 'string' && body.email_smtp_pass.trim()
        ? body.email_smtp_pass.trim()
        : saved.email_smtp_pass,
  };

  const toList = parseEmailList(body.to || effective.email_from || effective.email_smtp_user);
  if (toList.length === 0) {
    return c.json({ ok: false, error: '请填写有效的测试收件邮箱地址' }, 400);
  }

  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const ccList = parseEmailList(effective.email_cc);
  const smtpLabel = effective.email_smtp_host
    ? `${effective.email_smtp_host}:${effective.email_smtp_port} (${effective.email_smtp_secure.toUpperCase()})`
    : 'WordPress 站内默认 SMTP';
  const result = await dispatchEmail(effective, {
    to: toList,
    cc: ccList,
    subject: '【SoloTrade CRM】企业邮箱转发与 CC 抄送测试成功',
    text: `SoloTrade CRM 企业邮箱转发测试成功！\n发送时间：${now} UTC\n发件服务器：${smtpLabel}\n发件人：${effective.email_from || effective.email_smtp_user}\n抄送 CC：${ccList.join(', ') || '无'}`,
    html: `<div style="font-family:sans-serif;padding:16px;border:1px solid #e2e8f0;border-radius:8px;max-width:520px;"><h3 style="color:#4f46e5;margin-top:0;">✅ SoloTrade CRM 企业邮箱转发测试成功</h3><p>发送时间：${now} UTC</p><p>发件服务器：<strong>${smtpLabel}</strong></p><p>默认抄送 (CC)：<strong>${ccList.join(', ') || '无'}</strong></p></div>`,
  });

  return c.json({ ok: result.ok, error: result.error, result }, result.ok ? 200 : 502);
});

export const onRequest = handle(app);
