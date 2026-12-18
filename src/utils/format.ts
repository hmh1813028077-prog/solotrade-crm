export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function parseUtcDate(input?: string | null): Date | null {
  if (!input) return null;
  const normalized = input.includes('T') ? input : `${input.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(input?: string | null): string {
  if (!input) return '-';
  const date = parseUtcDate(input);
  if (!date) return input;

  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function formatRelativeTime(input?: string | null): string {
  if (!input) return '';
  const date = parseUtcDate(input);
  if (!date) return input;

  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return formatDateTime(input).slice(0, 10);
}

export function getSlaLevel(input?: string | null): 'normal' | 'warn' | 'urgent' {
  const date = parseUtcDate(input);
  if (!date) return 'normal';
  const diffMin = (Date.now() - date.getTime()) / 60000;
  if (diffMin >= 120) return 'urgent';
  if (diffMin >= 30) return 'warn';
  return 'normal';
}

export function whatsappUrl(phoneClean?: string | null): string | null {
  if (!phoneClean) return null;
  const digits = phoneClean.replace(/\D/g, '').replace(/^00/, '');
  return digits.length >= 6 ? `https://wa.me/${digits}` : null;
}

export function shortUrlPath(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl);
    return u.pathname === '/' ? u.host : u.pathname;
  } catch {
    return rawUrl.split('?')[0] || rawUrl;
  }
}

export function formatAdsLabel(utmSource?: string | null, utmCampaign?: string | null): string {
  if (!utmSource) return '';
  const map: Record<string, string> = {
    google_ads: 'Google Ads',
    google: 'Google Ads',
    facebook_ads: 'Facebook Ads',
    bing_ads: 'Bing Ads',
    tiktok_ads: 'TikTok Ads',
  };
  const base = map[utmSource.toLowerCase()] || utmSource;
  return utmCampaign ? `${base} · ${utmCampaign}` : base;
}

/**
 * 结合国家名或手机号区号获取国旗与当地实时时间（外贸防半夜打扰客户）
 */
const COUNTRY_TIMEZONE_MAP: Array<{ match: RegExp; flag: string; tz: string }> = [
  { match: /法国|france|\+33/i, flag: '🇫🇷', tz: 'Europe/Paris' },
  { match: /西班牙|spain|\+34/i, flag: '🇪🇸', tz: 'Europe/Madrid' },
  { match: /德国|germany|\+49/i, flag: '🇩🇪', tz: 'Europe/Berlin' },
  { match: /英国|uk|united kingdom|\+44/i, flag: '🇬🇧', tz: 'Europe/London' },
  { match: /意大利|italy|\+39/i, flag: '🇮🇹', tz: 'Europe/Rome' },
  { match: /荷兰|netherlands|\+31/i, flag: '🇳🇱', tz: 'Europe/Amsterdam' },
  { match: /比利时|belgium|\+32/i, flag: '🇧🇪', tz: 'Europe/Brussels' },
  { match: /瑞士|switzerland|\+41/i, flag: '🇨🇭', tz: 'Europe/Zurich' },
  { match: /葡萄牙|portugal|\+351/i, flag: '🇵🇹', tz: 'Europe/Lisbon' },
  { match: /波兰|poland|\+48/i, flag: '🇵🇱', tz: 'Europe/Warsaw' },
  { match: /美国|加拿大|us\/ca|usa|canada|\+1\b/i, flag: '🇺🇸', tz: 'America/New_York' },
  { match: /巴西|brazil|\+55/i, flag: '🇧🇷', tz: 'America/Sao_Paulo' },
  { match: /墨西哥|mexico|\+52/i, flag: '🇲🇽', tz: 'America/Mexico_City' },
  { match: /智利|chile|\+56/i, flag: '🇨🇱', tz: 'America/Santiago' },
  { match: /哥伦比亚|colombia|\+57/i, flag: '🇨🇴', tz: 'America/Bogota' },
  { match: /阿根廷|argentina|\+54/i, flag: '🇦🇷', tz: 'America/Argentina/Buenos_Aires' },
  { match: /澳大利亚|australia|\+61/i, flag: '🇦🇺', tz: 'Australia/Sydney' },
  { match: /新西兰|new zealand|\+64/i, flag: '🇳🇿', tz: 'Pacific/Auckland' },
  { match: /阿联酋|uae|\+971/i, flag: '🇦🇪', tz: 'Asia/Dubai' },
  { match: /沙特|saudi|\+966/i, flag: '🇸🇦', tz: 'Asia/Riyadh' },
  { match: /日本|japan|\+81/i, flag: '🇯🇵', tz: 'Asia/Tokyo' },
  { match: /韩国|korea|\+82/i, flag: '🇰🇷', tz: 'Asia/Seoul' },
  { match: /新加坡|singapore|\+65/i, flag: '🇸🇬', tz: 'Asia/Singapore' },
  { match: /马来西亚|malaysia|\+60/i, flag: '🇲🇾', tz: 'Asia/Kuala_Lumpur' },
  { match: /印度|india|\+91/i, flag: '🇮🇳', tz: 'Asia/Kolkata' },
  { match: /南非|south africa|\+27/i, flag: '🇿🇦', tz: 'Africa/Johannesburg' },
  { match: /土耳其|turkey|\+90/i, flag: '🇹🇷', tz: 'Europe/Istanbul' },
  { match: /俄罗斯|russia|\+7\b/i, flag: '🇷🇺', tz: 'Europe/Moscow' },
  { match: /香港|hong kong|\+852/i, flag: '🇭🇰', tz: 'Asia/Hong_Kong' },
  { match: /中国|china|\+86/i, flag: '🇨🇳', tz: 'Asia/Shanghai' },
];

