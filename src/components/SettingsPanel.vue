<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import {
  Save,
  Send,
  Copy,
  RefreshCw,
  Loader2,
  CheckCircle2,
  XCircle,
  KeyRound,
  Bell,
  ShieldAlert,
  Sliders,
  Mail,
} from 'lucide-vue-next';
import { api } from '@/api/client';
import type { EmailSendResult, FeatureFlags, NotificationChannelResult, SystemSettings } from '@/types/crm';
import { copyToClipboard } from '@/utils/format';

const emit = defineEmits<{
  (e: 'toast', message: string, type?: 'success' | 'error' | 'info'): void;
  (e: 'settings-saved', settings: SystemSettings): void;
}>();

const loading = ref(true);
const saving = ref(false);
const testing = ref(false);
const testingEmail = ref(false);
const testEmailTo = ref('');
const testEmailResult = ref<EmailSendResult | null>(null);
const testResult = ref<{
  feishu: NotificationChannelResult;
  wecom: NotificationChannelResult;
} | null>(null);

const form = reactive<
  SystemSettings & {
    new_admin_password: string;
    email_smtp_pass: string;
  }
>({
  wp_api_secret: '',
  feishu_webhook: '',
  wecom_webhook: '',
  spam_keywords: '',
  public_email_domains: '',
  email_provider: 'mailto',
  email_from: '',
  email_from_name: 'SoloTrade CRM',
  email_cc: '',
  email_wp_site_url: '',
  email_smtp_host: '',
  email_smtp_port: '465',
  email_smtp_secure: 'ssl',
  email_smtp_user: '',
  email_smtp_pass_configured: false,
  email_smtp_pass: '',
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
  new_admin_password: '',
});

const SMTP_PRESETS = [
  { label: '腾讯企业邮', host: 'smtp.exmail.qq.com', port: '465', secure: 'ssl' },
  { label: '阿里企业邮', host: 'smtp.qiye.aliyun.com', port: '465', secure: 'ssl' },
  { label: '飞书邮箱(国内)', host: 'smtp.feishu.cn', port: '465', secure: 'ssl' },
  { label: 'Lark 邮箱(国际)', host: 'smtp.larksuite.com', port: '465', secure: 'ssl' },
  { label: '网易企业邮', host: 'smtp.qiye.163.com', port: '465', secure: 'ssl' },
  { label: 'Google Workspace', host: 'smtp.gmail.com', port: '465', secure: 'ssl' },
  { label: 'Office 365', host: 'smtp.office365.com', port: '587', secure: 'tls' },
  { label: '复用 WP 站内 SMTP', host: '', port: '465', secure: 'ssl' },
] as const;

function applySmtpPreset(preset: (typeof SMTP_PRESETS)[number]) {
  form.email_provider = 'smtp';
  form.email_smtp_host = preset.host;
  form.email_smtp_port = preset.port;
  form.email_smtp_secure = preset.secure;
  emit(
    'toast',
    preset.host
      ? `已填入「${preset.label}」SMTP 参数 (${preset.host}:${preset.port})`
      : '已切换为复用 WordPress 站内现有 SMTP 配置（留空服务器地址即可）',
    'info'
  );
}

