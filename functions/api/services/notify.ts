import type { CustomerWithRep, Inquiry, SettingsMap } from '../types';
import { isFeatureEnabled } from './settings';

export interface NotificationChannelResult {
  configured: boolean;
  ok: boolean;
  status?: number;
  error?: string;
}

export interface DualNotificationResult {
  feishu: NotificationChannelResult;
  wecom: NotificationChannelResult;
}

export interface LeadNotificationContext {
  customer: CustomerWithRep;
  inquiry: Inquiry;
  isDuplicate: boolean;
  matchReason: string | null;
  domain: string;
}

const PUSH_TIMEOUT_MS = 4500;

function safeVal(value: string | null | undefined, fallback = '未填写'): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl?: typeof fetch
): Promise<Response> {
  const fetcher = fetchImpl ?? fetch;
  if (fetchImpl) {
    return fetcher(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_TIMEOUT_MS);
  try {
    return await fetcher(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function buildForwardText(params: {
  assignedRepName?: string | null;
  customerName?: string | null;
  company?: string | null;
  country?: string | null;
  email?: string | null;
  phoneRaw?: string | null;
  formName?: string | null;
  sourceUrl?: string | null;
  landingUrl?: string | null;
  utmSource?: string | null;
  utmCampaign?: string | null;
  content?: string | null;
  isFirstAssign?: boolean;
}): string {
  const repName = safeVal(params.assignedRepName, '待分配业务员');
  const header = params.isFirstAssign
    ? `【新客户分配提醒 - 请 ${repName} 及时跟进】`
    : `【客户二次询盘提醒 - 请 ${repName} 跟进】`;

  const lines = [header, `客户姓名：${safeVal(params.customerName)}`];
  if (params.company?.trim() || params.country?.trim()) {
    lines.push(
      `公司/国家：${[params.company?.trim(), params.country?.trim()].filter(Boolean).join(' / ')}`
    );
  }
  lines.push(`邮箱/WA：${safeVal(params.email, '无')} / ${safeVal(params.phoneRaw, '无')}`);
  if (params.formName?.trim()) {
    lines.push(`来源表单：${params.formName.trim()}`);
  }
  if (params.utmSource?.trim()) {
    lines.push(
      `广告来源：${[params.utmSource.trim(), params.utmCampaign?.trim()].filter(Boolean).join(' / ')}`
    );
  }
  if (params.landingUrl?.trim() && params.landingUrl.trim() !== params.sourceUrl?.trim()) {
    lines.push(`广告落地页：${params.landingUrl.trim()}`);
  }
  lines.push(`来源页面：${safeVal(params.sourceUrl, '未记录')}`);
  lines.push(`本次询盘：${safeVal(params.content, '无内容')}`);
  return lines.join('\n');
}

export function buildNewLeadMarkdown(ctx: LeadNotificationContext): string {
  const { customer, inquiry, domain } = ctx;
  const cleanDomain = domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const content = truncate(safeVal(inquiry.content, '无内容'), 600);

  const lines = [
    '🟢 **【独立站新询盘 - 待分配】**',
    `- **客户姓名**：${safeVal(customer.name)}`,
  ];
  if (customer.country?.trim()) {
    lines.push(`- **国家地区**：${customer.country.trim()}`);
  }
  if (customer.company?.trim()) {
    lines.push(`- **公司名称**：${customer.company.trim()}`);
  }
  lines.push(
    `- **联系邮箱**：${safeVal(customer.email)}`,
    `- **电话/WA**：${safeVal(customer.phone_raw)}`
  );
  if (inquiry.form_name?.trim()) {
    lines.push(`- **来源表单**：${inquiry.form_name.trim()}`);
  }
  if (inquiry.utm_source?.trim()) {
    lines.push(
      `- **广告来源**：${[inquiry.utm_source, inquiry.utm_campaign].filter(Boolean).join(' / ')}`
    );
  }
  if (inquiry.landing_url?.trim() && inquiry.landing_url.trim() !== inquiry.source_url?.trim()) {
    lines.push(`- **广告落地页**：${inquiry.landing_url.trim()}`);
  }
  lines.push(
    `- **来源页面**：${safeVal(inquiry.source_url, '未记录')}`,
    `- **询盘内容**：${content}`,
    `👉 [点击前往 CRM 分配业务员](https://${cleanDomain}/?highlight=${customer.id})`
  );
  return lines.join('\n');
}

export function buildDuplicateLeadMarkdown(ctx: LeadNotificationContext): string {
  const { customer, inquiry, matchReason } = ctx;
  const repName = safeVal(customer.assigned_rep_name, '待分配');
  const forwardBlock = buildForwardText({
    assignedRepName: repName,
    customerName: customer.name,
    company: customer.company,
    country: customer.country,
    email: customer.email,
    phoneRaw: customer.phone_raw,
    formName: inquiry.form_name,
    sourceUrl: inquiry.source_url,
    landingUrl: inquiry.landing_url,
    utmSource: inquiry.utm_source,
    utmCampaign: inquiry.utm_campaign,
    content: truncate(safeVal(inquiry.content, '无内容'), 500),
  });

  return [
    '⚠️ **【撞单预警：老客户再次询盘】**',
    `- **归属业务员**：**${repName}** (建档于 ${customer.created_at})`,
    `- **命中原因**：${safeVal(matchReason, '已有客户档案')}`,
    '',
    `📋 **以下内容可直接复制发送给 ${repName}：**`,
    '----------------------------------------',
    forwardBlock,
    '----------------------------------------',
  ].join('\n');
}

export function buildAssignLeadMarkdown(params: {
  customer: CustomerWithRep;
  latestInquiry: Inquiry | null;
  domain: string;
}): string {
  const { customer, latestInquiry, domain } = params;
  const repName = safeVal(customer.assigned_rep_name, '业务员');
  const cleanDomain = domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const forwardBlock = buildForwardText({
    assignedRepName: repName,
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
    content: truncate(safeVal(latestInquiry?.content, '无内容'), 450),
    isFirstAssign: true,
  });

  return [
    `📌 **【新询盘已分配给：${repName}】**`,
    '----------------------------------------',
    forwardBlock,
    '----------------------------------------',
    `👉 [在 CRM 中查看档案](https://${cleanDomain}/?highlight=${customer.id})`,
  ].join('\n');
}

export async function sendFeishu(
  webhookUrl: string,
  title: string,
  markdownContent: string,
  options?: {
    template?: 'green' | 'orange' | 'blue';
    feishuOpenId?: string | null;
    fetchImpl?: typeof fetch;
  }
): Promise<NotificationChannelResult> {
  const url = webhookUrl.trim();
  if (!url) {
    return { configured: false, ok: false, error: '未配置飞书 Webhook' };
  }

  const mention = options?.feishuOpenId?.trim()
    ? `\n<at id="${options.feishuOpenId.trim()}"></at>`
    : '';
  const body = {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        title: {
          tag: 'plain_text',
          content: title,
        },
        template: options?.template ?? 'green',
      },
      elements: [
        {
          tag: 'markdown',
          content: `${markdownContent}${mention}`,
        },
      ],
    },
  };

  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      options?.fetchImpl
    );

    const text = await res.text();
    let parsed: { code?: number; StatusCode?: number; msg?: string } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // non-JSON
    }

    const bizOk =
      res.ok &&
      (parsed === null ||
        parsed.code === undefined ||
        parsed.code === 0 ||
        parsed.StatusCode === 0);

    return {
      configured: true,
      ok: bizOk,
      status: res.status,
      error: bizOk ? undefined : parsed?.msg || text.slice(0, 200) || `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      error: err instanceof Error ? err.message : '飞书请求超时或异常',
    };
  }
}

export async function sendWecom(
  webhookUrl: string,
  markdownContent: string,
  options?: { wecomUserId?: string | null; fetchImpl?: typeof fetch }
): Promise<NotificationChannelResult> {
  const url = webhookUrl.trim();
  if (!url) {
    return { configured: false, ok: false, error: '未配置企业微信 Webhook' };
  }

  const mention = options?.wecomUserId?.trim() ? `\n<@${options.wecomUserId.trim()}>` : '';
  const content = truncate(`${markdownContent}${mention}`, 1800);

  const body = {
    msgtype: 'markdown',
    markdown: {
      content,
    },
  };

  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      options?.fetchImpl
    );

    const text = await res.text();
    let parsed: { errcode?: number; errmsg?: string } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // non-JSON
    }

    const bizOk = res.ok && (parsed === null || parsed.errcode === undefined || parsed.errcode === 0);

    return {
      configured: true,
      ok: bizOk,
      status: res.status,
      error: bizOk ? undefined : parsed?.errmsg || text.slice(0, 200) || `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      error: err instanceof Error ? err.message : '企业微信请求超时或异常',
    };
  }
}

