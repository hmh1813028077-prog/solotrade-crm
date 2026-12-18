<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  X,
  Copy,
  Check,
  Building2,
  Mail,
  Phone,
  Globe,
  Clock,
  AlertTriangle,
  Loader2,
  Send,
  RotateCcw,
  Trash2,
  Pencil,
  Save,
  GitMerge,
  Ban,
  MessageCircle,
  MapPin,
  FileText,
  Megaphone,
  CalendarClock,
  Sparkles,
  ExternalLink,
} from 'lucide-vue-next';
import { api } from '@/api/client';
import type { CustomerRecord, InquiryRecord, RealtimeSearchItem, SalesRep } from '@/types/crm';
import {
  GRADE_OPTIONS,
  STAGE_OPTIONS,
  channelBadgeClass,
  channelLabel,
  copyToClipboard,
  formatAdsLabel,
  formatDateTime,
  getCountryMeta,
  isFollowUpDue,
  shortUrlPath,
  whatsappUrl,
} from '@/utils/format';

const props = defineProps<{
  customerId: number | null;
  reps: SalesRep[];
  showUtm?: boolean;
  autoCopyOnAssign?: boolean;
  showFollowUp?: boolean;
  showTemplates?: boolean;
  defaultEmailCc?: string;
  emailProvider?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'updated'): void;
  (e: 'switch-customer', id: number): void;
  (e: 'toast', message: string, type?: 'success' | 'error' | 'info'): void;
}>();

const loading = ref(false);
const customer = ref<CustomerRecord | null>(null);
const inquiries = ref<InquiryRecord[]>([]);
const forwardText = ref('');
const copied = ref(false);
const assigning = ref(false);

const editingProfile = ref(false);
const savingProfile = ref(false);
const editForm = reactive({
  name: '',
  email: '',
  phone_raw: '',
  company: '',
  country: '',
  notes: '',
});

const showMergePanel = ref(false);
const mergeQuery = ref('');
const mergeSearching = ref(false);
const mergeCandidates = ref<RealtimeSearchItem[]>([]);
const merging = ref(false);

const showSpamPanel = ref(false);
const blacklistKeyword = ref('');
const markingSpam = ref(false);

const showTemplatesPanel = ref(false);
const showEmailForwardPanel = ref(false);
const emailForwardForm = reactive({
  repId: '',
  toEmail: '',
  cc: '',
  extraNote: '',
});
const sendingEmail = ref(false);

const noteChannel = ref('WHATSAPP');
const noteContent = ref('');
const addingNote = ref(false);
const deletingCustomer = ref(false);
const deletingInquiryId = ref<number | null>(null);

const activeReps = computed(() => props.reps.filter((r) => r.is_active === 1));
const selectableReps = computed(() => {
  // 如果当前客户归属了一个已停用的业务员，保留其在下拉列表中可见
  const list = [...activeReps.value];
  if (
    customer.value?.assigned_rep_id &&
    !list.some((r) => r.id === customer.value?.assigned_rep_id)
  ) {
    const inactive = props.reps.find((r) => r.id === customer.value?.assigned_rep_id);
    if (inactive) list.push(inactive);
  }
  return list;
});

const waLink = computed(() => whatsappUrl(customer.value?.phone_clean || customer.value?.phone_raw));
const countryMeta = computed(() =>
  getCountryMeta(customer.value?.country, customer.value?.phone_raw)
);
const primaryInquiry = computed(
  () => inquiries.value.find((i) => i.is_spam === 0) ?? inquiries.value[0] ?? null
);
const adsSummary = computed(() => {
  const inq =
    inquiries.value.find((i) => i.utm_source || i.landing_url) ?? primaryInquiry.value;
  if (!inq) return null;
  return {
    channel: channelLabel(inq.source_channel),
    formName: inq.form_name,
    adsLabel: formatAdsLabel(inq.utm_source, inq.utm_campaign),
    landingUrl: inq.landing_url,
    sourceUrl: inq.source_url,
  };
});

const followUpIsDue = computed(() =>
  isFollowUpDue(customer.value?.next_follow_up_at, customer.value?.stage)
);

const quickTemplates = computed(() => {
  const firstName = (customer.value?.name || 'there').trim().split(/\s+/)[0] || 'there';
  return [
    {
      title: 'EN · 收到 RFQ 报价回复',
      text: `Hi ${firstName},\n\nThank you for your inquiry! We have received your requirements and our sales specialist will send you a detailed quotation & specifications shortly. Could you also share your destination port and target quantity so we can quote the best price?\n\nBest regards,`,
    },
    {
      title: 'EN · Catalog 目录跟进',
      text: `Hi ${firstName},\n\nThanks for requesting our product catalog! Did you receive the PDF smoothly? Please let me know which models or sizes you are most interested in — I'd be happy to share factory pricing and recent project photos.\n\nBest regards,`,
    },
    {
      title: 'ES · 西班牙语 Ads 破冰',
      text: `Hola ${firstName},\n\n¡Muchas gracias por contactarnos! Recibimos tu solicitud sobre nuestras casas contenedor expandibles. ¿Podrías indicarnos en qué ciudad/país la necesitas y cuántas unidades estás considerando para prepararte una cotización detallada?\n\nUn saludo cordial,`,
    },
    {
      title: 'WA · WhatsApp 简短破冰',
      text: `Hi ${firstName}, this is from our factory sales team regarding your website inquiry. Glad to connect on WhatsApp — how can I assist you today?`,
    },
  ];
});

