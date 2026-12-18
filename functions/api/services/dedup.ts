import type { CustomerWithRep, Inquiry, LeadInput, SettingsMap } from '../types';
import { isFeatureEnabled, isPublicEmailDomain, parseCsvList } from './settings';
import { inferCountryFromPhone } from './country';

export interface NormalizedEmail {
  email: string | null;
  emailDomain: string | null;
}

export interface NormalizedPhone {
  phoneRaw: string | null;
  phoneClean: string | null;
  phoneLast8: string | null;
}

export interface SpamResult {
  isSpam: boolean;
  matchedKeyword: string | null;
}

export interface CollisionMatch {
  customer: CustomerWithRep;
  level: 'exact' | 'suspected';
  matchReason: string;
}

export interface ProcessedLeadResult {
  customer: CustomerWithRep;
  inquiry: Inquiry;
  isDuplicate: boolean;
  isRapidDuplicate: boolean;
  matchLevel: 'exact' | 'suspected' | null;
  matchReason: string | null;
  isSpam: boolean;
  matchedSpamKeyword: string | null;
}

export interface RealtimeSearchItem {
  customer: CustomerWithRep;
  match_level: 'exact' | 'suspected' | 'fuzzy';
  match_reason: string;
  inquiry_count: number;
  latest_inquiry: {
    id: number;
    source_channel: string;
    source_url: string | null;
    landing_url: string | null;
    form_name: string | null;
    utm_source: string | null;
    content: string | null;
    created_at: string;
  } | null;
}

export function cleanText(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeEmail(
  rawEmail: string | null | undefined,
  publicEmailDomains: string[]
): NormalizedEmail {
  const cleaned = cleanText(rawEmail)?.toLowerCase() ?? null;
  if (!cleaned) {
    return { email: null, emailDomain: null };
  }

  const atIndex = cleaned.lastIndexOf('@');
  if (atIndex === -1 || atIndex === cleaned.length - 1) {
    return { email: cleaned, emailDomain: null };
  }

  const domain = cleaned.slice(atIndex + 1).trim();
  if (!domain || !domain.includes('.')) {
    return { email: cleaned, emailDomain: null };
  }

  const emailDomain = isPublicEmailDomain(domain, publicEmailDomains) ? null : domain;
  return { email: cleaned, emailDomain };
}

export function normalizePhone(rawPhone: string | null | undefined): NormalizedPhone {
  const phoneRaw = cleanText(rawPhone);
  if (!phoneRaw) {
    return { phoneRaw: null, phoneClean: null, phoneLast8: null };
  }

  const digits = phoneRaw.replace(/\D/g, '');
  if (!digits) {
    return { phoneRaw, phoneClean: null, phoneLast8: null };
  }

  const phoneLast8 = digits.length >= 8 ? digits.slice(-8) : null;
  return {
    phoneRaw,
    phoneClean: digits,
    phoneLast8,
  };
}

export function normalizeCompany(rawCompany: string | null | undefined): string | null {
  const cleaned = cleanText(rawCompany);
  if (!cleaned) return null;

  const stripped = cleaned
    .toLowerCase()
    .replace(
      /\b(co\.?\s*,?\s*ltd\.?|company|limited|ltd\.?|inc\.?|incorporated|llc|llp|gmbh|corp\.?|corporation|s\.?r\.?l\.?|s\.?a\.?|b\.?v\.?|pte\.?|plc|pty\.?)\b/gi,
      ' '
    )
    .replace(/(有限责任公司|股份有限公司|有限公司|株式会社)/g, ' ')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '')
    .trim();

  return stripped.length >= 4 ? stripped : null;
}

