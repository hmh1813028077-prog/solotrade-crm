import type {
  AnalyticsData,
  CustomerRecord,
  DashboardStats,
  EmailSendResult,
  InquiryRecord,
  LeadCounts,
  LeadListItem,
  NotificationChannelResult,
  PaginationInfo,
  RealtimeSearchItem,
  SalesRep,
  SystemSettings,
} from '@/types/crm';

const TOKEN_KEY = 'solotrade_crm_token';
const TOKEN_EXP_KEY = 'solotrade_crm_token_exp';

let onUnauthorizedCallback: (() => void) | null = null;

export function setOnUnauthorized(cb: () => void) {
  onUnauthorizedCallback = cb;
}

export function getStoredToken(): string | null {
  const token = localStorage.getItem(TOKEN_KEY);
  const expRaw = localStorage.getItem(TOKEN_EXP_KEY);
  if (!token) return null;
  if (expRaw && Number(expRaw) < Date.now()) {
    clearStoredToken();
    return null;
  }
  return token;
}

export function saveStoredToken(token: string, expiresAt?: number) {
  localStorage.setItem(TOKEN_KEY, token);
  if (expiresAt) {
    localStorage.setItem(TOKEN_EXP_KEY, String(expiresAt));
  }
}

export function clearStoredToken() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_EXP_KEY);
}

async function request<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (auth) {
    const token = getStoredToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const res = await fetch(path, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;

  if (res.status === 401 && auth) {
    clearStoredToken();
    onUnauthorizedCallback?.();
    throw new Error(data.error || '登录已过期，请重新登录');
  }

  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }

  return data;
}