async function loadDetail(id: number) {
  loading.value = true;
  try {
    const res = await api.getCustomerDetail(id);
    customer.value = res.customer;
    inquiries.value = res.inquiries;
    forwardText.value = res.forward_text;
    syncEditForm(res.customer);
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '加载客户详情失败', 'error');
    emit('close');
  } finally {
    loading.value = false;
  }
}

function syncEditForm(c: CustomerRecord) {
  editForm.name = c.name || '';
  editForm.email = c.email || '';
  editForm.phone_raw = c.phone_raw || '';
  editForm.company = c.company || '';
  editForm.country = c.country || '';
  editForm.notes = c.notes || '';
}

watch(
  () => props.customerId,
  (id) => {
    editingProfile.value = false;
    showMergePanel.value = false;
    showSpamPanel.value = false;
    showTemplatesPanel.value = false;
    showEmailForwardPanel.value = false;
    mergeQuery.value = '';
    mergeCandidates.value = [];
    if (id) {
      noteContent.value = '';
      loadDetail(id);
    } else {
      customer.value = null;
      inquiries.value = [];
    }
  },
  { immediate: true }
);

let mergeTimer: ReturnType<typeof setTimeout> | null = null;
watch(mergeQuery, (val) => {
  if (mergeTimer) clearTimeout(mergeTimer);
  const trimmed = val.trim();
  if (!trimmed) {
    mergeCandidates.value = [];
    return;
  }
  mergeSearching.value = true;
  mergeTimer = setTimeout(async () => {
    try {
      const res = await api.searchRealtime(trimmed);
      mergeCandidates.value = res.items.filter((i) => i.customer.id !== customer.value?.id);
    } catch {
      mergeCandidates.value = [];
    } finally {
      mergeSearching.value = false;
    }
  }, 280);
});

async function handleSaveProfile() {
  if (!customer.value) return;
  savingProfile.value = true;
  try {
    await api.updateCustomer(customer.value.id, {
      name: editForm.name,
      email: editForm.email,
      phone_raw: editForm.phone_raw,
      company: editForm.company,
      country: editForm.country,
      notes: editForm.notes,
    });
    editingProfile.value = false;
    await loadDetail(customer.value.id);
    emit('updated');
    emit('toast', '客户资料已保存，防撞单索引已自动更新', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '保存失败', 'error');
  } finally {
    savingProfile.value = false;
  }
}

async function handleQuickFieldChange(field: 'stage' | 'grade', value: string) {
  if (!customer.value) return;
  try {
    const res = await api.updateCustomer(customer.value.id, {
      [field]: value === '' ? null : value,
    });
    customer.value = res.customer;
    emit('updated');
    emit('toast', field === 'stage' ? '已更新跟进阶段' : '已更新线索分级', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '更新失败', 'error');
  }
}

async function handleSetFollowUp(dateStr: string | null) {
  if (!customer.value) return;
  try {
    const res = await api.updateCustomer(customer.value.id, {
      next_follow_up_at: dateStr,
    });
    customer.value = res.customer;
    emit('updated');
    emit('toast', dateStr ? `已设置下次跟进日期：${dateStr}` : '已清除跟进提醒', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '设置失败', 'error');
  }
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

async function handleRepDropdownChange(event: Event) {
  const raw = (event.target as HTMLSelectElement).value;
  const repId = raw === '' ? null : Number(raw);
  await handleAssign(repId);
}

async function handleAssign(repId: number | null) {
  if (!customer.value) return;
  assigning.value = true;
  try {
    const res = await api.assignCustomer(customer.value.id, repId);
    forwardText.value = res.forward_text;
    await loadDetail(customer.value.id);
    emit('updated');
    const emailTip = res.email_result
      ? res.email_result.ok
        ? `，已邮件转发至 ${res.email_result.to.join(', ')}`
        : `（自动发邮件失败：${res.email_result.error}）`
      : '';
    if (repId && props.autoCopyOnAssign) {
      await copyToClipboard(res.forward_text);
      emit('toast', `已归属给【${customer.value.assigned_rep_name}】并复制话术${emailTip}`, 'success');
    } else {
      emit(
        'toast',
        repId
          ? `已归属给【${customer.value.assigned_rep_name}】${emailTip}`
          : '已取消分配，移回待分配列表',
        'success'
      );
    }
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '分配失败', 'error');
  } finally {
    assigning.value = false;
  }
}

async function copyQuickValue(value: string, label: string) {
  const ok = await copyToClipboard(value);
  emit('toast', ok ? `已复制${label}` : '复制失败', ok ? 'success' : 'error');
}

function openEmailForwardPanel() {
  showEmailForwardPanel.value = !showEmailForwardPanel.value;
  if (showEmailForwardPanel.value && customer.value) {
    emailForwardForm.repId = customer.value.assigned_rep_id
      ? String(customer.value.assigned_rep_id)
      : '';
    emailForwardForm.toEmail = customer.value.assigned_rep_email || '';
    emailForwardForm.cc = props.defaultEmailCc || '';
    emailForwardForm.extraNote = '';
  }
}