export function detectSpam(
  input:
    | string
    | null
    | undefined
    | {
        name?: string | null;
        email?: string | null;
        company?: string | null;
        content?: string | null;
      },
  spamKeywords: string[]
): SpamResult {
  if (spamKeywords.length === 0) {
    return { isSpam: false, matchedKeyword: null };
  }

  const combined =
    typeof input === 'string'
      ? cleanText(input)
      : input && typeof input === 'object'
        ? [input.name, input.email, input.company, input.content]
            .map((v) => cleanText(v))
            .filter(Boolean)
            .join(' ')
        : null;

  if (!combined) {
    return { isSpam: false, matchedKeyword: null };
  }

  const lower = combined.toLowerCase();
  for (const kw of spamKeywords) {
    const cleanKw = kw.trim().toLowerCase();
    if (cleanKw && lower.includes(cleanKw)) {
      return { isSpam: true, matchedKeyword: kw.trim() };
    }
  }
  return { isSpam: false, matchedKeyword: null };
}

export async function computeContentHash(parts: {
  email: string | null;
  phoneClean: string | null;
  name: string | null;
  content: string | null;
  formName: string | null;
}): Promise<string> {
  const canonical = [
    parts.email ?? '',
    parts.phoneClean ?? '',
    (parts.name ?? '').toLowerCase(),
    (parts.formName ?? '').toLowerCase(),
    (parts.content ?? '').replace(/\s+/g, ' ').trim().toLowerCase(),
  ].join('|');

  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest).slice(0, 10), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

const CUSTOMER_SELECT_SQL = `
  SELECT
    c.*,
    r.name AS assigned_rep_name,
    r.email AS assigned_rep_email,
    r.wecom_userid AS assigned_rep_wecom_userid,
    r.feishu_openid AS assigned_rep_feishu_openid
  FROM customers c
  LEFT JOIN sales_reps r ON c.assigned_rep_id = r.id
`;

export async function getCustomerWithRepById(
  db: D1Database,
  id: number
): Promise<CustomerWithRep | null> {
  return db
    .prepare(`${CUSTOMER_SELECT_SQL} WHERE c.id = ?`)
    .bind(id)
    .first<CustomerWithRep>();
}

export async function findCollision(
  db: D1Database,
  normalized: {
    email: string | null;
    emailDomain: string | null;
    phoneClean: string | null;
    phoneLast8: string | null;
    companyNorm?: string | null;
  },
  options?: { enableCompanyWeakMatch?: boolean }
): Promise<CollisionMatch | null> {
  if (normalized.email) {
    const byEmail = await db
      .prepare(`${CUSTOMER_SELECT_SQL} WHERE c.email = ? ORDER BY c.created_at ASC LIMIT 1`)
      .bind(normalized.email)
      .first<CustomerWithRep>();

    if (byEmail) {
      const phoneAlsoMatches =
        Boolean(normalized.phoneClean) && byEmail.phone_clean === normalized.phoneClean;
      return {
        customer: byEmail,
        level: 'exact',
        matchReason: phoneAlsoMatches ? '邮箱与号码完全匹配' : '邮箱完全匹配',
      };
    }
  }

  if (normalized.phoneClean) {
    const byPhone = await db
      .prepare(`${CUSTOMER_SELECT_SQL} WHERE c.phone_clean = ? ORDER BY c.created_at ASC LIMIT 1`)
      .bind(normalized.phoneClean)
      .first<CustomerWithRep>();

    if (byPhone) {
      return {
        customer: byPhone,
        level: 'exact',
        matchReason: '电话/WA号码完全匹配',
      };
    }
  }

  if (normalized.phoneLast8) {
    const byLast8 = await db
      .prepare(`${CUSTOMER_SELECT_SQL} WHERE c.phone_last8 = ? ORDER BY c.created_at ASC LIMIT 1`)
      .bind(normalized.phoneLast8)
      .first<CustomerWithRep>();

    if (byLast8) {
      return {
        customer: byLast8,
        level: 'suspected',
        matchReason: `号码后8位匹配 (${normalized.phoneLast8})`,
      };
    }
  }

  if (normalized.emailDomain) {
    const byDomain = await db
      .prepare(`${CUSTOMER_SELECT_SQL} WHERE c.email_domain = ? ORDER BY c.created_at ASC LIMIT 1`)
      .bind(normalized.emailDomain)
      .first<CustomerWithRep>();

    if (byDomain) {
      return {
        customer: byDomain,
        level: 'suspected',
        matchReason: `同公司域名 @${normalized.emailDomain} 关联`,
      };
    }
  }

  if (options?.enableCompanyWeakMatch && normalized.companyNorm) {
    const byCompany = await db
      .prepare(`${CUSTOMER_SELECT_SQL} WHERE c.company_norm = ? ORDER BY c.created_at ASC LIMIT 1`)
      .bind(normalized.companyNorm)
      .first<CustomerWithRep>();

    if (byCompany) {
      return {
        customer: byCompany,
        level: 'suspected',
        matchReason: `同公司名「${byCompany.company || normalized.companyNorm}」关联`,
      };
    }
  }

  return null;
}