const featureToggleDefs: Array<{
  key: keyof FeatureFlags;
  title: string;
  desc: string;
  badge?: string;
}> = [
  {
    key: 'feature_notify_on_assign',
    title: '分配客户后自动推送群通知',
    desc: '选择业务员分配客户时，自动往飞书/企微群发一条「已分配给 XXX」的确认卡片。',
    badge: '选配',
  },
  {
    key: 'feature_mention_rep',
    title: '推送消息自动 @ 对应业务员',
    desc: '开启后，撞单预警与分配通知将按业务员配置的企微 UserID / 飞书 OpenID 自动 @ 提醒；关闭则仅显示姓名不 @ 人。',
    badge: '选配',
  },
  {
    key: 'feature_auto_copy_on_assign',
    title: '一键分配后自动复制转发话术',
    desc: '在待分配卡片或抽屉选择业务员完成分配后，自动将含客户信息、广告落地页与需求的转发话术复制到剪贴板。',
    badge: '推荐',
  },
  {
    key: 'feature_company_weak_match',
    title: '同公司名称弱查重',
    desc: '清洗去除 Co., Ltd. / LLC / Inc. / GmbH 等常见后缀后，命中相同公司名时触发关联撞单预警。',
  },
  {
    key: 'feature_dedup_60s_guard',
    title: '60 秒表单防连点去重保护',
    desc: '同一访客 60 秒内双击提交完全相同内容时自动幂等忽略，避免误发“撞单预警”刷屏。',
    badge: '推荐',
  },
  {
    key: 'feature_utm_tracking',
    title: '展示广告来源与落地页归因标签',
    desc: '在列表卡片、客户抽屉与时间轴展示 Google Ads / Meta 等广告来源及精确落地页路径（如 /product-landing/）。',
    badge: '推荐',
  },
  {
    key: 'feature_sla_alert',
    title: '待分配超时预警高亮',
    desc: '待分配询盘等待超过 30 分钟标琥珀色、超过 2 小时标红色提醒，防止新询盘漏分超时。',
  },
  {
    key: 'feature_follow_up_reminder',
    title: '客户下次跟进日期提醒',
    desc: '在客户抽屉提供“明天 / 3天后 / 下周”跟进提醒设置，到期后在顶部统计与列表高亮提醒防丢单。',
    badge: '选配',
  },
  {
    key: 'feature_quick_templates',
    title: '外贸快捷回盘英文/西语话术模板',
    desc: '在客户抽屉提供带客户姓名的一键复制初次回盘模板（英语 RFQ / 目录跟进 / 西班牙语破冰 / WhatsApp 破冰）。',
    badge: '选配',
  },
  {
    key: 'feature_email_on_assign',
    title: '分配业务员时自动发送转发邮件（并抄送 CC）',
    desc: '开启后，在待分配卡片或抽屉选定业务员分配时，自动用公司域名邮箱直发给该业务员并抄送下方配置的 CC 邮箱（需启用企业邮箱 SMTP 直发）。',
    badge: '选配',
  },
  {
    key: 'feature_email_on_duplicate',
    title: '撞单二次询盘时自动邮件提醒归属业务员',
    desc: '开启后，老客户再次提交独立站询盘时，除群推送外还会自动发邮件通知原归属业务员并抄送 CC 邮箱。',
    badge: '选配',
  },
];

const webhookEndpointUrl = computed(() => `${window.location.origin}/api/webhook/lead`);

function toggleFeature(key: keyof FeatureFlags) {
  form[key] = form[key] === '1' ? '0' : '1';
}

async function loadSettings() {
  loading.value = true;
  try {
    const res = await api.getSettings();
    Object.assign(form, res.settings, { new_admin_password: '', email_smtp_pass: '' });
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '加载配置失败', 'error');
  } finally {
    loading.value = false;
  }
}

onMounted(loadSettings);

function generateRandomSecret() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  form.wp_api_secret = Array.from(bytes, (b) => chars[b % chars.length]).join('');
  emit('toast', '已生成随机高强度密钥，请点击保存生效', 'info');
}

async function copyText(text: string, label: string) {
  const ok = await copyToClipboard(text);
  emit('toast', ok ? `已复制 ${label}` : '复制失败', ok ? 'success' : 'error');
}