export async function sendDualNotifications(
  settings: SettingsMap,
  ctx: LeadNotificationContext,
  fetchImpl?: typeof fetch
): Promise<DualNotificationResult> {
  const title = ctx.isDuplicate ? '撞单预警：老客户再次询盘' : '独立站新询盘 - 待分配';
  const markdown = ctx.isDuplicate ? buildDuplicateLeadMarkdown(ctx) : buildNewLeadMarkdown(ctx);
  const mentionEnabled = isFeatureEnabled(settings, 'feature_mention_rep');

  const [feishuSettled, wecomSettled] = await Promise.allSettled([
    sendFeishu(settings.feishu_webhook, title, markdown, {
      template: ctx.isDuplicate ? 'orange' : 'green',
      feishuOpenId:
        ctx.isDuplicate && mentionEnabled ? ctx.customer.assigned_rep_feishu_openid : null,
      fetchImpl,
    }),
    sendWecom(settings.wecom_webhook, markdown, {
      wecomUserId: ctx.isDuplicate && mentionEnabled ? ctx.customer.assigned_rep_wecom_userid : null,
      fetchImpl,
    }),
  ]);

  return {
    feishu:
      feishuSettled.status === 'fulfilled'
        ? feishuSettled.value
        : {
            configured: Boolean(settings.feishu_webhook.trim()),
            ok: false,
            error: String(feishuSettled.reason),
          },
    wecom:
      wecomSettled.status === 'fulfilled'
        ? wecomSettled.value
        : {
            configured: Boolean(settings.wecom_webhook.trim()),
            ok: false,
            error: String(wecomSettled.reason),
          },
  };
}