async function downloadFile(path: string, fallbackFilename: string) {
  const token = getStoredToken();
  const res = await fetch(path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (res.status === 401) {
    clearStoredToken();
    onUnauthorizedCallback?.();
    throw new Error('登录已过期，请重新登录');
  }
  if (!res.ok) {
    throw new Error(`下载失败 (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export interface LeadsQueryParams {
  status: 'unassigned' | 'all' | 'spam';
  rep_id?: string;
  channel?: string;
  stage?: string;
  grade?: string;
  date_range?: string;
  date_from?: string;
  date_to?: string;
  due_followup?: string;
  q?: string;
  page?: number;
  page_size?: number;
}

export const api = {
  async login(password: string) {
    const data = await request<{ ok: true; token: string; expiresAt: number }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ password }) },
      false
    );
    saveStoredToken(data.token, data.expiresAt);
    return data;
  },

  getStats() {
    return request<{ ok: true; stats: DashboardStats }>('/api/admin/stats');
  },

  getAnalytics(params: { date_range?: string; date_from?: string; date_to?: string }) {
    const search = new URLSearchParams();
    if (params.date_range) search.set('date_range', params.date_range);
    if (params.date_from) search.set('date_from', params.date_from);
    if (params.date_to) search.set('date_to', params.date_to);
    return request<{ ok: true; analytics: AnalyticsData }>(`/api/admin/analytics?${search}`);
  },

  searchRealtime(q: string) {
    const params = new URLSearchParams({ q });
    return request<{ ok: true; items: RealtimeSearchItem[] }>(`/api/admin/search?${params}`);
  },

  getLeads(params: LeadsQueryParams) {
    const search = new URLSearchParams({ status: params.status });
    if (params.rep_id) search.set('rep_id', params.rep_id);
    if (params.channel) search.set('channel', params.channel);
    if (params.stage) search.set('stage', params.stage);
    if (params.grade) search.set('grade', params.grade);
    if (params.date_range && params.date_range !== 'all') search.set('date_range', params.date_range);
    if (params.date_from) search.set('date_from', params.date_from);
    if (params.date_to) search.set('date_to', params.date_to);
    if (params.due_followup) search.set('due_followup', params.due_followup);
    if (params.q) search.set('q', params.q);
    if (params.page) search.set('page', String(params.page));
    if (params.page_size) search.set('page_size', String(params.page_size));
    return request<{
      ok: true;
      items: LeadListItem[];
      counts: LeadCounts;
      pagination: PaginationInfo;
    }>(`/api/admin/leads?${search}`);
  },

  async exportCsv(
    params: Omit<LeadsQueryParams, 'page' | 'page_size'> & { mode?: 'customers' | 'inquiries' }
  ) {
    const search = new URLSearchParams({
      status: params.status,
      mode: params.mode || 'customers',
    });
    if (params.rep_id) search.set('rep_id', params.rep_id);
    if (params.channel) search.set('channel', params.channel);
    if (params.stage) search.set('stage', params.stage);
    if (params.grade) search.set('grade', params.grade);
    if (params.date_range && params.date_range !== 'all') search.set('date_range', params.date_range);
    if (params.date_from) search.set('date_from', params.date_from);
    if (params.date_to) search.set('date_to', params.date_to);
    if (params.q) search.set('q', params.q);

    const today = new Date().toISOString().slice(0, 10);
    const prefix = params.mode === 'inquiries' ? 'solotrade-inquiries' : 'solotrade-leads';
    await downloadFile(`/api/admin/export?${search}`, `${prefix}-${today}.csv`);
  },

  async downloadBackupJson() {
    const today = new Date().toISOString().slice(0, 10);
    await downloadFile('/api/admin/backup', `solotrade-backup-${today}.json`);
  },

  importCustomersCsv(
    rows: Array<{
      name?: string;
      email?: string;
      phone?: string;
      company?: string;
      country?: string;
      rep_name?: string;
      notes?: string;
      content?: string;
      source_channel?: string;
    }>
  ) {
    return request<{ ok: true; created: number; merged: number; skipped: number }>(
      '/api/admin/customers/import',
      {
        method: 'POST',
        body: JSON.stringify({ rows }),
      }
    );
  },

  getCustomerDetail(id: number) {
    return request<{
      ok: true;
      customer: CustomerRecord;
      inquiries: InquiryRecord[];
      forward_text: string;
    }>(`/api/admin/customers/${id}`);
  },

  updateCustomer(
    id: number,
    payload: {
      name?: string | null;
      email?: string | null;
      phone_raw?: string | null;
      company?: string | null;
      country?: string | null;
      stage?: string | null;
      grade?: string | null;
      notes?: string | null;
      next_follow_up_at?: string | null;
    }
  ) {
    return request<{ ok: true; customer: CustomerRecord }>(`/api/admin/customers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  mergeCustomers(sourceCustomerId: number, targetCustomerId: number) {
    return request<{ ok: true; customer: CustomerRecord }>('/api/admin/customers/merge', {
      method: 'POST',
      body: JSON.stringify({
        source_customer_id: sourceCustomerId,
        target_customer_id: targetCustomerId,
      }),
    });
  },

  createManualLead(payload: {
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
  }) {
    return request<{
      ok: true;
      customer: CustomerRecord;
      inquiry: InquiryRecord;
      is_duplicate: boolean;
      match_reason: string | null;
      forward_text: string;
    }>('/api/admin/customers/manual', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  assignCustomer(customerId: number, repId: number | null) {
    return request<{
      ok: true;
      customer: CustomerRecord;
      forward_text: string;
      email_result?: EmailSendResult | null;
    }>(`/api/admin/customers/${customerId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ rep_id: repId }),
    });
  },

  forwardCustomerEmail(
    customerId: number,
    payload: {
      rep_id?: number | null;
      to_email?: string;
      cc?: string;
      extra_note?: string;
    }
  ) {
    return request<{ ok: boolean; error?: string; result: EmailSendResult }>(
      `/api/admin/customers/${customerId}/forward-email`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  markCustomerSpam(customerId: number, addBlacklistKeyword?: string) {
    return request<{ ok: true; added_keyword: string | null }>(
      `/api/admin/customers/${customerId}/mark-spam`,
      {
        method: 'POST',
        body: JSON.stringify({ add_blacklist_keyword: addBlacklistKeyword || '' }),
      }
    );
  },

  batchCustomers(payload: {
    ids: number[];
    action: 'delete' | 'mark_spam' | 'assign';
    rep_id?: number | null;
  }) {
    return request<{ ok: true; affected: number }>('/api/admin/customers/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  restoreInquiry(inquiryId: number) {
    return request<{ ok: true }>(`/api/admin/inquiries/${inquiryId}/restore`, {
      method: 'POST',
    });
  },

  deleteCustomer(customerId: number) {
    return request<{ ok: true; deleted_customer_id: number }>(
      `/api/admin/customers/${customerId}`,
      { method: 'DELETE' }
    );
  },

  deleteInquiry(inquiryId: number) {
    return request<{ ok: true; deleted_inquiry_id: number; deleted_customer: boolean }>(
      `/api/admin/inquiries/${inquiryId}`,
      { method: 'DELETE' }
    );
  },

  clearSpam() {
    return request<{ ok: true }>('/api/admin/spam', { method: 'DELETE' });
  },

  getReps() {
    return request<{ ok: true; items: SalesRep[] }>('/api/admin/reps');
  },

  createRep(payload: {
    name: string;
    email?: string;
    wecom_userid?: string;
    feishu_openid?: string;
  }) {
    return request<{ ok: true; item: SalesRep }>('/api/admin/reps', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateRep(
    id: number,
    payload: {
      name?: string;
      email?: string | null;
      wecom_userid?: string | null;
      feishu_openid?: string | null;
      is_active?: number;
    }
  ) {
    return request<{ ok: true; item: SalesRep }>(`/api/admin/reps/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteRep(id: number) {
    return request<{ ok: true }>(`/api/admin/reps/${id}`, {
      method: 'DELETE',
    });
  },

  getSettings() {
    return request<{ ok: true; settings: SystemSettings }>('/api/admin/settings');
  },

  async saveSettings(
    payload: Partial<SystemSettings> & {
      new_admin_password?: string;
      email_smtp_pass?: string;
      clear_smtp_pass?: boolean;
    }
  ) {
    const data = await request<{
      ok: true;
      token?: string;
      expiresAt?: number;
      settings: SystemSettings;
    }>('/api/admin/settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.token) {
      saveStoredToken(data.token, data.expiresAt);
    }
    return data;
  },

  testPush(payload?: { feishu_webhook?: string; wecom_webhook?: string }) {
    return request<{
      ok: boolean;
      results: {
        feishu: NotificationChannelResult;
        wecom: NotificationChannelResult;
      };
    }>('/api/admin/settings/test-push', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    });
  },

  testEmail(payload: {
    to: string;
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
  }) {
    return request<{ ok: boolean; error?: string; result: EmailSendResult }>(
      '/api/admin/settings/test-email',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },
};