function handleForwardRepChange(event: Event) {
  const val = (event.target as HTMLSelectElement).value;
  emailForwardForm.repId = val;
  const rep = props.reps.find((r) => String(r.id) === val);
  if (rep?.email) {
    emailForwardForm.toEmail = rep.email;
  }
}

async function handleSendForwardEmail() {
  if (!customer.value) return;
  if (!emailForwardForm.toEmail.trim() && !emailForwardForm.repId) {
    emit('toast', '请选择业务员或输入收件人邮箱', 'error');
    return;
  }
  sendingEmail.value = true;
  try {
    const res = await api.forwardCustomerEmail(customer.value.id, {
      rep_id: emailForwardForm.repId ? Number(emailForwardForm.repId) : null,
      to_email: emailForwardForm.toEmail.trim() || undefined,
      cc: emailForwardForm.cc.trim(),
      extra_note: emailForwardForm.extraNote.trim() || undefined,
    });
    if (res.result.provider === 'mailto' && res.result.mailto_url) {
      window.location.href = res.result.mailto_url;
      emit('toast', '已唤起本地邮箱客户端并填好收件人、CC 与完整询盘', 'info');
    } else {
      const ccInfo = res.result.cc.length > 0 ? `，并抄送 ${res.result.cc.join(', ')}` : '';
      emit('toast', `邮件已发送至 ${res.result.to.join(', ')}${ccInfo}`, 'success');
      showEmailForwardPanel.value = false;
    }
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '邮件转发失败', 'error');
  } finally {
    sendingEmail.value = false;
  }
}

async function handleCopyForward() {
  const ok = await copyToClipboard(forwardText.value);
  if (ok) {
    copied.value = true;
    emit('toast', '转发话术已复制到剪贴板', 'success');
    setTimeout(() => {
      copied.value = false;
    }, 2000);
  } else {
    emit('toast', '复制失败，请手动选中复制', 'error');
  }
}

async function handleMergeInto(target: CustomerRecord) {
  if (!customer.value) return;
  const targetName = target.name || target.email || target.phone_raw || `#${target.id}`;
  if (
    !window.confirm(
      `确定将当前客户 #${customer.value.id} 的所有询盘记录合并入【${targetName} (#${target.id})】并删除当前重复档案吗？`
    )
  ) {
    return;
  }
  merging.value = true;
  try {
    await api.mergeCustomers(customer.value.id, target.id);
    emit('toast', `已成功合并入【${targetName}】`, 'success');
    emit('updated');
    emit('switch-customer', target.id);
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '合并失败', 'error');
  } finally {
    merging.value = false;
  }
}

function openSpamPanel() {
  showSpamPanel.value = !showSpamPanel.value;
  if (showSpamPanel.value && customer.value) {
    blacklistKeyword.value = customer.value.email_domain || '';
  }
}

async function handleMarkSpam() {
  if (!customer.value) return;
  markingSpam.value = true;
  try {
    const res = await api.markCustomerSpam(customer.value.id, blacklistKeyword.value.trim());
    emit(
      'toast',
      res.added_keyword
        ? `已移入垃圾箱，并将「${res.added_keyword}」加入自动黑名单`
        : '已将此客户移入垃圾箱',
      'success'
    );
    emit('updated');
    emit('close');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '操作失败', 'error');
  } finally {
    markingSpam.value = false;
  }
}

async function handleAddInquiry() {
  if (!customer.value || !noteContent.value.trim()) return;
  addingNote.value = true;
  try {
    const res = await api.createManualLead({
      customer_id: customer.value.id,
      source_channel: noteChannel.value,
      content: noteContent.value.trim(),
    });
    noteContent.value = '';
    forwardText.value = res.forward_text;
    await loadDetail(customer.value.id);
    emit('updated');
    emit('toast', '已追加新询盘记录到时间轴', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '追加失败', 'error');
  } finally {
    addingNote.value = false;
  }
}

async function handleRestoreSpam(inquiryId: number) {
  if (!customer.value) return;
  try {
    await api.restoreInquiry(inquiryId);
    await loadDetail(customer.value.id);
    emit('updated');
    emit('toast', '已从垃圾箱恢复为正常询盘', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '恢复失败', 'error');
  }
}

async function handleDeleteCustomer() {
  if (!customer.value) return;
  const label =
    customer.value.name || customer.value.email || customer.value.phone_raw || `#${customer.value.id}`;
  if (!window.confirm(`确定永久删除客户【${label}】及其名下全部询盘记录吗？此操作不可撤销。`)) {
    return;
  }
  deletingCustomer.value = true;
  try {
    await api.deleteCustomer(customer.value.id);
    emit('toast', `已删除客户【${label}】`, 'success');
    emit('updated');
    emit('close');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '删除失败', 'error');
  } finally {
    deletingCustomer.value = false;
  }
}

