import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { app } from '../functions/api/[[route]]';
import {
  detectSpam,
  inferAttributionFromUrl,
  normalizeCompany,
  normalizeEmail,
  normalizePhone,
} from '../functions/api/services/dedup';
import {
  buildDuplicateLeadMarkdown,
  buildNewLeadMarkdown,
  sendAssignNotification,
  sendDualNotifications,
} from '../functions/api/services/notify';
import { buildForwardEmailContent, dispatchEmail, parseEmailList } from '../functions/api/services/email';
import { DEFAULT_SETTINGS } from '../functions/api/services/settings';
import type { Env } from '../functions/api/types';

/**
 * Lightweight Cloudflare D1Database adapter backed by Node's built-in SQLite (in-memory)
 */
function createInMemoryD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  const schemaSql = readFileSync(resolve(process.cwd(), 'schema.sql'), 'utf-8');
  sqlite.exec(schemaSql);

  const makeStmt = (sql: string, params: unknown[] = []) => {
    const stmt: Partial<D1PreparedStatement> = {
      bind(...values: unknown[]) {
        return makeStmt(sql, values) as D1PreparedStatement;
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const prepared = sqlite.prepare(sql);
        const row = prepared.get(...(params as [])) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return (row[colName] ?? null) as T | null;
        return row as T;
      },
      async all<T = Record<string, unknown>>() {
        const prepared = sqlite.prepare(sql);
        const results = prepared.all(...(params as [])) as T[];
        return {
          results,
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: results.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      },
      async run() {
        const prepared = sqlite.prepare(sql);
        const info = prepared.run(...(params as []));
        return {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
            changed_db: Number(info.changes ?? 0) > 0,
            changes: Number(info.changes ?? 0),
          },
        };
      },
    };
    return stmt;
  };

  const d1: Partial<D1Database> = {
    prepare(sql: string) {
      return makeStmt(sql) as D1PreparedStatement;
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results as D1Result<T>[];
    },
  };

  return d1 as D1Database;
}

describe('SoloTrade CRM - Normalization & Spam Filtering', () => {
  const publicDomains = DEFAULT_SETTINGS.public_email_domains.split(',');
  const spamKeywords = DEFAULT_SETTINGS.spam_keywords.split(',');

  it('normalizes corporate and public emails accurately including regional providers like hotmail.fr', () => {
    expect(normalizeEmail('  Alice@AcmeCorp.com ', publicDomains)).toEqual({
      email: 'alice@acmecorp.com',
      emailDomain: 'acmecorp.com',
    });
    expect(normalizeEmail('Bob@GMAIL.COM', publicDomains)).toEqual({
      email: 'bob@gmail.com',
      emailDomain: null,
    });
    expect(normalizeEmail('rastaphil@hotmail.fr', publicDomains)).toEqual({
      email: 'rastaphil@hotmail.fr',
      emailDomain: null,
    });
    expect(normalizeEmail('jean@orange.fr', publicDomains)).toEqual({
      email: 'jean@orange.fr',
      emailDomain: null,
    });
    expect(normalizeEmail('buyer@yahoo.co.uk', publicDomains)).toEqual({
      email: 'buyer@yahoo.co.uk',
      emailDomain: null,
    });
    expect(normalizeEmail('', publicDomains)).toEqual({
      email: null,
      emailDomain: null,
    });
  });

  it('cleans phone numbers and extracts last 8 digits', () => {
    expect(normalizePhone('+1 (415) 890-1234')).toEqual({
      phoneRaw: '+1 (415) 890-1234',
      phoneClean: '14158901234',
      phoneLast8: '58901234',
    });
    expect(normalizePhone('12345')).toEqual({
      phoneRaw: '12345',
      phoneClean: '12345',
      phoneLast8: null,
    });
  });

  it('detects spam keywords case-insensitively across name, email, company, and content', () => {
    expect(detectSpam('We offer top SEO SERVICE and ranking!', spamKeywords)).toEqual({
      isSpam: true,
      matchedKeyword: 'SEO service',
    });
    expect(
      detectSpam(
        { name: 'Alex', email: 'promo@backlinks-agency.com', company: 'Growth', content: 'Hi' },
        spamKeywords
      )
    ).toEqual({
      isSpam: true,
      matchedKeyword: 'backlinks',
    });
    expect(detectSpam('Please quote 500pcs CNC parts to Germany', spamKeywords)).toEqual({
      isSpam: false,
      matchedKeyword: null,
    });
  });

  it('normalizes company names stripping legal suffixes', () => {
    expect(normalizeCompany('SolarTech Industrial Co., Ltd.')).toBe('solartechindustrial');
    expect(normalizeCompany('SolarTech Industrial GmbH')).toBe('solartechindustrial');
    expect(normalizeCompany('AB Ltd')).toBeNull();
  });

  it('infers google_ads, facebook_ads, bing_ads, tiktok_ads from click IDs in URL', () => {
    expect(inferAttributionFromUrl('https://shop.com/?gclid=12345')).toEqual({
      utmSource: 'google_ads',
      utmMedium: 'cpc',
      utmCampaign: null,
    });
    expect(inferAttributionFromUrl('https://shop.com/?fbclid=abc')).toEqual({
      utmSource: 'facebook_ads',
      utmMedium: 'paid_social',
      utmCampaign: null,
    });
    expect(inferAttributionFromUrl('https://shop.com/?msclkid=xyz')).toEqual({
      utmSource: 'bing_ads',
      utmMedium: 'cpc',
      utmCampaign: null,
    });
    expect(inferAttributionFromUrl('https://shop.com/?utm_source=linkedin&gclid=123')).toEqual({
      utmSource: 'linkedin',
      utmMedium: null,
      utmCampaign: null,
    });
  });
});