async function handleSave() {
  saving.value = true;
  try {
    const payload: Partial<SystemSettings> & {
      new_admin_password?: string;
      email_smtp_pass?: string;
    } = {
      wp_api_secret: form.wp_api_secret.trim(),
      feishu_webhook: form.feishu_webhook.trim(),
      wecom_webhook: form.wecom_webhook.trim(),
      spam_keywords: form.spam_keywords.trim(),
      public_email_domains: form.public_email_domains.trim(),
      email_provider: form.email_provider,
      email_from: form.email_from.trim(),
      email_from_name: form.email_from_name.trim(),
      email_cc: form.email_cc.trim(),
      email_wp_site_url: form.email_wp_site_url.trim().replace(/\/+$/, ''),
      email_smtp_host: form.email_smtp_host.trim(),
      email_smtp_port: form.email_smtp_port.trim() || '465',
      email_smtp_secure: form.email_smtp_secure,
      email_smtp_user: form.email_smtp_user.trim(),
      feature_notify_on_assign: form.feature_notify_on_assign,
      feature_mention_rep: form.feature_mention_rep,
      feature_auto_copy_on_assign: form.feature_auto_copy_on_assign,
      feature_company_weak_match: form.feature_company_weak_match,
      feature_dedup_60s_guard: form.feature_dedup_60s_guard,
      feature_utm_tracking: form.feature_utm_tracking,
      feature_sla_alert: form.feature_sla_alert,
      feature_follow_up_reminder: form.feature_follow_up_reminder,
      feature_quick_templates: form.feature_quick_templates,
      feature_email_on_assign: form.feature_email_on_assign,
      feature_email_on_duplicate: form.feature_email_on_duplicate,
    };
    if (form.email_smtp_pass.trim()) {
      payload.email_smtp_pass = form.email_smtp_pass.trim();
    }
    if (form.new_admin_password.trim()) {
      payload.new_admin_password = form.new_admin_password.trim();
    }
    const res = await api.saveSettings(payload);
    Object.assign(form, res.settings, { new_admin_password: '', email_smtp_pass: '' });
    emit('settings-saved', res.settings);
    emit('toast', '系统配置与功能开关已保存生效', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '保存失败', 'error');
  } finally {
    saving.value = false;
  }
}

async function handleTestEmail() {
  const target = (testEmailTo.value || form.email_from || form.email_smtp_user).trim();
  if (!target) {
    emit('toast', '请填写测试收件邮箱地址', 'error');
    return;
  }
  testingEmail.value = true;
  testEmailResult.value = null;
  try {
    const res = await api.testEmail({
      to: target,
      email_provider: form.email_provider,
      email_from: form.email_from.trim(),
      email_from_name: form.email_from_name.trim(),
      email_cc: form.email_cc.trim(),
      email_wp_site_url: form.email_wp_site_url.trim().replace(/\/+$/, ''),
      email_smtp_host: form.email_smtp_host.trim(),
      email_smtp_port: form.email_smtp_port.trim() || '465',
      email_smtp_secure: form.email_smtp_secure,
      email_smtp_user: form.email_smtp_user.trim(),
      email_smtp_pass: form.email_smtp_pass.trim() || undefined,
    });
    testEmailResult.value = res.result;
    if (res.result.provider === 'mailto' && res.result.mailto_url) {
      window.location.href = res.result.mailto_url;
      emit('toast', '已唤起本地邮件客户端并填好收件人与 CC 抄送', 'info');
    } else {
      emit('toast', '测试邮件已发送！请检查收件箱及 CC 抄送邮箱', 'success');
    }
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '测试邮件发送失败', 'error');
  } finally {
    testingEmail.value = false;
  }
}

