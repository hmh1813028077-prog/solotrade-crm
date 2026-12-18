import type { CustomerWithRep, Inquiry, SettingsMap } from '../types';

export interface EmailSendResult {
  ok: boolean;
  provider: string;
  to: string[];
  cc: string[];
  mailto_url?: string;
  error?: string;
}

const EMAIL_TIMEOUT_MS = 6500;
const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseEmailList(raw?: string | null): string[] {
  if (!raw) return [];
  const items = raw
    .split(/[\n,;，；]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => BASIC_EMAIL_RE.test(s));
  return Array.from(new Set(items));
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildMailtoUrl(params: {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
}): string {
  const query = new URLSearchParams();
  if (params.cc.length > 0) query.set('cc', params.cc.join(','));
  query.set('subject', params.subject);
  query.set('body', params.body);
  return `mailto:${params.to.join(',')}?${query.toString().replace(/\+/g, '%20')}`;
}

function buildWhatsAppUrl(rawPhone?: string | null): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '').replace(/^00/, '');
  return digits.length >= 7 ? `https://wa.me/${digits}` : null;
}

interface ForwardFieldRow {
  label: string;
  value: string;
  isEmail?: boolean;
  whatsappUrl?: string | null;
}

const PHONE_FIELD_LABEL_RE = /phone|whatsapp|tel|mobile|movil|celular|电话|手机/i;

const IGNORED_FIELD_LABEL_RE =
  /^(utm_source|utm_medium|utm_campaign|gclid|gbraid|wbraid|fbclid|msclkid|ttclid|landing_url|source_url|source_channel|form_name|wp_entry_id|capture_mode|_wp_http_referer|nonce|action|security)$/i;

function extractStructuredFormFields(rawPayload?: string | null): ForwardFieldRow[] {
  if (!rawPayload) return [];
  try {
    const parsed = JSON.parse(rawPayload) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return [];
    const list = parsed.form_fields;
    if (!Array.isArray(list) || list.length === 0) return [];

    const rows: ForwardFieldRow[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const label = typeof rec.label === 'string' ? rec.label.trim() : '';
      const value = typeof rec.value === 'string' ? rec.value.trim() : '';
      if (!label || !value || IGNORED_FIELD_LABEL_RE.test(label)) continue;
      rows.push({
        label,
        value,
        isEmail: BASIC_EMAIL_RE.test(value),
        whatsappUrl: PHONE_FIELD_LABEL_RE.test(label) ? buildWhatsAppUrl(value) : null,
      });
    }
    return rows;
  } catch {
    return [];
  }
}

function parseContentToFields(content?: string | null): ForwardFieldRow[] {
  const text = content?.trim();
  if (!text) return [];

  const rows: ForwardFieldRow[] = [];
  const freeLines: string[] = [];

  const flushFreeLines = () => {
    if (freeLines.length > 0) {
      rows.push({
        label: 'Message',
        value: freeLines.join('\n'),
      });
      freeLines.length = 0;
    }
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      if (freeLines.length > 0) freeLines.push('');
      continue;
    }
    // 跳过内部捕获前缀（如“触发邮件主题: ...”），只保留真实客户填写字段
    if (/^触发邮件主题[:：]\s*/i.test(line)) {
      continue;
    }
    const kv = line.match(/^([^:：\n]{1,80})[:：]\s*(.+)$/);
    if (kv && !/^https?$/i.test(kv[1].trim())) {
      const label = kv[1].trim();
      const val = kv[2].trim();
      if (!IGNORED_FIELD_LABEL_RE.test(label) && val) {
        flushFreeLines();
        rows.push({
          label,
          value: val,
          isEmail: BASIC_EMAIL_RE.test(val),
          whatsappUrl: PHONE_FIELD_LABEL_RE.test(label) ? buildWhatsAppUrl(val) : null,
        });
        continue;
      }
    }
    freeLines.push(line);
  }
  flushFreeLines();
  return rows;
}