describe('SoloTrade CRM - Dual Notifications', () => {
  it('formats Case A (new lead) and Case B (duplicate with copyable block) markdown', () => {
    const baseCustomer = {
      id: 42,
      name: 'John Smith',
      email: 'john@abc-industrial.com',
      email_domain: 'abc-industrial.com',
      phone_raw: '+49 170 1234567',
      phone_clean: '491701234567',
      phone_last8: '01234567',
      company: 'ABC Industrial GmbH',
      company_norm: 'abcindustrial',
      country: 'Germany',
      stage: 'NEW',
      grade: 'B',
      notes: null,
      next_follow_up_at: null,
      assigned_rep_id: 1,
      assigned_rep_name: '张三',
      assigned_at: '2026-11-01 10:00:00',
      created_at: '2026-11-01 09:00:00',
      updated_at: '2026-11-30 09:00:00',
    };
    const inquiry = {
      id: 101,
      customer_id: 42,
      source_channel: 'WP_FORM',
      source_url: 'https://shop.example.com/valve-304',
      landing_url: 'https://shop.example.com/valve-304',
      form_name: 'RFQ Form',
      content: 'Need 200 valves FOB Ningbo',
      raw_payload: null,
      is_duplicate: 1,
      match_reason: '同公司域名 @abc-industrial.com 关联',
      is_spam: 0,
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'valve-de',
      content_hash: null,
      created_at: '2026-11-30 09:00:00',
    };

    const mdNew = buildNewLeadMarkdown({
      customer: baseCustomer,
      inquiry,
      isDuplicate: false,
      matchReason: null,
      domain: 'crm.example.com',
    });
    expect(mdNew).toContain('【独立站新询盘 - 待分配】');
    expect(mdNew).toContain('https://crm.example.com/?highlight=42');

    const mdDup = buildDuplicateLeadMarkdown({
      customer: baseCustomer,
      inquiry,
      isDuplicate: true,
      matchReason: '同公司域名 @abc-industrial.com 关联',
      domain: 'crm.example.com',
    });
    expect(mdDup).toContain('【撞单预警：老客户再次询盘】');
    expect(mdDup).toContain('【客户二次询盘提醒 - 请 张三 跟进】');
    expect(mdDup).toContain('同公司域名 @abc-industrial.com 关联');
  });

  it('isolates Feishu and WeCom failures via Promise.allSettled', async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('feishu')) {
        throw new Error('Feishu network down');
      }
      return new Response(JSON.stringify({ errcode: 0, errmsg: 'ok' }), { status: 200 });
    }) as unknown as typeof fetch;

    const res = await sendDualNotifications(
      {
        ...DEFAULT_SETTINGS,
        feishu_webhook: 'https://open.feishu.cn/open-apis/bot/v2/hook/test',
        wecom_webhook: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test',
      },
      {
        customer: {
          id: 1,
          name: 'Test',
          email: 'a@b.com',
          email_domain: 'b.com',
          phone_raw: '12345678',
          phone_clean: '12345678',
          phone_last8: '12345678',
          company: null,
          company_norm: null,
          country: null,
          stage: 'NEW',
          grade: 'B',
          notes: null,
          next_follow_up_at: null,
          assigned_rep_id: null,
          assigned_rep_name: null,
          assigned_at: null,
          created_at: '2026-11-30 00:00:00',
          updated_at: '2026-11-30 00:00:00',
        },
        inquiry: {
          id: 1,
          customer_id: 1,
          source_channel: 'WP_FORM',
          source_url: null,
          landing_url: null,
          form_name: null,
          content: 'Hello',
          raw_payload: null,
          is_duplicate: 0,
          match_reason: null,
          is_spam: 0,
          utm_source: null,
          utm_medium: null,
          utm_campaign: null,
          content_hash: null,
          created_at: '2026-11-30 00:00:00',
        },
        isDuplicate: false,
        matchReason: null,
        domain: 'crm.example.com',
      },
      mockFetch
    );

    expect(res.feishu.ok).toBe(false);
    expect(res.wecom.ok).toBe(true);
  });

  it('respects feature_mention_rep toggle on assign notifications', async () => {
    const capturedBodies: string[] = [];
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBodies.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ code: 0, errcode: 0 }), { status: 200 });
    }) as unknown as typeof fetch;

    const sampleCustomer = {
      id: 9,
      name: 'Emma',
      email: 'emma@buyer.com',
      email_domain: 'buyer.com',
      phone_raw: '+1 555-0001',
      phone_clean: '15550001',
      phone_last8: '15550001',
      company: 'Buyer Inc',
      company_norm: 'buyer',
      country: 'US',
      stage: 'NEW',
      grade: 'A',
      notes: null,
      next_follow_up_at: null,
      assigned_rep_id: 1,
      assigned_rep_name: '张三',
      assigned_rep_wecom_userid: 'zhangsan_wx',
      assigned_rep_feishu_openid: 'ou_zhangsan',
      assigned_at: '2026-12-05 00:00:00',
      created_at: '2026-12-05 00:00:00',
      updated_at: '2026-12-05 00:00:00',
    };

    // With mention disabled -> no @ tag
    await sendAssignNotification(
      {
        ...DEFAULT_SETTINGS,
        feishu_webhook: 'https://open.feishu.cn/hook/1',
        wecom_webhook: 'https://qyapi.weixin.qq.com/hook/1',
        feature_mention_rep: '0',
      },
      { customer: sampleCustomer, latestInquiry: null, domain: 'crm.test' },
      mockFetch
    );
    expect(capturedBodies.join(' ')).not.toContain('ou_zhangsan');
    expect(capturedBodies.join(' ')).not.toContain('<@zhangsan_wx>');

    // With mention enabled -> includes @ tag
    capturedBodies.length = 0;
    await sendAssignNotification(
      {
        ...DEFAULT_SETTINGS,
        feishu_webhook: 'https://open.feishu.cn/hook/1',
        wecom_webhook: 'https://qyapi.weixin.qq.com/hook/1',
        feature_mention_rep: '1',
      },
      { customer: sampleCustomer, latestInquiry: null, domain: 'crm.test' },
      mockFetch
    );
    expect(capturedBodies.join(' ')).toContain('ou_zhangsan');
    expect(capturedBodies.join(' ')).toContain('<@zhangsan_wx>');
  });
});

