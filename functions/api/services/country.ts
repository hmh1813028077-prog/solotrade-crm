/**
 * 常用外贸国家/地区国际区号自动识别（按最长前缀优先匹配）
 */
const DIAL_CODE_TABLE: Array<{ code: string; country: string }> = [
  // 3-digit codes first
  { code: '971', country: '阿联酋 (UAE)' },
  { code: '966', country: '沙特 (Saudi Arabia)' },
  { code: '974', country: '卡塔尔 (Qatar)' },
  { code: '965', country: '科威特 (Kuwait)' },
  { code: '968', country: '阿曼 (Oman)' },
  { code: '972', country: '以色列 (Israel)' },
  { code: '852', country: '中国香港 (Hong Kong)' },
  { code: '853', country: '中国澳门 (Macau)' },
  { code: '886', country: '中国台湾 (Taiwan)' },
  { code: '351', country: '葡萄牙 (Portugal)' },
  { code: '353', country: '爱尔兰 (Ireland)' },
  { code: '358', country: '芬兰 (Finland)' },
  { code: '380', country: '乌克兰 (Ukraine)' },
  { code: '420', country: '捷克 (Czechia)' },
  { code: '506', country: '哥斯达黎加 (Costa Rica)' },
  { code: '507', country: '巴拿马 (Panama)' },
  { code: '593', country: '厄瓜多尔 (Ecuador)' },
  { code: '598', country: '乌拉圭 (Uruguay)' },
  { code: '212', country: '摩洛哥 (Morocco)' },
  { code: '234', country: '尼日利亚 (Nigeria)' },
  { code: '254', country: '肯尼亚 (Kenya)' },
  // 2-digit codes
  { code: '33', country: '法国 (France)' },
  { code: '34', country: '西班牙 (Spain)' },
  { code: '49', country: '德国 (Germany)' },
  { code: '44', country: '英国 (UK)' },
  { code: '39', country: '意大利 (Italy)' },
  { code: '31', country: '荷兰 (Netherlands)' },
  { code: '32', country: '比利时 (Belgium)' },
  { code: '41', country: '瑞士 (Switzerland)' },
  { code: '43', country: '奥地利 (Austria)' },
  { code: '45', country: '丹麦 (Denmark)' },
  { code: '46', country: '瑞典 (Sweden)' },
  { code: '47', country: '挪威 (Norway)' },
  { code: '48', country: '波兰 (Poland)' },
  { code: '30', country: '希腊 (Greece)' },
  { code: '36', country: '匈牙利 (Hungary)' },
  { code: '40', country: '罗马尼亚 (Romania)' },
  { code: '55', country: '巴西 (Brazil)' },
  { code: '52', country: '墨西哥 (Mexico)' },
  { code: '54', country: '阿根廷 (Argentina)' },
  { code: '56', country: '智利 (Chile)' },
  { code: '57', country: '哥伦比亚 (Colombia)' },
  { code: '51', country: '秘鲁 (Peru)' },
  { code: '61', country: '澳大利亚 (Australia)' },
  { code: '64', country: '新西兰 (New Zealand)' },
  { code: '81', country: '日本 (Japan)' },
  { code: '82', country: '韩国 (South Korea)' },
  { code: '65', country: '新加坡 (Singapore)' },
  { code: '60', country: '马来西亚 (Malaysia)' },
  { code: '62', country: '印度尼西亚 (Indonesia)' },
  { code: '63', country: '菲律宾 (Philippines)' },
  { code: '66', country: '泰国 (Thailand)' },
  { code: '84', country: '越南 (Vietnam)' },
  { code: '91', country: '印度 (India)' },
  { code: '90', country: '土耳其 (Turkey)' },
  { code: '27', country: '南非 (South Africa)' },
  { code: '20', country: '埃及 (Egypt)' },
  { code: '86', country: '中国 (China)' },
  // 1-digit codes (require leading + or 00 and realistic length)
  { code: '1', country: '美国/加拿大 (US/CA)' },
  { code: '7', country: '俄罗斯/哈萨克斯坦 (RU/KZ)' },
];

export function inferCountryFromPhone(phoneRaw?: string | null): string | null {
  if (!phoneRaw) return null;
  const trimmed = phoneRaw.trim();
  const hasIntlPrefix = trimmed.startsWith('+') || trimmed.startsWith('00');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits || digits.length < 9) return null;

  const normalized = trimmed.startsWith('00') ? digits.slice(2) : digits;
  if (!hasIntlPrefix && normalized.length < 11) {
    // 无 + 或 00 前缀且位数偏短，避免把本地号段误判成国际区号
    return null;
  }

  for (const item of DIAL_CODE_TABLE) {
    if (normalized.startsWith(item.code)) {
      if (item.code.length === 1 && !hasIntlPrefix) {
        continue;
      }
      return item.country;
    }
  }
  return null;
}