function buildSubmissionFields(
  customer: CustomerWithRep,
  latestInquiry: Inquiry | null
): ForwardFieldRow[] {
  // 1. 优先使用 WP 插件上报的真实表单字段列表（完整保留 Fluent Forms 原始标签与顺序）
  const structured = extractStructuredFormFields(latestInquiry?.raw_payload);
  if (structured.length > 0) {
    const hasEmail = structured.some((r) => r.isEmail || /email|mail|correo/i.test(r.label));
    const hasPhone = structured.some((r) => /phone|whatsapp|tel|mobile|movil/i.test(r.label));
    const hasName = structured.some((r) => /name|nombre/i.test(r.label));

    const prefix: ForwardFieldRow[] = [];
    if (!hasName && customer.name?.trim()) {
      prefix.push({ label: 'Name', value: customer.name.trim() });
    }
    if (!hasEmail && customer.email?.trim()) {
      prefix.push({ label: 'Email', value: customer.email.trim(), isEmail: true });
    }
    if (!hasPhone && customer.phone_raw?.trim()) {
      prefix.push({
        label: 'Phone/WhatsApp Number',
        value: customer.phone_raw.trim(),
        whatsappUrl: buildWhatsAppUrl(customer.phone_raw.trim()),
      });
    }
    return [...prefix, ...structured];
  }

  // 2. 兜底组装（兼容历史入库记录、Catalog 表单或手动录入的询盘）
  const rows: ForwardFieldRow[] = [];
  if (customer.name?.trim()) {
    rows.push({ label: 'Name', value: customer.name.trim() });
  }
  if (customer.email?.trim()) {
    rows.push({ label: 'Email', value: customer.email.trim(), isEmail: true });
  }
  if (customer.phone_raw?.trim()) {
    rows.push({
      label: 'Phone/WhatsApp Number',
      value: customer.phone_raw.trim(),
      whatsappUrl: buildWhatsAppUrl(customer.phone_raw.trim()),
    });
  }
  if (customer.company?.trim()) {
    rows.push({ label: 'Company', value: customer.company.trim() });
  }

  const contentRows = parseContentToFields(latestInquiry?.content);
  const existingVals = new Set(rows.map((r) => r.value.toLowerCase()));
  for (const r of contentRows) {
    if (existingVals.has(r.value.toLowerCase())) continue;
    rows.push(r);
  }

  if (
    customer.country?.trim() &&
    !rows.some((r) => /country|pais|pays|国家/i.test(r.label))
  ) {
    rows.push({ label: 'Country', value: customer.country.trim() });
  }

  return rows;
}

