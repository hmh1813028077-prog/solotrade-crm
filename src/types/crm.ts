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

export interface CustomerRecord {
  id: number;
  name: string | null;
  email: string | null;
  email_domain: string | null;
  phone_raw: string | null;
  phone_clean: string | null;
  phone_last8: string | null;
  company: string | null;
  company_norm?: string | null;
  country: string | null;
  stage: CustomerStage | string;
  grade: CustomerGrade | string | null;
  notes: string | null;
  next_follow_up_at: string | null;
  assigned_rep_id: number | null;
  assigned_rep_name: string | null;
  assigned_rep_email?: string | null;
  assigned_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeadListItem extends CustomerRecord {
  inquiry_count: number;
  duplicate_count: number;
  latest_inquiry_id: number | null;
  latest_channel: string | null;
  latest_source_url: string | null;
  latest_landing_url: string | null;
  latest_form_name: string | null;
  latest_content: string | null;
  latest_match_reason: string | null;
  latest_utm_source: string | null;
  latest_utm_campaign: string | null;
  latest_inquiry_at: string | null;
}

export interface InquiryRecord {
  id: number;
  customer_id: number;
  source_channel: string;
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
  created_at: string;
}

export interface RealtimeSearchItem {
  customer: CustomerRecord;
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

export interface SystemSettings extends FeatureFlags {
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
  email_smtp_pass_configured?: boolean;
}

export interface EmailSendResult {
  ok: boolean;
  provider: string;
  to: string[];
  cc: string[];
  mailto_url?: string;
  error?: string;
}

export interface NotificationChannelResult {
  configured: boolean;
  ok: boolean;
  status?: number;
  error?: string;
}

export interface LeadCounts {
  unassigned: number;
  all: number;
  spam: number;
}

export interface PaginationInfo {
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
}

export interface DashboardStats {
  today_leads: number;
  week_leads: number;
  week_duplicates: number;
  unassigned_count: number;
  due_followups: number;
  rep_week_counts: Record<number, number>;
}

export interface AnalyticsData {
  summary: {
    total_inquiries: number;
    unique_customers: number;
    ads_inquiries: number;
    duplicate_blocks: number;
    assigned_customers: number;
    unassigned_customers: number;
    won_customers: number;
  };
  by_rep: Array<{
    rep_id: number | null;
    rep_name: string;
    customer_count: number;
    inquiry_count: number;
    quoted_count: number;
    won_count: number;
  }>;
  by_source: Array<{
    label: string;
    isAds: boolean;
    count: number;
  }>;
  by_landing_page: Array<{
    path: string;
    sampleUrl: string;
    utmSource: string | null;
    count: number;
  }>;
  by_country: Array<{
    country: string;
    count: number;
  }>;
  by_form: Array<{
    form_name: string;
    count: number;
  }>;
}