/**
 * 仅在管理员显式指定 A/B/C 时赋值，新询盘默认 NULL（未分级），完全由管理员手动定级
 */
export function normalizeGrade(explicitGrade?: string | null): string | null {
  if (!explicitGrade) return null;
  const upper = explicitGrade.trim().toUpperCase();
  return ['A', 'B', 'C'].includes(upper) ? upper : null;
}

export function stripUrlTrackingParams(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return rawUrl.split('?')[0] || rawUrl;
  }
}

export function inferAttributionFromUrl(sourceUrl: string | null): {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
} {
  if (!sourceUrl) {
    return { utmSource: null, utmMedium: null, utmCampaign: null };
  }
  try {
    const url = new URL(sourceUrl);
    const params = url.searchParams;
    let utmSource = cleanText(params.get('utm_source'));
    let utmMedium = cleanText(params.get('utm_medium'));
    const utmCampaign = cleanText(params.get('utm_campaign'));

    if (!utmSource) {
      if (params.get('gclid') || params.get('gbraid') || params.get('wbraid')) {
        utmSource = 'google_ads';
        if (!utmMedium) utmMedium = 'cpc';
      } else if (params.get('fbclid')) {
        utmSource = 'facebook_ads';
        if (!utmMedium) utmMedium = 'paid_social';
      } else if (params.get('msclkid')) {
        utmSource = 'bing_ads';
        if (!utmMedium) utmMedium = 'cpc';
      } else if (params.get('ttclid')) {
        utmSource = 'tiktok_ads';
        if (!utmMedium) utmMedium = 'paid_social';
      }
    }

    return { utmSource, utmMedium, utmCampaign };
  } catch {
    return { utmSource: null, utmMedium: null, utmCampaign: null };
  }
}