export function buildForwardEmailContent(params: {
  customer: CustomerWithRep;
  latestInquiry: Inquiry | null;
  repName?: string | null;
  domain: string;
  mode: 'assign' | 'duplicate' | 'manual';
  extraNote?: string | null;
}): { subject: string; html: string; text: string } {
  const { customer, latestInquiry, extraNote } = params;
  const custName =
    customer.name?.trim() || customer.email?.trim() || customer.phone_raw?.trim() || '';

  // 极简标准转发标题：与邮箱手动转发保持一致，不附带任何 CRM / 广告 / 撞单等内部标记
  const subject = custName
    ? `转发: [${custName}] New Form Submission`
    : '转发: New Form Submission';

  const fields = buildSubmissionFields(customer, latestInquiry);
  const note = extraNote?.trim() || '';

  const textParts: string[] = [];
  if (note) {
    textParts.push(note, '');
  }
  for (const field of fields) {
    const textVal = field.whatsappUrl ? `${field.value} (${field.whatsappUrl})` : field.value;
    textParts.push(`${field.label}`, textVal, '');
  }

  const fieldBlocksHtml = fields
    .map((field) => {
      let valueHtml: string;
      if (field.isEmail) {
        valueHtml = `<a href="mailto:${escapeHtml(field.value)}" style="color:#2563eb;text-decoration:none;">${escapeHtml(
          field.value
        )}</a>`;
      } else if (field.whatsappUrl) {
        valueHtml = `${escapeHtml(field.value)} &nbsp;<a href="${escapeHtml(
          field.whatsappUrl
        )}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:2px 8px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:4px;color:#15803d;font-size:12px;font-weight:600;text-decoration:none;vertical-align:middle;">WhatsApp 聊天</a>`;
      } else {
        valueHtml = escapeHtml(field.value).replace(/\n/g, '<br/>');
      }

      return `
        <div style="margin-bottom:12px;">
          <div style="background:#f5f5f5;padding:8px 12px;font-size:13px;font-weight:700;color:#374151;line-height:1.4;">${escapeHtml(
            field.label
          )}</div>
          <div style="padding:10px 12px 6px;font-size:14px;color:#333333;line-height:1.6;word-break:break-word;">${valueHtml}</div>
        </div>`;
    })
    .join('');

  const noteHtml = note
    ? `<div style="max-width:680px;margin:0 0 14px;font-size:14px;color:#333333;line-height:1.6;white-space:pre-wrap;">${escapeHtml(
        note
      )}</div>`
    : '';

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:16px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',Arial,sans-serif;color:#333333;">
  ${noteHtml}
  <div style="max-width:680px;background:#ffffff;border:1px solid #e5e7eb;">
    <div style="height:36px;background:#f3f4f6;border-bottom:1px solid #e5e7eb;"></div>
    <div style="padding:20px 24px 12px;">
      ${fieldBlocksHtml || '<div style="font-size:14px;color:#6b7280;">(No form fields)</div>'}
    </div>
  </div>
</body>
</html>`.trim();

  return {
    subject,
    html,
    text: textParts.join('\n').trim(),
  };
}

async function fetchEmailApi(
  url: string,
  init: RequestInit,
  fetchImpl?: typeof fetch
): Promise<Response> {
  const fetcher = fetchImpl ?? fetch;
  if (fetchImpl) return fetcher(url, init);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS);
  try {
    return await fetcher(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchEmail(
  settings: SettingsMap,
  params: {
    to: string[];
    cc?: string[];
    replyTo?: string | null;
    subject: string;
    html: string;
    text: string;
  },
  fetchImpl?: typeof fetch
): Promise<EmailSendResult> {
  const provider = (settings.email_provider || 'mailto').trim().toLowerCase();
  const to = Array.from(new Set(params.to.map((e) => e.trim().toLowerCase()).filter((e) => BASIC_EMAIL_RE.test(e))));
  const toSet = new Set(to);
  const rawCc = params.cc !== undefined ? params.cc : parseEmailList(settings.email_cc);
  const cc = Array.from(
    new Set(
      rawCc
        .map((e) => e.trim().toLowerCase())
        .filter((e) => BASIC_EMAIL_RE.test(e) && !toSet.has(e))
    )
  );

  if (to.length === 0) {
    return { ok: false, provider, to: [], cc, error: '收件业务员尚未配置有效邮箱' };
  }

  const mailtoUrl = buildMailtoUrl({ to, cc, subject: params.subject, body: params.text });

  if (provider === 'mailto' || !provider) {
    return {
      ok: true,
      provider: 'mailto',
      to,
      cc,
      mailto_url: mailtoUrl,
    };
  }

  const fromEmail = (settings.email_from || settings.email_smtp_user).trim();
  const fromName = (settings.email_from_name || '').trim();
  const replyTo =
    params.replyTo && BASIC_EMAIL_RE.test(params.replyTo.trim())
      ? params.replyTo.trim()
      : fromEmail && BASIC_EMAIL_RE.test(fromEmail)
        ? fromEmail
        : undefined;

  if (provider === 'smtp' || provider === 'wp_relay') {
    const siteUrl = settings.email_wp_site_url.trim().replace(/\/+$/, '');
    if (!siteUrl) {
      return {
        ok: false,
        provider: 'smtp',
        to,
        cc,
        mailto_url: mailtoUrl,
        error: '请先填写 WordPress 独立站网址（作为安全 SMTP 发信中继）',
      };
    }

    const smtpHost = settings.email_smtp_host.trim();
    const smtpPort = Number(settings.email_smtp_port) || 465;
    const smtpSecure = ['ssl', 'tls', 'none'].includes(settings.email_smtp_secure.trim().toLowerCase())
      ? settings.email_smtp_secure.trim().toLowerCase()
      : 'ssl';
    const smtpUser = (settings.email_smtp_user || fromEmail).trim();
    const smtpPass = settings.email_smtp_pass;

    if (smtpHost && (!smtpUser || !smtpPass)) {
      return {
        ok: false,
        provider: 'smtp',
        to,
        cc,
        mailto_url: mailtoUrl,
        error: '已填写自定义 SMTP 服务器，请同时填写发件邮箱账号和 SMTP 授权码/密码',
      };
    }

    const endpoint = `${siteUrl}/wp-json/solotrade/v1/send-mail`;
    try {
      const res = await fetchEmailApi(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-API-Secret': settings.wp_api_secret,
          },
          body: JSON.stringify({
            from: fromEmail,
            from_name: fromName,
            to,
            cc,
            reply_to: replyTo || '',
            subject: params.subject,
            html: params.html,
            text: params.text,
            smtp: smtpHost
              ? {
                  host: smtpHost,
                  port: smtpPort,
                  secure: smtpSecure,
                  user: smtpUser,
                  pass: smtpPass,
                }
              : null,
          }),
        },
        fetchImpl
      );
      const text = await res.text();
      let parsed: { ok?: boolean; error?: string; message?: string } | null = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        // non-JSON
      }
      if (!res.ok || parsed?.ok === false) {
        return {
          ok: false,
          provider: 'smtp',
          to,
          cc,
          mailto_url: mailtoUrl,
          error:
            parsed?.error ||
            parsed?.message ||
            `SMTP 发信中继返回 HTTP ${res.status}（请确认 WordPress 插件已更新至 v1.4.2）`,
        };
      }
      return { ok: true, provider: 'smtp', to, cc };
    } catch (err) {
      return {
        ok: false,
        provider: 'smtp',
        to,
        cc,
        mailto_url: mailtoUrl,
        error: err instanceof Error ? err.message : '企业邮箱 SMTP 发信请求超时或失败',
      };
    }
  }

  return { ok: false, provider, to, cc, mailto_url: mailtoUrl, error: `不支持的发件方式: ${provider}` };
}