describe('SoloTrade CRM - End-to-End API Flow', () => {
  let env: Env;
  let token: string;

  beforeEach(async () => {
    env = { DB: createInMemoryD1() };
    const loginRes = await app.fetch(
      new Request('https://crm.test/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: DEFAULT_SETTINGS.admin_password }),
      }),
      env
    );
    const loginJson = (await loginRes.json()) as { ok: boolean; token: string };
    expect(loginJson.ok).toBe(true);
    token = loginJson.token;
  });

  it('rejects unauthorized admin access and invalid webhook secret', async () => {
    const noAuth = await app.fetch(new Request('https://crm.test/api/admin/reps'), env);
    expect(noAuth.status).toBe(401);

    const badWebhook = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Secret': 'wrong' },
        body: JSON.stringify({ email: 'a@b.com' }),
      }),
      env
    );
    expect(badWebhook.status).toBe(401);
  });

  it('handles full collision lifecycle: new WP lead -> assign rep -> duplicate by last8 & corp domain -> spam filter -> realtime search', async () => {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // 1. Create a sales rep
    const repRes = await app.fetch(
      new Request('https://crm.test/api/admin/reps', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ name: '张三' }),
      }),
      env
    );
    const repData = (await repRes.json()) as { item: { id: number } };
    const repId = repData.item.id;

    // 2. Receive brand new WP lead
    const lead1Res = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify({
          name: 'Alice Buyer',
          email: 'Alice@SolarTech.de',
          phone: '+49 170-8888-9999',
          company: 'SolarTech GmbH',
          source_url: 'https://site.com/solar-panel',
          content: 'Looking for 1000 solar panels',
        }),
      }),
      env
    );
    const lead1 = (await lead1Res.json()) as {
      ok: boolean;
      customer_id: number;
      is_duplicate: boolean;
      is_spam: boolean;
    };
    expect(lead1.ok).toBe(true);
    expect(lead1.is_duplicate).toBe(false);
    expect(lead1.is_spam).toBe(false);

    // 3. Assign customer to 张三
    const assignRes = await app.fetch(
      new Request(`https://crm.test/api/admin/customers/${lead1.customer_id}/assign`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ rep_id: repId }),
      }),
      env
    );
    expect(assignRes.status).toBe(200);

    // 4. Colleague from same company domain submits another inquiry -> Weak collision!
    const lead2Res = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify({
          name: 'Peter Procurement',
          email: 'peter@solartech.de',
          content: 'Second inquiry from same company',
        }),
      }),
      env
    );
    const lead2 = (await lead2Res.json()) as {
      customer_id: number;
      is_duplicate: boolean;
      match_reason: string;
      assigned_rep_name: string;
    };
    expect(lead2.is_duplicate).toBe(true);
    expect(lead2.customer_id).toBe(lead1.customer_id);
    expect(lead2.match_reason).toContain('solartech.de');
    expect(lead2.assigned_rep_name).toBe('张三');

    // 5. Same phone with different country prefix (last 8 digits match) -> Weak collision!
    const lead3Res = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify({
          name: 'Alice WhatsApp',
          phone: '0170 8888 9999',
          content: 'Asking about shipping cost',
        }),
      }),
      env
    );
    const lead3 = (await lead3Res.json()) as {
      customer_id: number;
      is_duplicate: boolean;
      match_reason: string;
    };
    expect(lead3.is_duplicate).toBe(true);
    expect(lead3.customer_id).toBe(lead1.customer_id);
    expect(lead3.match_reason).toContain('88889999');

    // 6. Spam inquiry -> flagged as spam, hidden from normal leads, visible in spam tab
    const spamRes = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify({
          name: 'Spammer',
          email: 'promo@spamagency.io',
          content: 'Buy cheap backlinks and guest post today!',
        }),
      }),
      env
    );
    const spamData = (await spamRes.json()) as { is_spam: boolean };
    expect(spamData.is_spam).toBe(true);

    // 7. Realtime search by last 8 digits finds Alice and reports assigned rep 张三
    const searchRes = await app.fetch(
      new Request('https://crm.test/api/admin/search?q=88889999', {
        headers: authHeaders,
      }),
      env
    );
    const searchData = (await searchRes.json()) as {
      items: Array<{ customer: { id: number; assigned_rep_name: string }; inquiry_count: number }>;
    };
    expect(searchData.items.length).toBe(1);
    expect(searchData.items[0].customer.id).toBe(lead1.customer_id);
    expect(searchData.items[0].customer.assigned_rep_name).toBe('张三');
    expect(searchData.items[0].inquiry_count).toBe(3);

    // 8. Check counts: 0 unassigned, 1 normal customer, 1 spam customer
    const leadsRes = await app.fetch(
      new Request('https://crm.test/api/admin/leads?status=all', {
        headers: authHeaders,
      }),
      env
    );
    const leadsData = (await leadsRes.json()) as {
      counts: { unassigned: number; all: number; spam: number };
    };
    expect(leadsData.counts).toEqual({ unassigned: 0, all: 1, spam: 1 });
  });

  it('supports deleting single inquiry (auto-cleaning empty customer), deleting customer archive, and clearing spam', async () => {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // Create customer A with 2 inquiries
    const manual1 = await app.fetch(
      new Request('https://crm.test/api/admin/customers/manual', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Useless Lead',
          email: 'useless@test.com',
          content: 'Inquiry 1',
        }),
      }),
      env
    );
    const m1 = (await manual1.json()) as { customer: { id: number }; inquiry: { id: number } };

    const manual2 = await app.fetch(
      new Request('https://crm.test/api/admin/customers/manual', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          customer_id: m1.customer.id,
          content: 'Inquiry 2',
        }),
      }),
      env
    );
    const m2 = (await manual2.json()) as { inquiry: { id: number } };

    // Delete 1st inquiry -> customer should remain
    const delInq1 = await app.fetch(
      new Request(`https://crm.test/api/admin/inquiries/${m1.inquiry.id}`, {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    const delInq1Json = (await delInq1.json()) as { ok: boolean; deleted_customer: boolean };
    expect(delInq1Json).toMatchObject({ ok: true, deleted_customer: false });

    // Delete 2nd (last) inquiry -> customer should be auto-deleted & unassigned count drops to 0
    const delInq2 = await app.fetch(
      new Request(`https://crm.test/api/admin/inquiries/${m2.inquiry.id}`, {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    const delInq2Json = (await delInq2.json()) as { ok: boolean; deleted_customer: boolean };
    expect(delInq2Json).toMatchObject({ ok: true, deleted_customer: true });

    // Create customer B and delete whole customer directly
    const manualB = await app.fetch(
      new Request('https://crm.test/api/admin/customers/manual', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ name: 'Test B', phone: '+86 13800138000', content: 'Test' }),
      }),
      env
    );
    const mB = (await manualB.json()) as { customer: { id: number } };
    const delCust = await app.fetch(
      new Request(`https://crm.test/api/admin/customers/${mB.customer.id}`, {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    expect(delCust.status).toBe(200);

    // Create a spam inquiry then clear spam
    await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify({ email: 'spam@bad.com', content: 'cheap SEO service' }),
      }),
      env
    );
    const clearSpamRes = await app.fetch(
      new Request('https://crm.test/api/admin/spam', {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    expect(clearSpamRes.status).toBe(200);

    const finalLeads = await app.fetch(
      new Request('https://crm.test/api/admin/leads?status=unassigned', {
        headers: authHeaders,
      }),
      env
    );
    const finalJson = (await finalLeads.json()) as {
      counts: { unassigned: number; all: number; spam: number };
    };
    expect(finalJson.counts).toEqual({ unassigned: 0, all: 0, spam: 0 });
  });

  it('supports v2 features: 60s rapid guard, company weak match, customer edit, merge, stats, export CSV, and feature toggles', async () => {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // 1. Verify plaintext admin_password was transparently upgraded to pbkdf2 hash on login
    const pwdRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'admin_password'")
      .first<{ value: string }>();
    expect(pwdRow?.value.startsWith('pbkdf2$')).toBe(true);

    // 2. Send a Catalog lead with UTM params -> auto graded as 'C'
    const catalogPayload = {
      name: 'Marco Rossi',
      email: 'marco@gmail.com',
      company: 'Nova Robotics S.r.l.',
      form_name: 'Catalog 目录表单 (自动捕获)',
      utm_source: 'google',
      utm_campaign: 'eu-catalog',
      content: 'Request 2026 PDF catalog',
    };
    const r1 = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify(catalogPayload),
      }),
      env
    );
    const d1 = (await r1.json()) as { ok: boolean; customer_id: number; is_rapid_duplicate: boolean };
    expect(d1.ok).toBe(true);
    expect(d1.is_rapid_duplicate).toBe(false);

    // 3. Double-submit identical payload within 60s -> rapid guard intercepts cleanly!
    const rRapid = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify(catalogPayload),
      }),
      env
    );
    const dRapid = (await rRapid.json()) as { is_rapid_duplicate: boolean; customer_id: number };
    expect(dRapid.is_rapid_duplicate).toBe(true);
    expect(dRapid.customer_id).toBe(d1.customer_id);

    // 4. Colleague from same company using another Gmail -> hits company_norm weak match!
    const rComp = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify({
          name: 'Luca',
          email: 'luca.other@gmail.com',
          company: 'Nova Robotics Ltd.',
          content: 'Need price list for Model X',
        }),
      }),
      env
    );
    const dComp = (await rComp.json()) as { customer_id: number; is_duplicate: boolean; match_reason: string };
    expect(dComp.is_duplicate).toBe(true);
    expect(dComp.customer_id).toBe(d1.customer_id);
    expect(dComp.match_reason).toContain('Nova Robotics');

    // 5. Edit customer profile (stage/grade/phone/country/notes) & verify phone_last8 recalculated
    const editRes = await app.fetch(
      new Request(`https://crm.test/api/admin/customers/${d1.customer_id}`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          phone_raw: '+39 340-555-7788',
          country: 'Italy',
          stage: 'QUOTED',
          grade: 'A',
          notes: 'High-intent distributor',
        }),
      }),
      env
    );
    const editJson = (await editRes.json()) as {
      ok: boolean;
      customer: { stage: string; grade: string; phone_last8: string; country: string };
    };
    expect(editJson.customer).toMatchObject({
      stage: 'QUOTED',
      grade: 'A',
      phone_last8: '05557788',
      country: 'Italy',
    });

    // 6. Create a second separate customer and merge it into d1.customer_id
    const m2 = await app.fetch(
      new Request('https://crm.test/api/admin/customers/manual', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Marco WA',
          phone: '+39 340-999-0000',
          content: 'WhatsApp follow up',
        }),
      }),
      env
    );
    const m2Json = (await m2.json()) as { customer: { id: number } };
    const mergeRes = await app.fetch(
      new Request('https://crm.test/api/admin/customers/merge', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          source_customer_id: m2Json.customer.id,
          target_customer_id: d1.customer_id,
        }),
      }),
      env
    );
    expect(mergeRes.status).toBe(200);

    // 7. Stats & CSV export
    const statsRes = await app.fetch(
      new Request('https://crm.test/api/admin/stats', { headers: authHeaders }),
      env
    );
    const statsJson = (await statsRes.json()) as {
      stats: { today_leads: number; week_duplicates: number };
    };
    expect(statsJson.stats.today_leads).toBeGreaterThanOrEqual(3);
    expect(statsJson.stats.week_duplicates).toBeGreaterThanOrEqual(2);

    const exportRes = await app.fetch(
      new Request('https://crm.test/api/admin/export?status=all&stage=QUOTED&grade=A', {
        headers: authHeaders,
      }),
      env
    );
    const csvBytes = new Uint8Array(await exportRes.arrayBuffer());
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    expect(csvText).toContain('Marco Rossi');
    expect(csvText).toContain('已报价');

    // 8. Save feature toggles and verify persisted
    const toggleRes = await app.fetch(
      new Request('https://crm.test/api/admin/settings', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          feature_notify_on_assign: '1',
          feature_mention_rep: '1',
          feature_company_weak_match: '0',
        }),
      }),
      env
    );
    const toggleJson = (await toggleRes.json()) as {
      settings: {
        feature_notify_on_assign: string;
        feature_mention_rep: string;
        feature_company_weak_match: string;
      };
    };
    expect(toggleJson.settings).toMatchObject({
      feature_notify_on_assign: '1',
      feature_mention_rep: '1',
      feature_company_weak_match: '0',
    });
  });

  it('throttles repeated failed logins with 429', async () => {
    for (let i = 0; i < 4; i++) {
      const res = await app.fetch(
        new Request('https://crm.test/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
          body: JSON.stringify({ password: 'wrong-password' }),
        }),
        env
      );
      expect(res.status).toBe(401);
    }
    const lockedRes = await app.fetch(
      new Request('https://crm.test/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ password: 'wrong-password' }),
      }),
      env
    );
    expect(lockedRes.status).toBe(429);
  });

  it('auto-migrates a legacy v1 database missing utm_source/stage/grade columns on first request', async () => {
    const legacySqlite = new DatabaseSync(':memory:');
    legacySqlite.exec(`
      CREATE TABLE sales_reps (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, wecom_userid TEXT, feishu_openid TEXT, is_active INTEGER DEFAULT 1, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT, email_domain TEXT, phone_raw TEXT, phone_clean TEXT, phone_last8 TEXT, company TEXT, country TEXT, assigned_rep_id INTEGER, assigned_at DATETIME, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE inquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, source_channel TEXT NOT NULL, source_url TEXT, form_name TEXT, content TEXT, raw_payload TEXT, is_duplicate INTEGER DEFAULT 0, match_reason TEXT, is_spam INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO settings (key, value) VALUES ('admin_password', 'admin123456'), ('wp_api_secret', 'sec');
      INSERT INTO customers (name, email) VALUES ('Legacy Buyer', 'old@company.com');
      INSERT INTO inquiries (customer_id, source_channel, content) VALUES (1, 'WP_FORM', 'Old lead');
    `);

    const makeLegacyStmt = (sql: string, params: unknown[] = []) => {
      const stmt: Partial<D1PreparedStatement> = {
        bind(...values: unknown[]) {
          return makeLegacyStmt(sql, values) as D1PreparedStatement;
        },
        async first<T = Record<string, unknown>>() {
          const row = legacySqlite.prepare(sql).get(...(params as [])) as T | undefined;
          return row ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const results = legacySqlite.prepare(sql).all(...(params as [])) as T[];
          return {
            results,
            success: true,
            meta: { duration: 0, size_after: 0, rows_read: results.length, rows_written: 0, last_row_id: 0, changed_db: false, changes: 0 },
          };
        },
        async run() {
          const info = legacySqlite.prepare(sql).run(...(params as []));
          return {
            results: [],
            success: true,
            meta: { duration: 0, size_after: 0, rows_read: 0, rows_written: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0), changed_db: true, changes: Number(info.changes ?? 0) },
          };
        },
      };
      return stmt;
    };
    const legacyDb: D1Database = {
      prepare(sql: string) {
        return makeLegacyStmt(sql) as D1PreparedStatement;
      },
      async batch<T = unknown>(stmts: D1PreparedStatement[]) {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        return out as D1Result<T>[];
      },
    } as D1Database;

    const legacyEnv: Env = { DB: legacyDb };
    const loginRes = await app.fetch(
      new Request('https://crm.test/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'admin123456' }),
      }),
      legacyEnv
    );
    const { token: legacyToken } = (await loginRes.json()) as { token: string };

    const leadsRes = await app.fetch(
      new Request('https://crm.test/api/admin/leads?status=unassigned', {
        headers: { Authorization: `Bearer ${legacyToken}` },
      }),
      legacyEnv
    );
    expect(leadsRes.status).toBe(200);
    const leadsJson = (await leadsRes.json()) as { items: Array<{ name: string; stage: string; grade: string | null }> };
    expect(leadsJson.items.length).toBe(1);
    expect(leadsJson.items[0]).toMatchObject({ name: 'Legacy Buyer', stage: 'NEW', grade: null });
  });

  it('tracks Spanish Ads landing page, defaults grade to ungraded (null), auto-detects country from phone, exports analytics & backup JSON, and imports CSV', async () => {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // Create sales rep Vicky
    const repRes = await app.fetch(
      new Request('https://crm.test/api/admin/reps', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ name: 'Vicky' }),
      }),
      env
    );
    const rep = (await repRes.json()) as { item: { id: number } };

    // Incoming Spanish Ads lead landing on /casa-contenedor-expandible/?gclid=... and submitting on /catalog/
    const adsLeadRes = await app.fetch(
      new Request('https://crm.test/api/webhook/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Secret': DEFAULT_SETTINGS.wp_api_secret,
        },
        body: JSON.stringify({
          name: 'Carlos Garcia',
          email: 'carlos@hotmail.fr',
          phone: '+34612345678',
          landing_url: 'https://example-shop.com/casa-contenedor-expandible/?gclid=EAIaIQobChMI',
          source_url: 'https://example-shop.com/catalog/',
          form_name: 'Catalog 目录表单 (自动捕获)',
          content: 'Quiero precio de casa contenedor expandible',
        }),
      }),
      env
    );
    const adsLead = (await adsLeadRes.json()) as { ok: boolean; customer_id: number };
    expect(adsLead.ok).toBe(true);

    // Verify detail: grade is NULL (ungraded!), email_domain is NULL (hotmail.fr excluded!), country auto-detected as Spain, landing_url clean!
    const detailRes = await app.fetch(
      new Request(`https://crm.test/api/admin/customers/${adsLead.customer_id}`, {
        headers: authHeaders,
      }),
      env
    );
    const detail = (await detailRes.json()) as {
      customer: { grade: string | null; email_domain: string | null; country: string | null };
      inquiries: Array<{ utm_source: string | null; landing_url: string | null }>;
    };
    expect(detail.customer.grade).toBeNull();
    expect(detail.customer.email_domain).toBeNull();
    expect(detail.customer.country).toContain('西班牙');
    expect(detail.inquiries[0].utm_source).toBe('google_ads');
    expect(detail.inquiries[0].landing_url).toBe(
      'https://example-shop.com/casa-contenedor-expandible/'
    );

    // Assign to Vicky
    await app.fetch(
      new Request(`https://crm.test/api/admin/customers/${adsLead.customer_id}/assign`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ rep_id: rep.item.id }),
      }),
      env
    );

    // Check analytics endpoint
    const analyticsRes = await app.fetch(
      new Request('https://crm.test/api/admin/analytics?date_range=30d', { headers: authHeaders }),
      env
    );
    const analyticsJson = (await analyticsRes.json()) as {
      analytics: {
        summary: { ads_inquiries: number };
        by_rep: Array<{ rep_name: string; inquiry_count: number }>;
        by_landing_page: Array<{ path: string; utmSource: string | null }>;
      };
    };
    expect(analyticsJson.analytics.summary.ads_inquiries).toBe(1);
    expect(analyticsJson.analytics.by_rep[0]).toMatchObject({ rep_name: 'Vicky', inquiry_count: 1 });
    expect(analyticsJson.analytics.by_landing_page[0]).toMatchObject({
      path: '/casa-contenedor-expandible/',
      utmSource: 'google_ads',
    });

    // Check inquiries CSV export & full JSON backup
    const inqCsvRes = await app.fetch(
      new Request('https://crm.test/api/admin/export?mode=inquiries&date_range=30d', {
        headers: authHeaders,
      }),
      env
    );
    const inqCsv = new TextDecoder('utf-8').decode(await inqCsvRes.arrayBuffer());
    expect(inqCsv).toContain('casa-contenedor-expandible');
    expect(inqCsv).toContain('Vicky');
    expect(inqCsv).toContain('未分级');

    const backupRes = await app.fetch(
      new Request('https://crm.test/api/admin/backup', { headers: authHeaders }),
      env
    );
    const backupJson = (await backupRes.json()) as {
      counts: { customers: number; inquiries: number };
      data: { settings: Record<string, unknown> };
    };
    expect(backupJson.counts.customers).toBe(1);
    expect(backupJson.counts.inquiries).toBe(1);
    expect(backupJson.data.settings.admin_password).toBeUndefined();

    // Check CSV bulk import matching rep name
    const importRes = await app.fetch(
      new Request('https://crm.test/api/admin/customers/import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          rows: [
            {
              name: 'Jean France',
              email: 'jean@french-corp.fr',
              phone: '+33698765432',
              rep_name: 'Vicky',
            },
            {
              name: 'Duplicate Carlos',
              email: 'carlos@hotmail.fr',
              rep_name: 'Vicky',
            },
          ],
        }),
      }),
      env
    );
    const importJson = (await importRes.json()) as {
      ok: boolean;
      created: number;
      merged: number;
      skipped: number;
    };
    expect(importJson).toMatchObject({ ok: true, created: 1, merged: 1, skipped: 0 });
  });

  it('supports rep email, custom corporate SMTP forwarding (Tencent/Aliyun/Lark/Any) with CC deduplication, and password redaction', async () => {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // 1. Unit test parseEmailList & custom corporate SMTP (e.g. Tencent Exmail)
    expect(parseEmailList('Boss@co.com; manager@co.com, boss@co.com, invalid')).toEqual([
      'boss@co.com',
      'manager@co.com',
    ]);

    const sentPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      sentPayloads.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ ok: true, mode: 'custom_smtp' }), { status: 200 });
    }) as unknown as typeof fetch;

    const smtpRes = await dispatchEmail(
      {
        ...DEFAULT_SETTINGS,
        email_provider: 'smtp',
        email_from: 'sales@company.com',
        email_from_name: 'Company Sales',
        email_cc: 'boss@company.com, vicky@company.com',
        email_wp_site_url: 'https://example-shop.com',
        email_smtp_host: 'smtp.exmail.qq.com',
        email_smtp_port: '465',
        email_smtp_secure: 'ssl',
        email_smtp_user: 'sales@company.com',
        email_smtp_pass: 'secret-auth-code',
      },
      {
        to: ['vicky@company.com'],
        subject: 'Tencent Exmail Forward',
        html: '<p>Hello</p>',
        text: 'Hello',
      },
      mockFetch
    );
    expect(smtpRes.ok).toBe(true);
    // vicky@company.com is in `to`, so it must be deduplicated out of `cc`
    expect(smtpRes.cc).toEqual(['boss@company.com']);
    expect(sentPayloads[0].url).toBe('https://example-shop.com/wp-json/solotrade/v1/send-mail');
    expect(sentPayloads[0].body.smtp).toEqual({
      host: 'smtp.exmail.qq.com',
      port: 465,
      secure: 'ssl',
      user: 'sales@company.com',
      pass: 'secret-auth-code',
    });

    // 2. E2E API: create rep with email, save SMTP settings, verify email_smtp_pass is redacted from GET settings & backup
    const repRes = await app.fetch(
      new Request('https://crm.test/api/admin/reps', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ name: 'Iris', email: 'iris@company.com' }),
      }),
      env
    );
    const repData = (await repRes.json()) as { item: { id: number; email: string } };
    expect(repData.item.email).toBe('iris@company.com');

    await app.fetch(
      new Request('https://crm.test/api/admin/settings', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          email_provider: 'mailto',
          email_from: 'me@company.com',
          email_cc: 'boss@company.com, ops@company.com',
          email_smtp_host: 'smtp.qiye.aliyun.com',
          email_smtp_port: '465',
          email_smtp_secure: 'ssl',
          email_smtp_user: 'me@company.com',
          email_smtp_pass: 'super-secret-smtp-pass',
        }),
      }),
      env
    );

    const getSettingsRes = await app.fetch(
      new Request('https://crm.test/api/admin/settings', { headers: authHeaders }),
      env
    );
    const getSettingsJson = (await getSettingsRes.json()) as {
      settings: Record<string, unknown>;
    };
    expect(getSettingsJson.settings.email_smtp_pass).toBeUndefined();
    expect(getSettingsJson.settings.email_smtp_pass_configured).toBe(true);
    expect(getSettingsJson.settings.email_smtp_host).toBe('smtp.qiye.aliyun.com');

    const leadRes = await app.fetch(
      new Request('https://crm.test/api/admin/customers/manual', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Buyer One',
          email: 'buyer@client.de',
          content: 'Need quote for 10 units',
          assigned_rep_id: repData.item.id,
        }),
      }),
      env
    );
    const leadData = (await leadRes.json()) as { customer: { id: number } };

    const fwdRes = await app.fetch(
      new Request(`https://crm.test/api/admin/customers/${leadData.customer.id}/forward-email`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ extra_note: 'Priority German buyer' }),
      }),
      env
    );
    const fwdJson = (await fwdRes.json()) as {
      ok: boolean;
      result: { provider: string; to: string[]; cc: string[]; mailto_url?: string };
    };
    expect(fwdJson.ok).toBe(true);
    expect(fwdJson.result.to).toEqual(['iris@company.com']);
    expect(fwdJson.result.cc).toEqual(['boss@company.com', 'ops@company.com']);
    expect(fwdJson.result.mailto_url).toContain('cc=boss%40company.com%2Cops%40company.com');

    // 3. Verify forwarded email template is clean basic form submission without CRM/UTM/Ads info
    const cleanEmail = buildForwardEmailContent({
      customer: {
        id: 77,
        name: 'Joseph Buyer',
        email: 'joseph@buyer-group.com.au',
        email_domain: 'buyer-group.com.au',
        phone_raw: '+61401147752',
        phone_clean: '61401147752',
        phone_last8: '01147752',
        company: null,
        company_norm: null,
        country: 'Australia',
        stage: 'NEW',
        grade: 'A',
        notes: 'Internal admin note should NOT leak',
        next_follow_up_at: null,
        assigned_rep_id: 1,
        assigned_at: '2026-12-14 01:00:00',
        assigned_rep_name: 'Rue',
        assigned_rep_email: 'rue@company.com',
        created_at: '2026-12-14 01:00:00',
        updated_at: '2026-12-14 01:00:00',
      },
      latestInquiry: {
        id: 88,
        customer_id: 77,
        source_channel: 'WP_FORM',
        source_url: 'https://example-shop.com/expandable-house/?gclid=TeSt123&utm_source=google_ads',
        landing_url: 'https://example-shop.com/expandable-house/',
        form_name: 'Australia Quote Form',
        content: 'Delivery City / Port in Australia: Perth\nProject Purpose: Backyard Granny Flats',
        raw_payload: JSON.stringify({
          form_fields: [
            { label: 'Name', value: 'Joseph Buyer' },
            { label: 'Email', value: 'joseph@buyer-group.com.au' },
            { label: 'Phone/WhatsApp Number', value: '+61401147752' },
            { label: 'Delivery City / Port in Australia', value: 'Perth' },
            { label: 'Project Purpose', value: 'Backyard Granny Flats' },
            { label: 'Interested Model: 20ft / 40ft / Not Sure', value: '40ft' },
            { label: 'Project Details (Optional)', value: 'Looking for 2 units' },
          ],
        }),
        is_duplicate: 1,
        match_reason: '邮箱完全匹配',
        is_spam: 0,
        utm_source: 'google_ads',
        utm_medium: 'cpc',
        utm_campaign: 'au-campaign',
        content_hash: 'abc',
        created_at: '2026-12-14 01:00:00',
      },
      domain: 'crm.internal.test',
      mode: 'duplicate',
    });

    expect(cleanEmail.subject).toBe('转发: [Joseph Buyer] New Form Submission');
    expect(cleanEmail.html).toContain('Delivery City / Port in Australia');
    expect(cleanEmail.html).toContain('Backyard Granny Flats');
    expect(cleanEmail.html).toContain('href="https://wa.me/61401147752"');
    expect(cleanEmail.text).toContain('https://wa.me/61401147752');
    // Must NEVER leak CRM branding, CRM URL, submitted page URL, Ads/UTM tags, duplicate labels, or internal notes
    for (const forbidden of [
      'SoloTrade',
      'crm.internal.test',
      'highlight=',
      'This form submitted at',
      'expandable-house',
      'google_ads',
      'gclid',
      '撞单',
      'au-campaign',
      'Internal admin note',
    ]) {
      expect(cleanEmail.html).not.toContain(forbidden);
      expect(cleanEmail.text).not.toContain(forbidden);
    }
  });
});