async function handleDeleteInquiry(inquiryId: number) {
  if (!customer.value) return;
  const isLast = inquiries.value.length <= 1;
  const confirmMsg = isLast
    ? '这是该客户名下最后一条询盘，删除后将同时清理该空客户档案，确定删除吗？'
    : '确定删除这条询盘记录吗？此操作不可撤销。';
  if (!window.confirm(confirmMsg)) return;

  deletingInquiryId.value = inquiryId;
  try {
    const res = await api.deleteInquiry(inquiryId);
    emit(
      'toast',
      res.deleted_customer ? '已删除询盘并清理空客户档案' : '已删除该条询盘记录',
      'success'
    );
    emit('updated');
    if (res.deleted_customer) {
      emit('close');
    } else {
      await loadDetail(customer.value.id);
    }
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '删除询盘失败', 'error');
  } finally {
    deletingInquiryId.value = null;
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="customerId !== null" class="fixed inset-0 z-50 flex justify-end">
      <div
        class="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] transition-opacity"
        @click="emit('close')"
      />

      <aside class="relative z-10 w-full max-w-xl bg-white h-full shadow-2xl flex flex-col overflow-hidden">
        <!-- 顶部信息头（头像 + 国家/当地时间 + 快捷编辑删除） -->
        <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-slate-50 to-white">
          <div class="flex items-center gap-3 min-w-0">
            <div
              class="w-10 h-10 rounded-xl bg-indigo-600 text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-sm"
            >
              {{ (customer?.name || '#').trim().slice(0, 2).toUpperCase() }}
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h3 class="text-base sm:text-lg font-bold text-slate-900 truncate">
                  {{ customer?.name || '客户档案详情' }}
                </h3>
                <span v-if="customer" class="text-[11px] font-mono text-slate-400 shrink-0">
                  #{{ customer.id }}
                </span>
              </div>
              <div v-if="customer" class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                <span v-if="customer.country || countryMeta.flag">
                  {{ countryMeta.flag }} {{ customer.country || '国际客户' }}
                </span>
                <span
                  v-if="countryMeta.localTime"
                  class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium"
                  :class="
                    countryMeta.isWorkHour
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  "
                  title="客户所在时区当前时间"
                >
                  当地 {{ countryMeta.localTime }}
                  {{ countryMeta.isWorkHour ? '· 可联系' : '· 非工作时段' }}
                </span>
                <span class="text-slate-400">建档 {{ formatDateTime(customer.created_at).slice(0, 10) }}</span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              v-if="customer"
              type="button"
              @click="
                editingProfile = !editingProfile;
                if (customer) syncEditForm(customer);
              "
              class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700 text-xs font-semibold transition"
            >
              <Pencil class="w-3.5 h-3.5" />
              <span>{{ editingProfile ? '取消' : '编辑' }}</span>
            </button>
            <button
              v-if="customer"
              type="button"
              :disabled="deletingCustomer"
              @click="handleDeleteCustomer"
              class="p-2 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-50 transition"
              title="永久删除此客户及其全部询盘"
            >
              <Loader2 v-if="deletingCustomer" class="w-4 h-4 animate-spin" />
              <Trash2 v-else class="w-4 h-4" />
            </button>
            <button
              type="button"
              @click="emit('close')"
              class="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition"
            >
              <X class="w-5 h-5" />
            </button>
          </div>
        </div>

        <!-- Body -->
        <div v-if="loading && !customer" class="flex-1 flex items-center justify-center">
          <Loader2 class="w-7 h-7 text-indigo-600 animate-spin" />
        </div>

        <div v-else-if="customer" class="flex-1 overflow-y-auto p-5 space-y-4">
          <!-- 核心资料与 3 列统一属性下拉卡片 -->
          <div class="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <!-- 联系信息（编辑态 / 查看态） -->
            <div class="p-4 bg-slate-50/60 border-b border-slate-100">
              <form v-if="editingProfile" @submit.prevent="handleSaveProfile" class="space-y-2.5">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-semibold text-slate-500 mb-1">客户姓名</label>
                    <input
                      v-model="editForm.name"
                      type="text"
                      class="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label class="block text-[11px] font-semibold text-slate-500 mb-1">公司名称</label>
                    <input
                      v-model="editForm.company"
                      type="text"
                      class="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label class="block text-[11px] font-semibold text-slate-500 mb-1">邮箱</label>
                    <input
                      v-model="editForm.email"
                      type="email"
                      class="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label class="block text-[11px] font-semibold text-slate-500 mb-1">电话 / WhatsApp</label>
                    <input
                      v-model="editForm.phone_raw"
                      type="text"
                      class="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div class="sm:col-span-2">
                    <label class="block text-[11px] font-semibold text-slate-500 mb-1">国家 / 地区</label>
                    <input
                      v-model="editForm.country"
                      type="text"
                      placeholder="留空时将根据手机号国际区号自动识别"
                      class="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div class="sm:col-span-2">
                    <label class="block text-[11px] font-semibold text-slate-500 mb-1">管理员内部备注</label>
                    <textarea
                      v-model="editForm.notes"
                      rows="2"
                      placeholder="例如：老客户介绍 / 目标价 / 需要西班牙语资料..."
                      class="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
                <div class="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    @click="editingProfile = false"
                    class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-100"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    :disabled="savingProfile"
                    class="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    <Loader2 v-if="savingProfile" class="w-3.5 h-3.5 animate-spin" />
                    <Save v-else class="w-3.5 h-3.5" />
                    <span>保存资料</span>
                  </button>
                </div>
              </form>

              <div v-else class="space-y-2 text-sm">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <!-- 邮箱行 -->
                  <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200/80 min-w-0">
                    <div class="flex items-center gap-2 min-w-0">
                      <Mail class="w-4 h-4 text-slate-400 shrink-0" />
                      <a
                        v-if="customer.email"
                        :href="`mailto:${customer.email}`"
                        class="truncate text-indigo-700 hover:underline text-xs sm:text-sm font-medium"
                      >
                        {{ customer.email }}
                      </a>
                      <span v-else class="text-xs text-slate-400">未留邮箱</span>
                    </div>
                    <button
                      v-if="customer.email"
                      type="button"
                      @click="copyQuickValue(customer.email, '邮箱')"
                      class="p-1 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 shrink-0"
                      title="复制邮箱"
                    >
                      <Copy class="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <!-- 电话/WA行 -->
                  <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200/80 min-w-0">
                    <div class="flex items-center gap-2 min-w-0">
                      <Phone class="w-4 h-4 text-slate-400 shrink-0" />
                      <span class="font-mono truncate text-xs sm:text-sm text-slate-800">
                        {{ customer.phone_raw || '未留号码' }}
                      </span>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                      <button
                        v-if="customer.phone_raw"
                        type="button"
                        @click="copyQuickValue(customer.phone_raw, '电话')"
                        class="p-1 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
                        title="复制号码"
                      >
                        <Copy class="w-3.5 h-3.5" />
                      </button>
                      <a
                        v-if="waLink"
                        :href="waLink"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 hover:bg-emerald-200 text-[11px] font-semibold"
                        title="打开 WhatsApp 聊天"
                      >
                        <MessageCircle class="w-3 h-3" />
                        WA
                      </a>
                    </div>
                  </div>
                </div>

                <!-- 公司 / 企业域名 / 国家补充 -->
                <div
                  v-if="customer.company || customer.email_domain || customer.country"
                  class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 px-1 pt-0.5"
                >
                  <span v-if="customer.company" class="inline-flex items-center gap-1">
                    <Building2 class="w-3.5 h-3.5 text-slate-400" />
                    {{ customer.company }}
                  </span>
                  <span v-if="customer.country" class="inline-flex items-center gap-1">
                    <MapPin class="w-3.5 h-3.5 text-slate-400" />
                    {{ customer.country }}
                  </span>
                  <span v-if="customer.email_domain" class="inline-flex items-center gap-1 text-indigo-600">
                    <Globe class="w-3.5 h-3.5" />
                    企业域名 @{{ customer.email_domain }}
                  </span>
                </div>

                <!-- 内部备注 -->
                <div
                  v-if="customer.notes"
                  class="rounded-xl bg-amber-50/80 border border-amber-200/70 px-3 py-2 text-xs text-amber-950 whitespace-pre-wrap"
                >
                  <span class="font-semibold">内部备注：</span>{{ customer.notes }}
                </div>
              </div>
            </div>

            <!-- 客户来源归因条（广告渠道 + 精确落地页 + 表单来源） -->
            <div
              v-if="adsSummary"
              class="px-4 py-2.5 bg-violet-50/50 border-b border-slate-100 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs"
            >
              <span class="font-semibold text-slate-600 inline-flex items-center gap-1">
                <Megaphone class="w-3.5 h-3.5 text-violet-600" />
                来源归因：
              </span>
              <span
                v-if="showUtm && adsSummary.adsLabel"
                class="inline-flex items-center px-2 py-0.5 rounded-md bg-violet-600 text-white font-semibold text-[11px]"
              >
                {{ adsSummary.adsLabel }}
              </span>
              <span
                v-else
                class="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-200/80 text-slate-700 font-medium text-[11px]"
              >
                {{ adsSummary.channel }}
              </span>
              <span v-if="adsSummary.formName" class="text-slate-600">
                {{ adsSummary.formName }}
              </span>
              <a
                v-if="adsSummary.landingUrl || adsSummary.sourceUrl"
                :href="(adsSummary.landingUrl || adsSummary.sourceUrl)!"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-indigo-700 hover:underline font-mono truncate max-w-[260px]"
                :title="(adsSummary.landingUrl || adsSummary.sourceUrl)!"
              >
                <span>落地页 {{ shortUrlPath(adsSummary.landingUrl || adsSummary.sourceUrl) }}</span>
                <ExternalLink class="w-3 h-3 shrink-0" />
              </a>
            </div>

            <!-- 一行 3 列统一属性下拉：跟进阶段 | 线索分级（手动，无强制默认） | 归属业务员 -->
            <div class="p-4 space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">跟进阶段</label>
                  <select
                    :value="customer.stage || 'NEW'"
                    @change="handleQuickFieldChange('stage', ($event.target as HTMLSelectElement).value)"
                    class="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
                  >
                    <option v-for="s in STAGE_OPTIONS" :key="s.value" :value="s.value">
                      {{ s.label }}
                    </option>
                  </select>
                </div>

                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">线索分级（手动）</label>
                  <select
                    :value="customer.grade || ''"
                    @change="handleQuickFieldChange('grade', ($event.target as HTMLSelectElement).value)"
                    class="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
                  >
                    <option v-for="g in GRADE_OPTIONS" :key="g.value" :value="g.value">
                      {{ g.label }}
                    </option>
                  </select>
                </div>

                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">归属业务员</label>
                  <select
                    :value="customer.assigned_rep_id ? String(customer.assigned_rep_id) : ''"
                    :disabled="assigning"
                    @change="handleRepDropdownChange"
                    class="w-full px-2.5 py-2 rounded-xl border text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
                    :class="
                      customer.assigned_rep_id
                        ? 'border-indigo-300 bg-indigo-50/70 text-indigo-800'
                        : 'border-rose-200 bg-rose-50/50 text-rose-700'
                    "
                  >
                    <option value="">待分配（未归属）</option>
                    <option v-for="rep in selectableReps" :key="rep.id" :value="String(rep.id)">
                      {{ rep.name }} (本周{{ rep.week_assigned_count ?? 0 }}){{ rep.is_active ? '' : ' [停用]' }}
                    </option>
                  </select>
                </div>
              </div>

              <!-- 下次跟进日期提醒（选配开关） -->
              <div
                v-if="showFollowUp"
                class="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 text-xs"
              >
                <div class="flex items-center gap-1.5">
                  <CalendarClock
                    class="w-4 h-4"
                    :class="followUpIsDue ? 'text-rose-500' : 'text-slate-400'"
                  />
                  <span class="font-medium text-slate-600">下次跟进：</span>
                  <input
                    type="date"
                    :value="customer.next_follow_up_at || ''"
                    @change="handleSetFollowUp(($event.target as HTMLInputElement).value || null)"
                    class="px-2 py-1 rounded-lg border text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    :class="
                      followUpIsDue
                        ? 'border-rose-300 bg-rose-50 text-rose-700 font-semibold'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    "
                  />
                </div>
                <div class="flex items-center gap-1">
                  <button
                    type="button"
                    @click="handleSetFollowUp(addDaysIso(1))"
                    class="px-2 py-1 rounded-md bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 font-medium"
                  >
                    明天
                  </button>
                  <button
                    type="button"
                    @click="handleSetFollowUp(addDaysIso(3))"
                    class="px-2 py-1 rounded-md bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 font-medium"
                  >
                    3天后
                  </button>
                  <button
                    type="button"
                    @click="handleSetFollowUp(addDaysIso(7))"
                    class="px-2 py-1 rounded-md bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 font-medium"
                  >
                    下周
                  </button>
                  <button
                    v-if="customer.next_follow_up_at"
                    type="button"
                    @click="handleSetFollowUp(null)"
                    class="px-2 py-1 rounded-md text-slate-400 hover:text-rose-600"
                  >
                    清除
                  </button>
                </div>
              </div>

              <!-- 轻量整理工具条 -->
              <div class="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100">
                <button
                  v-if="showTemplates"
                  type="button"
                  @click="
                    showTemplatesPanel = !showTemplatesPanel;
                    showMergePanel = false;
                    showSpamPanel = false;
                  "
                  class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition"
                  :class="
                    showTemplatesPanel
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 bg-white hover:border-indigo-300 text-slate-700'
                  "
                >
                  <Sparkles class="w-3.5 h-3.5 text-indigo-600" />
                  <span>快捷回盘模板</span>
                </button>
                <button
                  type="button"
                  @click="
                    showMergePanel = !showMergePanel;
                    showSpamPanel = false;
                    showTemplatesPanel = false;
                  "
                  class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition"
                  :class="
                    showMergePanel
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 bg-white hover:border-indigo-300 text-slate-700'
                  "
                >
                  <GitMerge class="w-3.5 h-3.5 text-indigo-600" />
                  <span>合并重复客户</span>
                </button>
                <button
                  type="button"
                  @click="
                    openSpamPanel();
                    showMergePanel = false;
                    showTemplatesPanel = false;
                  "
                  class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition"
                  :class="
                    showSpamPanel
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : 'border-slate-200 bg-white hover:border-amber-300 text-slate-700'
                  "
                >
                  <Ban class="w-3.5 h-3.5 text-amber-600" />
                  <span>标为垃圾拉黑</span>
                </button>
              </div>

              <!-- 快捷外贸英文/西语回盘模板 -->
              <div v-if="showTemplatesPanel" class="rounded-xl bg-slate-50 border border-indigo-200 p-3 space-y-2">
                <p class="text-xs font-semibold text-indigo-900">点击一键复制带客户姓名的初次回盘模板：</p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    v-for="tpl in quickTemplates"
                    :key="tpl.title"
                    type="button"
                    @click="copyQuickValue(tpl.text, tpl.title)"
                    class="text-left p-2.5 rounded-lg bg-white border border-slate-200 hover:border-indigo-400 hover:shadow-sm transition"
                  >
                    <div class="flex items-center justify-between text-xs font-semibold text-slate-800 mb-1">
                      <span>{{ tpl.title }}</span>
                      <Copy class="w-3 h-3 text-indigo-500" />
                    </div>
                    <p class="text-[11px] text-slate-500 line-clamp-2">{{ tpl.text }}</p>
                  </button>
                </div>
              </div>

              <!-- 合并档案子面板 -->
              <div v-if="showMergePanel" class="rounded-xl bg-slate-50 border border-indigo-200 p-3 space-y-2">
                <p class="text-xs font-semibold text-indigo-900">
                  搜索目标主客户（将当前客户 #{{ customer.id }} 的询盘合并过去）：
                </p>
                <input
                  v-model="mergeQuery"
                  type="text"
                  placeholder="输入目标客户姓名、邮箱、手机号或公司名..."
                  class="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <div v-if="mergeSearching" class="text-xs text-slate-400 py-1">搜索中...</div>
                <div v-else-if="mergeCandidates.length > 0" class="divide-y divide-slate-200/70 max-h-40 overflow-y-auto">
                  <div
                    v-for="cand in mergeCandidates"
                    :key="cand.customer.id"
                    class="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div class="min-w-0">
                      <span class="font-semibold text-slate-800">{{ cand.customer.name || '未填姓名' }}</span>
                      <span class="text-slate-400 ml-1">#{{ cand.customer.id }}</span>
                      <div class="text-[11px] text-slate-500 truncate">
                        {{ cand.customer.email || cand.customer.phone_raw || cand.customer.company }}
                      </div>
                    </div>
                    <button
                      type="button"
                      :disabled="merging"
                      @click="handleMergeInto(cand.customer)"
                      class="shrink-0 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                    >
                      合并至此
                    </button>
                  </div>
                </div>
                <p v-else-if="mergeQuery.trim()" class="text-xs text-slate-400">未找到其他匹配客户</p>
              </div>

              <!-- 一键标为垃圾子面板 -->
              <div v-if="showSpamPanel" class="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
                <p class="text-xs font-semibold text-amber-900">
                  移入垃圾箱，并可选将该发件域名或特征词加入自动黑名单：
                </p>
                <div class="flex gap-2">
                  <input
                    v-model="blacklistKeyword"
                    type="text"
                    placeholder="选填：如 spamagency.io 或 特征垃圾词"
                    class="flex-1 px-2.5 py-1.5 rounded-lg border border-amber-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <button
                    type="button"
                    :disabled="markingSpam"
                    @click="handleMarkSpam"
                    class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0"
                  >
                    确认标为垃圾
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- 一键复制转发话术 + 直接邮件转发给业务员 -->
          <div class="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-semibold text-indigo-900">
                📋 转发给业务员（复制话术 / 邮件直发）
              </span>
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  @click="openEmailForwardPanel"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition"
                >
                  <Mail class="w-3.5 h-3.5" />
                  <span>{{ showEmailForwardPanel ? '收起邮件面板' : '邮件转发给业务员' }}</span>
                </button>
                <button
                  type="button"
                  @click="handleCopyForward"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition"
                >
                  <Check v-if="copied" class="w-3.5 h-3.5" />
                  <Copy v-else class="w-3.5 h-3.5" />
                  <span>{{ copied ? '已复制' : '一键复制话术' }}</span>
                </button>
              </div>
            </div>

            <!-- 邮件转发面板（支持选择业务员、确认/微调 CC 抄送与批注） -->
            <form
              v-if="showEmailForwardPanel"
              @submit.prevent="handleSendForwardEmail"
              class="rounded-xl bg-white border border-emerald-200 p-3.5 space-y-2.5 text-xs"
            >
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">选择收件业务员</label>
                  <select
                    :value="emailForwardForm.repId"
                    @change="handleForwardRepChange"
                    class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">手动输入下方收件邮箱</option>
                    <option v-for="rep in selectableReps" :key="rep.id" :value="String(rep.id)">
                      {{ rep.name }}{{ rep.email ? ` (${rep.email})` : ' [未填邮箱]' }}
                    </option>
                  </select>
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">收件人 Email (To)</label>
                  <input
                    v-model="emailForwardForm.toEmail"
                    type="email"
                    placeholder="业务员邮箱，如 vicky@company.com"
                    class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                  抄送邮箱 (CC，默认带出「系统设置」配置，可本次临时修改，逗号分隔)
                </label>
                <input
                  v-model="emailForwardForm.cc"
                  type="text"
                  placeholder="boss@company.com, manager@company.com"
                  class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">管理员补充批注（选填）</label>
                <input
                  v-model="emailForwardForm.extraNote"
                  type="text"
                  placeholder="例如：该客户来自西班牙谷歌广告，请优先发西语报价单"
                  class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div class="flex items-center justify-between gap-2 pt-1">
                <span class="text-[11px] text-slate-400">
                  当前通道：{{
                    emailProvider === 'smtp' || emailProvider === 'wp_relay'
                      ? '公司域名邮箱 SMTP 直发'
                      : '唤起本地邮箱客户端'
                  }}
                </span>
                <button
                  type="submit"
                  :disabled="sendingEmail"
                  class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold transition"
                >
                  <Loader2 v-if="sendingEmail" class="w-3.5 h-3.5 animate-spin" />
                  <Send v-else class="w-3.5 h-3.5" />
                  <span>{{ emailProvider === 'mailto' ? '打开邮箱发送' : '立即发送邮件' }}</span>
                </button>
              </div>
            </form>

            <pre
              class="whitespace-pre-wrap break-words text-xs font-mono text-slate-800 bg-white rounded-xl p-3 border border-indigo-100 leading-relaxed select-all"
            >{{ forwardText }}</pre>
          </div>

          <!-- 快速追加沟通/询盘记录 -->
          <form @submit.prevent="handleAddInquiry" class="rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-slate-700">追加新的询盘/跟进记录</span>
              <select
                v-model="noteChannel"
                class="text-xs rounded-lg border border-slate-200 px-2 py-1 bg-slate-50 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="WHATSAPP">WhatsApp</option>
                <option value="EMAIL">邮件</option>
                <option value="WP_FORM">独立站表单</option>
              </select>
            </div>
            <div class="flex gap-2">
              <input
                v-model="noteContent"
                type="text"
                placeholder="记录本次跟进或二次询盘内容..."
                class="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                :disabled="addingNote || !noteContent.trim()"
                class="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold transition"
              >
                <Loader2 v-if="addingNote" class="w-3.5 h-3.5 animate-spin" />
                <Send v-else class="w-3.5 h-3.5" />
                <span>追加</span>
              </button>
            </div>
          </form>

          <!-- 历史询盘时间轴 -->
          <div>
            <div class="flex items-center justify-between mb-3">
              <h4 class="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Clock class="w-4 h-4 text-slate-400" />
                <span>历史询盘时间轴 ({{ inquiries.length }})</span>
              </h4>
            </div>

            <div class="relative pl-5 border-l-2 border-slate-200 space-y-3.5">
              <div v-for="inq in inquiries" :key="inq.id" class="relative">
                <span
                  class="absolute -left-[25px] top-2 w-3 h-3 rounded-full ring-4 ring-white"
                  :class="
                    inq.is_spam
                      ? 'bg-slate-400'
                      : inq.is_duplicate
                        ? 'bg-amber-500'
                        : 'bg-indigo-600'
                  "
                />

                <div
                  class="rounded-xl border p-3.5 text-sm space-y-2"
                  :class="
                    inq.is_spam
                      ? 'border-slate-200 bg-slate-50 opacity-80'
                      : inq.is_duplicate
                        ? 'border-amber-200 bg-amber-50/30'
                        : 'border-slate-200 bg-white'
                  "
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span
                        class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ring-1 ring-inset"
                        :class="channelBadgeClass(inq.source_channel)"
                      >
                        {{ channelLabel(inq.source_channel) }}
                      </span>
                      <span
                        v-if="inq.form_name"
                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-700"
                      >
                        <FileText class="w-3 h-3 text-slate-400" />
                        {{ inq.form_name }}
                      </span>
                      <span
                        v-if="showUtm && inq.utm_source"
                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-violet-100 text-violet-800"
                      >
                        <Megaphone class="w-3 h-3" />
                        {{ formatAdsLabel(inq.utm_source, inq.utm_campaign) }}
                      </span>
                      <span
                        v-if="inq.is_duplicate"
                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800"
                      >
                        <AlertTriangle class="w-3 h-3" />
                        {{ inq.match_reason || '重复/关联询盘' }}
                      </span>
                      <span
                        v-if="inq.is_spam"
                        class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-slate-200 text-slate-700"
                      >
                        已标为垃圾
                      </span>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="text-xs text-slate-400 font-mono">
                        {{ formatDateTime(inq.created_at) }}
                      </span>
                      <button
                        type="button"
                        :disabled="deletingInquiryId === inq.id"
                        @click="handleDeleteInquiry(inq.id)"
                        class="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-50 transition"
                        title="删除此条询盘"
                      >
                        <Loader2 v-if="deletingInquiryId === inq.id" class="w-3.5 h-3.5 animate-spin" />
                        <Trash2 v-else class="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <p class="text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                    {{ inq.content || '（无询盘文本内容）' }}
                  </p>

                  <div
                    v-if="inq.landing_url || inq.source_url || inq.is_spam"
                    class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-xs text-slate-500"
                  >
                    <div class="space-y-0.5 min-w-0">
                      <div v-if="inq.landing_url" class="truncate">
                        <span class="font-semibold text-violet-700">广告落地页：</span>
                        <a
                          :href="inq.landing_url"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-indigo-600 hover:underline break-all"
                        >
                          {{ inq.landing_url }}
                        </a>
                      </div>
                      <div v-if="inq.source_url && inq.source_url !== inq.landing_url" class="truncate">
                        <span class="text-slate-400">提交页面：</span>
                        <a
                          :href="inq.source_url"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-indigo-600 hover:underline break-all"
                        >
                          {{ inq.source_url }}
                        </a>
                      </div>
                    </div>
                    <button
                      v-if="inq.is_spam"
                      type="button"
                      @click="handleRestoreSpam(inq.id)"
                      class="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 hover:border-indigo-300 text-indigo-700 font-medium shrink-0"
                    >
                      <RotateCcw class="w-3 h-3" />
                      <span>移出垃圾箱</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  </Teleport>
</template>