export async function processIncomingLead(
  db: D1Database,
  input: LeadInput,
  settings: SettingsMap
): Promise<ProcessedLeadResult> {
  const publicDomains = parseCsvList(settings.public_email_domains);
  const spamKeywords = parseCsvList(settings.spam_keywords);

  const name = cleanText(input.name);
  const company = cleanText(input.company);
  const companyNorm = normalizeCompany(company);
  const { email, emailDomain } = normalizeEmail(input.email, publicDomains);
  const { phoneRaw, phoneClean, phoneLast8 } = normalizePhone(input.phone);

  // 未填国家时自动按手机号国际区号识别
  const country = cleanText(input.country) || inferCountryFromPhone(phoneRaw);
  const notes = cleanText(input.notes);
  const nextFollowUpAt = cleanText(input.next_follow_up_at);
  const content = cleanText(input.content);
  const sourceChannel = cleanText(input.source_channel)?.toUpperCase() || 'WP_FORM';
  const sourceUrl = cleanText(input.source_url);
  const rawLandingUrl = cleanText(input.landing_url);
  const formName = cleanText(input.form_name);

  // 同时从 landing_url 和 source_url 解析 UTM / gclid / fbclid / msclkid / ttclid
  const landingAttr = inferAttributionFromUrl(rawLandingUrl);
  const sourceAttr = inferAttributionFromUrl(sourceUrl);
  const utmSource = cleanText(input.utm_source) || landingAttr.utmSource || sourceAttr.utmSource;
  const utmMedium = cleanText(input.utm_medium) || landingAttr.utmMedium || sourceAttr.utmMedium;
  const utmCampaign =
    cleanText(input.utm_campaign) || landingAttr.utmCampaign || sourceAttr.utmCampaign;

  // 若是广告来源但没传独立 landing_url，将去除跟踪参数后的干净落地页记录为 landing_url
  const landingUrl =
    stripUrlTrackingParams(rawLandingUrl) ||
    (utmSource && sourceUrl ? stripUrlTrackingParams(sourceUrl) : null);

  const stage =
    input.stage &&
    ['NEW', 'FOLLOWING', 'QUOTED', 'SAMPLE', 'WON', 'LOST'].includes(input.stage.toUpperCase())
      ? input.stage.toUpperCase()
      : 'NEW';
  const grade = normalizeGrade(input.grade);
  const rawPayloadStr =
    input.raw_payload !== undefined
      ? typeof input.raw_payload === 'string'
        ? input.raw_payload
        : JSON.stringify(input.raw_payload)
      : null;

  const contentHash = await computeContentHash({
    email,
    phoneClean,
    name,
    content,
    formName,
  });

  // 60 秒防连点幂等保护（选配开关 feature_dedup_60s_guard）
  if (!input.skip_rapid_guard && isFeatureEnabled(settings, 'feature_dedup_60s_guard')) {
    const recent = await db
      .prepare(
        `SELECT * FROM inquiries
         WHERE content_hash = ?
           AND created_at >= datetime('now', '-60 seconds')
         ORDER BY id DESC
         LIMIT 1`
      )
      .bind(contentHash)
      .first<Inquiry>();

    if (recent) {
      const existingCustomer = await getCustomerWithRepById(db, recent.customer_id);
      if (existingCustomer) {
        return {
          customer: existingCustomer,
          inquiry: recent,
          isDuplicate: Boolean(recent.is_duplicate),
          isRapidDuplicate: true,
          matchLevel: null,
          matchReason: '60秒内重复提交已自动幂等忽略',
          isSpam: Boolean(recent.is_spam),
          matchedSpamKeyword: null,
        };
      }
    }
  }

  const spamResult = input.skip_spam_check
    ? { isSpam: false, matchedKeyword: null }
    : detectSpam({ name, email, company, content }, spamKeywords);

  let collision: CollisionMatch | null = null;
  if (input.force_customer_id) {
    const forced = await getCustomerWithRepById(db, input.force_customer_id);
    if (forced) {
      collision = {
        customer: forced,
        level: 'exact',
        matchReason: '手动关联既有客户档案',
      };
    }
  } else {
    collision = await findCollision(
      db,
      {
        email,
        emailDomain,
        phoneClean,
        phoneLast8,
        companyNorm,
      },
      {
        enableCompanyWeakMatch: isFeatureEnabled(settings, 'feature_company_weak_match'),
      }
    );
  }

  let customerId: number;
  let isDuplicate = false;
  let matchLevel: 'exact' | 'suspected' | null = null;
  let matchReason: string | null = null;

  if (collision) {
    isDuplicate = true;
    matchLevel = collision.level;
    matchReason = collision.matchReason;
    customerId = collision.customer.id;

    const existing = collision.customer;
    const nextName = existing.name || name;
    const nextEmail = existing.email || email;
    const nextEmailDomain = existing.email_domain || emailDomain;
    const nextPhoneRaw = existing.phone_raw || phoneRaw;
    const nextPhoneClean = existing.phone_clean || phoneClean;
    const nextPhoneLast8 = existing.phone_last8 || phoneLast8;
    const nextCompany = existing.company || company;
    const nextCompanyNorm = existing.company_norm || companyNorm;
    const nextCountry = existing.country || country;
    const nextAssignedRepId =
      existing.assigned_rep_id ?? (input.assigned_rep_id ? Number(input.assigned_rep_id) : null);
    const shouldSetAssignedAt = existing.assigned_rep_id === null && nextAssignedRepId !== null;

    await db
      .prepare(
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
             assigned_rep_id = ?,
             assigned_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE assigned_at END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .bind(
        nextName,
        nextEmail,
        nextEmailDomain,
        nextPhoneRaw,
        nextPhoneClean,
        nextPhoneLast8,
        nextCompany,
        nextCompanyNorm,
        nextCountry,
        nextAssignedRepId,
        shouldSetAssignedAt ? 1 : 0,
        customerId
      )
      .run();
  } else {
    const assignedRepId = input.assigned_rep_id ? Number(input.assigned_rep_id) : null;
    const insertCustomer = await db
      .prepare(
        `INSERT INTO customers (
          name, email, email_domain, phone_raw, phone_clean, phone_last8,
          company, company_norm, country, stage, grade, notes, next_follow_up_at,
          assigned_rep_id, assigned_at, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, CASE WHEN ? IS NOT NULL THEN CURRENT_TIMESTAMP ELSE NULL END, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        )`
      )
      .bind(
        name,
        email,
        emailDomain,
        phoneRaw,
        phoneClean,
        phoneLast8,
        company,
        companyNorm,
        country,
        stage,
        grade,
        notes,
        nextFollowUpAt,
        assignedRepId,
        assignedRepId
      )
      .run();

    customerId = Number(insertCustomer.meta.last_row_id);
  }

  const insertInquiry = await db
    .prepare(
      `INSERT INTO inquiries (
        customer_id, source_channel, source_url, landing_url, form_name, content,
        raw_payload, is_duplicate, match_reason, is_spam,
        utm_source, utm_medium, utm_campaign, content_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
    )
    .bind(
      customerId,
      sourceChannel,
      sourceUrl,
      landingUrl,
      formName,
      content,
      rawPayloadStr,
      isDuplicate ? 1 : 0,
      matchReason,
      spamResult.isSpam ? 1 : 0,
      utmSource,
      utmMedium,
      utmCampaign,
      contentHash
    )
    .run();

  const inquiryId = Number(insertInquiry.meta.last_row_id);
  const [customer, inquiry] = await Promise.all([
    getCustomerWithRepById(db, customerId),
    db.prepare('SELECT * FROM inquiries WHERE id = ?').bind(inquiryId).first<Inquiry>(),
  ]);

  if (!customer || !inquiry) {
    throw new Error('Failed to load saved customer or inquiry record');
  }

  return {
    customer,
    inquiry,
    isDuplicate,
    isRapidDuplicate: false,
    matchLevel,
    matchReason,
    isSpam: spamResult.isSpam,
    matchedSpamKeyword: spamResult.matchedKeyword,
  };
}

export async function searchCustomersRealtime(
  db: D1Database,
  rawQuery: string,
  settings: SettingsMap
): Promise<RealtimeSearchItem[]> {
  const q = rawQuery.trim();
  if (!q) return [];

  const publicDomains = parseCsvList(settings.public_email_domains);
  const { email, emailDomain } = normalizeEmail(q, publicDomains);
  const { phoneClean, phoneLast8 } = normalizePhone(q);
  const companyNorm = normalizeCompany(q);

  const bareDomainCandidate =
    !q.includes('@') && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(q) ? q.toLowerCase() : null;
  const effectiveDomain =
    emailDomain ||
    (bareDomainCandidate && !isPublicEmailDomain(bareDomainCandidate, publicDomains)
      ? bareDomainCandidate
      : null);

  const likePattern = `%${q.toLowerCase()}%`;
  const phoneLikePattern = phoneClean && phoneClean.length >= 4 ? `%${phoneClean}%` : null;

  const conditions: string[] = [
    "LOWER(COALESCE(c.name, '')) LIKE ?",
    "LOWER(COALESCE(c.email, '')) LIKE ?",
    "LOWER(COALESCE(c.company, '')) LIKE ?",
    "LOWER(COALESCE(c.phone_raw, '')) LIKE ?",
  ];
  const bindings: (string | number)[] = [likePattern, likePattern, likePattern, likePattern];

  if (phoneLikePattern) {
    conditions.push("COALESCE(c.phone_clean, '') LIKE ?");
    bindings.push(phoneLikePattern);
  }
  if (phoneLast8) {
    conditions.push('c.phone_last8 = ?');
    bindings.push(phoneLast8);
  }
  if (effectiveDomain) {
    conditions.push('c.email_domain = ?');
    bindings.push(effectiveDomain);
  }
  if (companyNorm && isFeatureEnabled(settings, 'feature_company_weak_match')) {
    conditions.push('c.company_norm = ?');
    bindings.push(companyNorm);
  }

  const sql = `
    ${CUSTOMER_SELECT_SQL}
    WHERE (${conditions.join(' OR ')})
      AND EXISTS (SELECT 1 FROM inquiries i WHERE i.customer_id = c.id AND i.is_spam = 0)
    ORDER BY c.updated_at DESC
    LIMIT 12
  `;

  const { results } = await db.prepare(sql).bind(...bindings).all<CustomerWithRep>();
  const customers = results ?? [];
  if (customers.length === 0) return [];

  const items: RealtimeSearchItem[] = await Promise.all(
    customers.map(async (customer) => {
      let matchLevel: 'exact' | 'suspected' | 'fuzzy' = 'fuzzy';
      let matchReason = '关键词模糊匹配';

      if (email && customer.email === email) {
        matchLevel = 'exact';
        matchReason = '邮箱完全匹配';
      } else if (phoneClean && phoneClean.length >= 6 && customer.phone_clean === phoneClean) {
        matchLevel = 'exact';
        matchReason = '电话/WA号码完全匹配';
      } else if (phoneLast8 && customer.phone_last8 === phoneLast8) {
        matchLevel = 'suspected';
        matchReason = `号码后8位匹配 (${phoneLast8})`;
      } else if (effectiveDomain && customer.email_domain === effectiveDomain) {
        matchLevel = 'suspected';
        matchReason = `同公司域名 @${effectiveDomain} 关联`;
      } else if (companyNorm && customer.company_norm === companyNorm) {
        matchLevel = 'suspected';
        matchReason = '同公司名称关联';
      } else if (customer.company && customer.company.toLowerCase().includes(q.toLowerCase())) {
        matchLevel = 'fuzzy';
        matchReason = '公司名称匹配';
      } else if (customer.name && customer.name.toLowerCase().includes(q.toLowerCase())) {
        matchLevel = 'fuzzy';
        matchReason = '客户姓名匹配';
      }

      const [countRow, latest] = await Promise.all([
        db
          .prepare('SELECT COUNT(*) AS cnt FROM inquiries WHERE customer_id = ? AND is_spam = 0')
          .bind(customer.id)
          .first<{ cnt: number }>(),
        db
          .prepare(
            `SELECT id, source_channel, source_url, landing_url, form_name, utm_source, content, created_at
             FROM inquiries
             WHERE customer_id = ? AND is_spam = 0
             ORDER BY created_at DESC, id DESC
             LIMIT 1`
          )
          .bind(customer.id)
          .first<{
            id: number;
            source_channel: string;
            source_url: string | null;
            landing_url: string | null;
            form_name: string | null;
            utm_source: string | null;
            content: string | null;
            created_at: string;
          }>(),
      ]);

      return {
        customer,
        match_level: matchLevel,
        match_reason: matchReason,
        inquiry_count: Number(countRow?.cnt ?? 0),
        latest_inquiry: latest ?? null,
      };
    })
  );

  const rank = { exact: 0, suspected: 1, fuzzy: 2 };
  items.sort((a, b) => rank[a.match_level] - rank[b.match_level]);
  return items;
}