export function getCountryMeta(
  country?: string | null,
  phoneRaw?: string | null
): { flag: string; localTime: string | null; isWorkHour: boolean } {
  const haystack = `${country || ''} ${phoneRaw || ''}`.trim();
  if (!haystack) return { flag: '', localTime: null, isWorkHour: true };

  for (const item of COUNTRY_TIMEZONE_MAP) {
    if (item.match.test(haystack)) {
      try {
        const now = new Date();
        const fmt = new Intl.DateTimeFormat('zh-CN', {
          timeZone: item.tz,
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
        const localTime = fmt.format(now);
        const hour = Number(localTime.split(':')[0]);
        const isWorkHour = hour >= 8 && hour < 21;
        return { flag: item.flag, localTime, isWorkHour };
      } catch {
        return { flag: item.flag, localTime: null, isWorkHour: true };
      }
    }
  }
  return { flag: '🌍', localTime: null, isWorkHour: true };
}

export function channelLabel(channel?: string | null): string {
  switch ((channel || '').toUpperCase()) {
    case 'WP_FORM':
      return '独立站表单';
    case 'WHATSAPP':
      return 'WhatsApp';
    case 'EMAIL':
      return '邮件';
    default:
      return channel || '未知渠道';
  }
}

export function channelBadgeClass(channel?: string | null): string {
  switch ((channel || '').toUpperCase()) {
    case 'WP_FORM':
      return 'bg-indigo-50 text-indigo-700 ring-indigo-600/20';
    case 'WHATSAPP':
      return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
    case 'EMAIL':
      return 'bg-sky-50 text-sky-700 ring-sky-600/20';
    default:
      return 'bg-slate-100 text-slate-700 ring-slate-500/20';
  }
}

export const STAGE_OPTIONS = [
  { value: 'NEW', label: '待跟进', badgeClass: 'bg-slate-100 text-slate-700' },
  { value: 'FOLLOWING', label: '跟进中', badgeClass: 'bg-sky-100 text-sky-700' },
  { value: 'QUOTED', label: '已报价', badgeClass: 'bg-indigo-100 text-indigo-700' },
  { value: 'SAMPLE', label: '已寄样', badgeClass: 'bg-purple-100 text-purple-700' },
  { value: 'WON', label: '已成交', badgeClass: 'bg-emerald-100 text-emerald-700' },
  { value: 'LOST', label: '已流失', badgeClass: 'bg-rose-100 text-rose-700' },
] as const;

export const GRADE_OPTIONS = [
  { value: '', label: '未分级', badgeClass: 'bg-slate-50 text-slate-500 border-slate-200' },
  { value: 'A', label: 'A 重点大单', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' },
  { value: 'B', label: 'B 普通询盘', badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  { value: 'C', label: 'C 潜客/目录', badgeClass: 'bg-amber-50 text-amber-700 border-amber-200' },
] as const;

export function stageLabel(stage?: string | null): string {
  return STAGE_OPTIONS.find((s) => s.value === (stage || 'NEW'))?.label ?? '待跟进';
}

export function stageBadgeClass(stage?: string | null): string {
  return (
    STAGE_OPTIONS.find((s) => s.value === (stage || 'NEW'))?.badgeClass ??
    'bg-slate-100 text-slate-700'
  );
}

export function gradeLabel(grade?: string | null): string {
  if (!grade) return '未分级';
  return GRADE_OPTIONS.find((g) => g.value === grade)?.label ?? grade;
}

export function gradeBadgeClass(grade?: string | null): string {
  if (!grade) return 'bg-slate-50 text-slate-500 border-slate-200';
  return (
    GRADE_OPTIONS.find((g) => g.value === grade)?.badgeClass ??
    'bg-slate-50 text-slate-600 border-slate-200'
  );
}

export function isFollowUpDue(nextFollowUpAt?: string | null, stage?: string | null): boolean {
  if (!nextFollowUpAt || stage === 'WON' || stage === 'LOST') return false;
  const today = new Date().toISOString().slice(0, 10);
  return nextFollowUpAt <= today;
}

export function buildClientForwardText(params: {
  assignedRepName?: string | null;
  name?: string | null;
  email?: string | null;
  phoneRaw?: string | null;
  sourceUrl?: string | null;
  content?: string | null;
}): string {
  const rep = params.assignedRepName?.trim() || '待分配业务员';
  return [
    `【客户二次询盘提醒 - 请 ${rep} 跟进】`,
    `客户姓名：${params.name?.trim() || '未填写'}`,
    `邮箱/WA：${params.email?.trim() || '无'} / ${params.phoneRaw?.trim() || '无'}`,
    `来源页面：${params.sourceUrl?.trim() || '未记录'}`,
    `本次询盘：${params.content?.trim() || '无内容'}`,
  ].join('\n');
}