async function handleTestPush() {
  testing.value = true;
  testResult.value = null;
  try {
    const res = await api.testPush({
      feishu_webhook: form.feishu_webhook.trim(),
      wecom_webhook: form.wecom_webhook.trim(),
    });
    testResult.value = res.results;
    emit(
      'toast',
      res.ok ? '测试推送已发送，请查看飞书/企业微信群消息' : '推送测试失败，请检查下方详情',
      res.ok ? 'success' : 'error'
    );
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '测试推送失败', 'error');
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <div v-if="loading" class="bg-white rounded-2xl border border-slate-200 p-12 flex justify-center">
    <Loader2 class="w-6 h-6 text-indigo-600 animate-spin" />
  </div>

  <form v-else @submit.prevent="handleSave" class="space-y-5">
    <!-- 1. 功能选配开关 -->
    <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Sliders class="w-4 h-4 text-indigo-600" />
          <h3 class="text-sm sm:text-base font-bold text-slate-900">功能选配开关（随时开启 / 关闭）</h3>
        </div>
        <span class="text-xs text-slate-400">修改开关后点击底部「保存全部配置」立即生效</span>
      </div>

      <div class="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
        <div
          v-for="item in featureToggleDefs"
          :key="item.key"
          class="flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-slate-50/70 transition"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-sm font-semibold text-slate-800">{{ item.title }}</span>
              <span
                v-if="item.badge"
                class="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                :class="
                  item.badge === '推荐'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-indigo-50 text-indigo-700'
                "
              >
                {{ item.badge }}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5 leading-relaxed">{{ item.desc }}</p>
          </div>

          <button
            type="button"
            role="switch"
            :aria-checked="form[item.key] === '1'"
            @click="toggleFeature(item.key)"
            class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-1"
            :class="form[item.key] === '1' ? 'bg-indigo-600' : 'bg-slate-200'"
          >
            <span
              class="pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200"
              :class="form[item.key] === '1' ? 'translate-x-5' : 'translate-x-0'"
            />
          </button>
        </div>
      </div>
    </div>

    <!-- 2. 企业域名邮箱直发转发与自定义 CC 抄送配置（支持腾讯/阿里/飞书/Lark/任意 SMTP） -->
    <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Mail class="w-4 h-4 text-indigo-600" />
          <h3 class="text-sm sm:text-base font-bold text-slate-900">公司域名邮箱转发给业务员 & 自定义 CC 抄送</h3>
        </div>
        <span class="text-xs text-slate-400">支持腾讯企业邮 / 阿里企业邮 / 飞书 / Lark / 任意 SMTP</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label
          class="rounded-xl border p-3.5 cursor-pointer transition"
          :class="
            form.email_provider === 'smtp'
              ? 'border-indigo-500 bg-indigo-50/50 ring-1 ring-indigo-200'
              : 'border-slate-200 hover:bg-slate-50'
          "
        >
          <div class="flex items-center gap-2">
            <input v-model="form.email_provider" type="radio" value="smtp" class="text-indigo-600" />
            <span class="text-xs sm:text-sm font-bold text-slate-900">公司域名邮箱 SMTP 直发（推荐）</span>
          </div>
          <p class="text-[11px] text-slate-500 mt-1">
            自由配置腾讯、阿里、飞书/Lark 等任意企业邮箱 SMTP 参数（或留空直接复用 WordPress 站内已配好的 SMTP），零第三方发信服务。
          </p>
        </label>

        <label
          class="rounded-xl border p-3.5 cursor-pointer transition"
          :class="
            form.email_provider === 'mailto'
              ? 'border-indigo-500 bg-indigo-50/50 ring-1 ring-indigo-200'
              : 'border-slate-200 hover:bg-slate-50'
          "
        >
          <div class="flex items-center gap-2">
            <input v-model="form.email_provider" type="radio" value="mailto" class="text-indigo-600" />
            <span class="text-xs sm:text-sm font-bold text-slate-900">唤起本地邮箱客户端（零配置）</span>
          </div>
          <p class="text-[11px] text-slate-500 mt-1">
            不填密码：点转发自动打开 Foxmail / Outlook / 腾讯企业邮客户端并填好收件人、CC 抄送与完整正文。
          </p>
        </label>
      </div>

      <!-- 自定义企业邮箱 SMTP 详细配置 -->
      <div
        v-if="form.email_provider === 'smtp'"
        class="rounded-xl border border-indigo-100 bg-slate-50/70 p-4 space-y-3.5"
      >
        <div>
          <p class="text-xs font-semibold text-slate-700 mb-2">
            一键填入常用企业邮箱 SMTP 参数（也可直接在下方自由自定义）：
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="preset in SMTP_PRESETS"
              :key="preset.label"
              type="button"
              @click="applySmtpPreset(preset)"
              class="px-2.5 py-1 rounded-lg border text-xs font-medium transition"
              :class="
                form.email_smtp_host === preset.host
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700'
              "
            >
              {{ preset.label }}
            </button>
          </div>
        </div>

        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">
            WordPress 独立站地址（作为安全 SMTP 发信中继，需插件 v1.4.2+）
          </label>
          <input
            v-model="form.email_wp_site_url"
            type="url"
            placeholder="https://yourdomain.com"
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div class="sm:col-span-6">
            <label class="block text-xs font-semibold text-slate-700 mb-1">
              SMTP 服务器地址（留空则复用 WP 站内默认 SMTP）
            </label>
            <input
              v-model="form.email_smtp_host"
              type="text"
              placeholder="如 smtp.exmail.qq.com / smtp.qiye.aliyun.com"
              class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div class="sm:col-span-3">
            <label class="block text-xs font-semibold text-slate-700 mb-1">端口 (Port)</label>
            <input
              v-model="form.email_smtp_port"
              type="text"
              placeholder="465 或 587"
              class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div class="sm:col-span-3">
            <label class="block text-xs font-semibold text-slate-700 mb-1">加密方式</label>
            <select
              v-model="form.email_smtp_secure"
              class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="ssl">SSL (常用 465)</option>
              <option value="tls">STARTTLS (常用 587)</option>
              <option value="none">无加密</option>
            </select>
          </div>
        </div>

        <div v-if="form.email_smtp_host.trim()" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">
              SMTP 登录账号（通常即你的域名发件邮箱）
            </label>
            <input
              v-model="form.email_smtp_user"
              type="email"
              placeholder="sales@yourdomain.com"
              class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">
              SMTP 客户端授权码 / 密码
              <span v-if="form.email_smtp_pass_configured" class="text-emerald-600 font-normal ml-1">
                （已保存，留空保持不变）
              </span>
            </label>
            <input
              v-model="form.email_smtp_pass"
              type="password"
              autocomplete="new-password"
              :placeholder="
                form.email_smtp_pass_configured
                  ? '已加密保存，如需修改请重新输入'
                  : '腾讯/阿里/飞书企业邮请填客户端专用密码'
              "
              class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">
            我的发件人邮箱 (From Email)
          </label>
          <input
            v-model="form.email_from"
            type="email"
            placeholder="例如：sales@yourdomain.com"
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">
            发件人显示名称 (From Name)
          </label>
          <input
            v-model="form.email_from_name"
            type="text"
            placeholder="例如：你的英文名或公司名（留空则仅显示发件邮箱）"
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </div>

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">
          默认抄送邮箱 (CC) — 每次转发询盘给业务员时自动抄送给谁（支持多个邮箱，英文逗号分隔）
        </label>
        <input
          v-model="form.email_cc"
          type="text"
          placeholder="例如：boss@yourdomain.com, manager@yourdomain.com"
          class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <!-- 测试发送邮件 -->
      <div class="pt-2 border-t border-slate-100 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
        <input
          v-model="testEmailTo"
          type="email"
          placeholder="输入测试收件邮箱（留空则发给上方发件人邮箱）"
          class="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <button
          type="button"
          :disabled="testingEmail"
          @click="handleTestEmail"
          class="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold transition shrink-0"
        >
          <Loader2 v-if="testingEmail" class="w-3.5 h-3.5 animate-spin" />
          <Send v-else class="w-3.5 h-3.5" />
          <span>发送测试邮件</span>
        </button>
      </div>

      <div
        v-if="testEmailResult"
        class="rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2"
        :class="
          testEmailResult.ok
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
            : 'border-rose-200 bg-rose-50 text-rose-700'
        "
      >
        <CheckCircle2 v-if="testEmailResult.ok" class="w-4 h-4 text-emerald-600 shrink-0" />
        <XCircle v-else class="w-4 h-4 text-rose-500 shrink-0" />
        <span>
          {{
            testEmailResult.ok
              ? `测试发送成功！收件人：${testEmailResult.to.join(', ')}${testEmailResult.cc.length ? ` · 抄送 CC：${testEmailResult.cc.join(', ')}` : ''}`
              : testEmailResult.error || '发送失败'
          }}
        </span>
      </div>
    </div>

    <!-- 3. 消息推送配置 -->
    <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Bell class="w-4 h-4 text-indigo-600" />
          <h3 class="text-sm sm:text-base font-bold text-slate-900">飞书 & 企业微信 双端推送 Webhook</h3>
        </div>
        <button
          type="button"
          :disabled="testing"
          @click="handleTestPush"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition"
        >
          <Loader2 v-if="testing" class="w-3.5 h-3.5 animate-spin" />
          <Send v-else class="w-3.5 h-3.5" />
          <span>发送测试推送</span>
        </button>
      </div>

      <div class="space-y-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">
            飞书自定义机器人 Webhook URL
          </label>
          <input
            v-model="form.feishu_webhook"
            type="url"
            placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">
            企业微信自定义机器人 Webhook URL
          </label>
          <input
            v-model="form.wecom_webhook"
            type="url"
            placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </div>

      <div v-if="testResult" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
        <div
          class="rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2"
          :class="
            testResult.feishu.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          "
        >
          <CheckCircle2 v-if="testResult.feishu.ok" class="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <XCircle v-else class="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          <div>
            <p class="font-semibold">飞书机器人</p>
            <p class="mt-0.5">
              {{ testResult.feishu.ok ? '推送成功！' : testResult.feishu.error || '未配置或失败' }}
            </p>
          </div>
        </div>
        <div
          class="rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2"
          :class="
            testResult.wecom.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          "
        >
          <CheckCircle2 v-if="testResult.wecom.ok" class="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <XCircle v-else class="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          <div>
            <p class="font-semibold">企业微信机器人</p>
            <p class="mt-0.5">
              {{ testResult.wecom.ok ? '推送成功！' : testResult.wecom.error || '未配置或失败' }}
            </p>
          </div>
        </div>
      </div>
    </div>

    <!-- 3. WordPress 独立站对接配置 -->
    <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
      <div class="flex items-center gap-2">
        <KeyRound class="w-4 h-4 text-indigo-600" />
        <h3 class="text-sm sm:text-base font-bold text-slate-900">WordPress 独立站接入凭据</h3>
      </div>

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">
          CRM 接收接口 URL（填入 WordPress 插件配置页）
        </label>
        <div class="flex gap-2">
          <input
            :value="webhookEndpointUrl"
            readonly
            class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 text-sm font-mono"
          />
          <button
            type="button"
            @click="copyText(webhookEndpointUrl, '接口 URL')"
            class="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <Copy class="w-3.5 h-3.5" />
            复制
          </button>
        </div>
      </div>

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">
          API Secret 密钥（X-API-Secret 鉴权令牌）
        </label>
        <div class="flex flex-wrap sm:flex-nowrap gap-2">
          <input
            v-model="form.wp_api_secret"
            type="text"
            class="flex-1 min-w-[200px] px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            @click="generateRandomSecret"
            class="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <RefreshCw class="w-3.5 h-3.5" />
            随机生成
          </button>
          <button
            type="button"
            @click="copyText(form.wp_api_secret, 'API Secret')"
            class="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <Copy class="w-3.5 h-3.5" />
            复制
          </button>
        </div>
      </div>
    </div>

    <!-- 4. 过滤规则与安全设置 -->
    <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
      <div class="flex items-center gap-2">
        <ShieldAlert class="w-4 h-4 text-indigo-600" />
        <h3 class="text-sm sm:text-base font-bold text-slate-900">过滤规则与安全设置</h3>
      </div>

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">
          垃圾询盘黑名单关键词（英文逗号分隔，不区分大小写；联合检测姓名/邮箱/公司/正文）
        </label>
        <textarea
          v-model="form.spam_keywords"
          rows="3"
          class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">
          公共邮箱域名排除列表（支持通配如 hotmail.* / yahoo.* / outlook.* / live.*，系统已内置全球 50+ 免费邮箱）
        </label>
        <textarea
          v-model="form.public_email_domains"
          rows="2"
          class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <div class="pt-2 border-t border-slate-100">
        <label class="block text-xs font-semibold text-slate-700 mb-1">
          修改管理员登录密码（留空保持不变，至少 6 位，服务端采用 PBKDF2 加盐哈希存储）
        </label>
        <input
          v-model="form.new_admin_password"
          type="password"
          autocomplete="new-password"
          placeholder="输入新密码（可选）"
          class="w-full sm:max-w-sm px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <div class="pt-2 flex justify-end">
        <button
          type="submit"
          :disabled="saving"
          class="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-indigo-600/20 transition"
        >
          <Loader2 v-if="saving" class="w-4 h-4 animate-spin" />
          <Save v-else class="w-4 h-4" />
          <span>保存全部配置</span>
        </button>
      </div>
    </div>
  </form>
</template>
