export interface Env {
  DB: D1Database;
  JWT_SECRET?: string;
}

export type CustomerStage = 'NEW' | 'FOLLOWING' | 'QUOTED' | 'SAMPLE' | 'WON' | 'LOST';
export type CustomerGrade = 'A' | 'B' | 'C' | '';

export interface SalesRep {
  id: number;
  name: string;
  email: string | null;
  wecom_userid: string | null;
  feishu_openid: string | null;
  is_active: number;
  created_at: string;
  customer_count?: number;
  week_assigned_count?: number;
}

export interface Customer {
  id: number;
  name: string | null;
  email: string | null;
  email_domain: string | null;
  phone_raw: string | null;
  phone_clean: string | null;
  phone_last8: string | null;
  company: string | null;
  company_norm: string | null;
  country: string | null;
  stage: CustomerStage | string;
  grade: CustomerGrade | string | null;
  notes: string | null;
  next_follow_up_at: string | null;
  assigned_rep_id: number | null;
  assigned_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CustomerWithRep extends Customer {
  assigned_rep_name: string | null;
  assigned_rep_email?: string | null;
  assigned_rep_wecom_userid?: string | null;
  assigned_rep_feishu_openid?: string | null;
}

export interface Inquiry {
  id: number;
  customer_id: number;
  source_channel: 'WP_FORM' | 'WHATSAPP' | 'EMAIL' | string;
  source_url: string | null;
  landing_url: string | null;
  form_name: string | null;
  content: string | null;
  raw_payload: string | null;
  is_duplicate: number;
  match_reason: string | null;
  is_spam: number;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  content_hash: string | null;
  created_at: string;
}

export interface FeatureFlags {
  feature_notify_on_assign: string;
  feature_mention_rep: string;
  feature_auto_copy_on_assign: string;
  feature_company_weak_match: string;
  feature_dedup_60s_guard: string;
  feature_utm_tracking: string;
  feature_sla_alert: string;
  feature_follow_up_reminder: string;
  feature_quick_templates: string;
  feature_email_on_assign: string;
  feature_email_on_duplicate: string;
}

export interface SettingsMap extends FeatureFlags {
  admin_password: string;
  wp_api_secret: string;
  feishu_webhook: string;
  wecom_webhook: string;
  spam_keywords: string;
  public_email_domains: string;
  email_provider: string;
  email_from: string;
  email_from_name: string;
  email_cc: string;
  email_wp_site_url: string;
  email_smtp_host: string;
  email_smtp_port: string;
  email_smtp_secure: string;
  email_smtp_user: string;
  email_smtp_pass: string;
}

export interface LeadInput {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  country?: string | null;
  stage?: string | null;
  grade?: string | null;
  notes?: string | null;
  next_follow_up_at?: string | null;
  source_channel?: 'WP_FORM' | 'WHATSAPP' | 'EMAIL' | string;
  source_url?: string | null;
  landing_url?: string | null;
  form_name?: string | null;
  content?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  raw_payload?: unknown;
  assigned_rep_id?: number | null;
  force_customer_id?: number | null;
  skip_spam_check?: boolean;
  skip_rapid_guard?: boolean;
}
