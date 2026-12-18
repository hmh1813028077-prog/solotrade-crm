import type { SettingsMap } from '../types';

export const BUILTIN_PUBLIC_EMAIL_PATTERNS = [
  'gmail.com',
  'googlemail.com',
  'yahoo.*',
  'hotmail.*',
  'outlook.*',
  'live.*',
  'msn.*',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.*',
  'yandex.*',
  'mail.ru',
  'bk.ru',
  'inbox.ru',
  'list.ru',
  'orange.fr',
  'wanadoo.fr',
  'free.fr',
  'sfr.fr',
  'laposte.net',
  'bbox.fr',
  'web.de',
  't-online.de',
  'freenet.de',
  'libero.it',
  'virgilio.it',
  'tiscali.it',
  'telefonica.net',
  'terra.es',
  'qq.com',
  'foxmail.com',
  '163.com',
  '126.com',
  'yeah.net',
  'sina.com',
  'sina.cn',
  'sohu.com',
  'aliyun.com',
  'naver.com',
  'daum.net',
  'hanmail.net',
  'zoho.com',
  'rediffmail.com',
  'bol.com.br',
  'uol.com.br',
  'terra.com.br',
  'ig.com.br',
];

export const DEFAULT_SETTINGS: SettingsMap = {
  admin_password: 'admin123456',
  wp_api_secret: 'change_this_secret_token_2026',
  feishu_webhook: '',
  wecom_webhook: '',
  spam_keywords: 'SEO service,backlinks,domain renewal,guest post,web traffic,crypto',
  public_email_domains: BUILTIN_PUBLIC_EMAIL_PATTERNS.join(','),
  // 功能选配开关 ('1' = 开启, '0' = 关闭)
  feature_notify_on_assign: '0',
  feature_mention_rep: '0',
  feature_auto_copy_on_assign: '1',
  feature_company_weak_match: '1',
  feature_dedup_60s_guard: '1',
  feature_utm_tracking: '1',
  feature_sla_alert: '1',
  feature_follow_up_reminder: '1',
  feature_quick_templates: '1',
  feature_email_on_assign: '0',
  feature_email_on_duplicate: '0',
  email_provider: 'mailto',
  email_from: '',
  email_from_name: '',
  email_cc: '',
  email_wp_site_url: '',
  email_smtp_host: '',
  email_smtp_port: '465',
  email_smtp_secure: 'ssl',
  email_smtp_user: '',
  email_smtp_pass: '',
};

export const FEATURE_FLAG_KEYS: (keyof SettingsMap)[] = [
  'feature_notify_on_assign',
  'feature_mention_rep',
  'feature_auto_copy_on_assign',
  'feature_company_weak_match',
  'feature_dedup_60s_guard',
  'feature_utm_tracking',
  'feature_sla_alert',
  'feature_follow_up_reminder',
  'feature_quick_templates',
  'feature_email_on_assign',
  'feature_email_on_duplicate',
];

export const SETTING_KEYS: (keyof SettingsMap)[] = [
  'admin_password',
  'wp_api_secret',
  'feishu_webhook',
  'wecom_webhook',
  'spam_keywords',
  'public_email_domains',
  'email_provider',
  'email_from',
  'email_from_name',
  'email_cc',
  'email_wp_site_url',
  'email_smtp_host',
  'email_smtp_port',
  'email_smtp_secure',
  'email_smtp_user',
  'email_smtp_pass',
  ...FEATURE_FLAG_KEYS,
];

export function isFeatureEnabled(settings: SettingsMap, key: keyof SettingsMap): boolean {
  return settings[key] === '1';
}

export function sanitizePublicSettings(
  settings: SettingsMap
): Omit<SettingsMap, 'admin_password' | 'email_smtp_pass'> & {
  email_smtp_pass_configured: boolean;
} {
  return {
    wp_api_secret: settings.wp_api_secret,
    feishu_webhook: settings.feishu_webhook,
    wecom_webhook: settings.wecom_webhook,
    spam_keywords: settings.spam_keywords,
    public_email_domains: settings.public_email_domains,
    feature_notify_on_assign: settings.feature_notify_on_assign,
    feature_mention_rep: settings.feature_mention_rep,
    feature_auto_copy_on_assign: settings.feature_auto_copy_on_assign,
    feature_company_weak_match: settings.feature_company_weak_match,
    feature_dedup_60s_guard: settings.feature_dedup_60s_guard,
    feature_utm_tracking: settings.feature_utm_tracking,
    feature_sla_alert: settings.feature_sla_alert,
    feature_follow_up_reminder: settings.feature_follow_up_reminder,
    feature_quick_templates: settings.feature_quick_templates,
    feature_email_on_assign: settings.feature_email_on_assign,
    feature_email_on_duplicate: settings.feature_email_on_duplicate,
    email_provider: settings.email_provider === 'resend' ? 'smtp' : settings.email_provider,
    email_from: settings.email_from,
    email_from_name: settings.email_from_name,
    email_cc: settings.email_cc,
    email_wp_site_url: settings.email_wp_site_url,
    email_smtp_host: settings.email_smtp_host,
    email_smtp_port: settings.email_smtp_port,
    email_smtp_secure: settings.email_smtp_secure,
    email_smtp_user: settings.email_smtp_user,
    email_smtp_pass_configured: Boolean(settings.email_smtp_pass.trim()),
  };
}

export async function getSettingsMap(db: D1Database): Promise<SettingsMap> {
  const { results } = await db
    .prepare('SELECT key, value FROM settings')
    .all<{ key: string; value: string }>();

  const merged: SettingsMap = { ...DEFAULT_SETTINGS };
  for (const row of results ?? []) {
    if (row.key in merged) {
      merged[row.key as keyof SettingsMap] = row.value;
    }
  }
  return merged;
}

export async function upsertSettings(
  db: D1Database,
  updates: Partial<SettingsMap>
): Promise<void> {
  const statements: D1PreparedStatement[] = [];
  for (const key of SETTING_KEYS) {
    const val = updates[key];
    if (typeof val === 'string') {
      statements.push(
        db
          .prepare(
            `INSERT INTO settings (key, value, updated_at)
             VALUES (?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
          )
          .bind(key, val)
      );
    }
  }
  if (statements.length > 0) {
    await db.batch(statements);
  }
}

export function parseCsvList(raw: string): string[] {
  return raw
    .split(/[\n,，]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * 判断某个邮箱域名是否属于公共个人邮箱（同时合并用户配置列表 + 内置全球公共邮箱通配规则）
 * 例如 hotmail.* 自动覆盖 hotmail.com / hotmail.fr / hotmail.co.uk / hotmail.es 等
 */
export function isPublicEmailDomain(domain: string, configuredPatterns: string[] = []): boolean {
  const cleanDomain = domain.trim().toLowerCase();
  if (!cleanDomain) return false;

  const patterns = new Set<string>([
    ...BUILTIN_PUBLIC_EMAIL_PATTERNS,
    ...configuredPatterns.map((p) => p.trim().toLowerCase()).filter(Boolean),
  ]);

  for (const pattern of patterns) {
    if (pattern.endsWith('.*')) {
      const prefix = pattern.slice(0, -1); // e.g. 'hotmail.'
      if (cleanDomain.startsWith(prefix)) {
        return true;
      }
    } else if (cleanDomain === pattern) {
      return true;
    }
  }
  return false;
}