export async function sendAssignNotification(
  settings: SettingsMap,
  params: {
    customer: CustomerWithRep;
    latestInquiry: Inquiry | null;
    domain: string;
  },
  fetchImpl?: typeof fetch
): Promise<DualNotificationResult> {
  const repName = safeVal(params.customer.assigned_rep_name, '业务员');
  const title = `新询盘已分配给 ${repName}`;
  const markdown = buildAssignLeadMarkdown(params);
  const mentionEnabled = isFeatureEnabled(settings, 'feature_mention_rep');

  const [feishuSettled, wecomSettled] = await Promise.allSettled([
    sendFeishu(settings.feishu_webhook, title, markdown, {
      template: 'blue',
      feishuOpenId: mentionEnabled ? params.customer.assigned_rep_feishu_openid : null,
      fetchImpl,
    }),
    sendWecom(settings.wecom_webhook, markdown, {
      wecomUserId: mentionEnabled ? params.customer.assigned_rep_wecom_userid : null,
      fetchImpl,
    }),
  ]);

  return {
    feishu:
      feishuSettled.status === 'fulfilled'
        ? feishuSettled.value
        : {
            configured: Boolean(settings.feishu_webhook.trim()),
            ok: false,
            error: String(feishuSettled.reason),
          },
    wecom:
      wecomSettled.status === 'fulfilled'
        ? wecomSettled.value
        : {
            configured: Boolean(settings.wecom_webhook.trim()),
            ok: false,
            error: String(wecomSettled.reason),
          },
  };
}

export async function sendTestNotifications(
  webhooks: { feishu_webhook: string; wecom_webhook: string },
  domain: string,
  fetchImpl?: typeof fetch
): Promise<DualNotificationResult> {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const cleanDomain = domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const markdown = [
    '✅ **【SoloTrade CRM 推送测试成功】**',
    `- **测试时间**：${now} UTC`,
    `- **工作台地址**：https://${cleanDomain}`,
    '- **状态说明**：Webhook 连通正常，新询盘与撞单预警将实时推送至此群。',
  ].join('\n');

  const [feishuSettled, wecomSettled] = await Promise.allSettled([
    sendFeishu(webhooks.feishu_webhook, 'SoloTrade CRM 推送连通性测试', markdown, {
      template: 'green',
      fetchImpl,
    }),
    sendWecom(webhooks.wecom_webhook, markdown, { fetchImpl }),
  ]);

  return {
    feishu:
      feishuSettled.status === 'fulfilled'
        ? feishuSettled.value
        : {
            configured: Boolean(webhooks.feishu_webhook.trim()),
            ok: false,
            error: String(feishuSettled.reason),
          },
    wecom:
      wecomSettled.status === 'fulfilled'
        ? wecomSettled.value
        : {
            configured: Boolean(webhooks.wecom_webhook.trim()),
            ok: false,
            error: String(wecomSettled.reason),
          },
  };
}
