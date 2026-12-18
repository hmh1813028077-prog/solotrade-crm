<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  ShieldCheck,
  Inbox,
  Users,
  Settings,
  UserCog,
  BarChart3,
  RefreshCw,
  LogOut,
  Search,
  Trash2,
  AlertTriangle,
  ExternalLink,
  Mail,
  Phone,
  Building2,
  Clock,
  Loader2,
  RotateCcw,
  Download,
  MessageCircle,
  FileText,
  Megaphone,
  Ban,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  CalendarClock,
} from 'lucide-vue-next';
import { api, clearStoredToken, getStoredToken, setOnUnauthorized } from '@/api/client';
import type {
  DashboardStats,
  FeatureFlags,
  LeadCounts,
  LeadListItem,
  PaginationInfo,
  SalesRep,
  SystemSettings,
} from '@/types/crm';
import {
  GRADE_OPTIONS,
  STAGE_OPTIONS,
  channelBadgeClass,
  channelLabel,
  copyToClipboard,
  formatAdsLabel,
  formatRelativeTime,
  getCountryMeta,
  getSlaLevel,
  gradeBadgeClass,
  gradeLabel,
  isFollowUpDue,
  shortUrlPath,
  stageBadgeClass,
  stageLabel,
  whatsappUrl,
} from '@/utils/format';
import LoginView from '@/components/LoginView.vue';
import QuickCheckBox from '@/components/QuickCheckBox.vue';
import CustomerDrawer from '@/components/CustomerDrawer.vue';
import RepsPanel from '@/components/RepsPanel.vue';
import SettingsPanel from '@/components/SettingsPanel.vue';
import AnalyticsBackupPanel from '@/components/AnalyticsBackupPanel.vue';

type ActiveTab = 'unassigned' | 'all' | 'analytics' | 'reps' | 'settings';

const isAuthenticated = ref(Boolean(getStoredToken()));
const activeTab = ref<ActiveTab>('unassigned');
const showSpamOnly = ref(false);
const showDueFollowUpOnly = ref(false);

const reps = ref<SalesRep[]>([]);
const leads = ref<LeadListItem[]>([]);
const counts = ref<LeadCounts>({ unassigned: 0, all: 0, spam: 0 });
const pagination = ref<PaginationInfo>({ page: 1, page_size: 30, total: 0, total_pages: 1 });
const stats = ref<DashboardStats>({
  today_leads: 0,
  week_leads: 0,
  week_duplicates: 0,
  unassigned_count: 0,
  due_followups: 0,
  rep_week_counts: {},
});
const featureFlags = reactive<FeatureFlags>({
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
});
const emailConfig = reactive({
  provider: 'mailto',
  cc: '',
});

const loadingLeads = ref(false);
const exportingCsv = ref(false);
const assigningCustomerId = ref<number | null>(null);
const deletingCustomerId = ref<number | null>(null);
const clearingSpam = ref(false);
const selectedCustomerId = ref<number | null>(null);
const highlightedCustomerId = ref<number | null>(null);

const selectedIds = ref<number[]>([]);
const batchBusy = ref(false);
const batchAssignRepId = ref('');

const filters = reactive({
  rep_id: '',
  channel: '',
  stage: '',
  grade: '',
  date_range: 'all',
  q: '',
  page: 1,
});

const toast = reactive<{
  visible: boolean;
  message: string;
  type: 'success' | 'error' | 'info';
}>({
  visible: false,
  message: '',
  type: 'success',
});
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showToast(message: string, type: 'success' | 'error' | 'info' = 'success') {
  toast.message = message;
  toast.type = type;
  toast.visible = true;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.visible = false;
  }, 3200);
}

const activeReps = computed(() => reps.value.filter((r) => r.is_active === 1));
const showUtm = computed(() => featureFlags.feature_utm_tracking === '1');
const showSla = computed(() => featureFlags.feature_sla_alert === '1');
const autoCopyOnAssign = computed(() => featureFlags.feature_auto_copy_on_assign === '1');
const showFollowUp = computed(() => featureFlags.feature_follow_up_reminder === '1');
const showTemplates = computed(() => featureFlags.feature_quick_templates === '1');

const allSelectedOnPage = computed(
  () => leads.value.length > 0 && leads.value.every((l) => selectedIds.value.includes(l.id))
);

function toggleSelectAll() {
  if (allSelectedOnPage.value) {
    selectedIds.value = [];
  } else {
    selectedIds.value = leads.value.map((l) => l.id);
  }
}

function toggleSelectOne(id: number) {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter((x) => x !== id);
  } else {
    selectedIds.value = [...selectedIds.value, id];
  }
}

setOnUnauthorized(() => {
  isAuthenticated.value = false;
  showToast('登录已过期，请重新登录', 'error');
});

async function loadFeatureFlags() {
  try {
    const res = await api.getSettings();
    applySettingsFlags(res.settings);
  } catch {
    // fallback defaults
  }
}

function applySettingsFlags(s: SystemSettings) {
  featureFlags.feature_notify_on_assign = s.feature_notify_on_assign;
  featureFlags.feature_mention_rep = s.feature_mention_rep;
  featureFlags.feature_auto_copy_on_assign = s.feature_auto_copy_on_assign;
  featureFlags.feature_company_weak_match = s.feature_company_weak_match;
  featureFlags.feature_dedup_60s_guard = s.feature_dedup_60s_guard;
  featureFlags.feature_utm_tracking = s.feature_utm_tracking;
  featureFlags.feature_sla_alert = s.feature_sla_alert;
  featureFlags.feature_follow_up_reminder = s.feature_follow_up_reminder;
  featureFlags.feature_quick_templates = s.feature_quick_templates;
  featureFlags.feature_email_on_assign = s.feature_email_on_assign;
  featureFlags.feature_email_on_duplicate = s.feature_email_on_duplicate;
  emailConfig.provider = s.email_provider || 'mailto';
  emailConfig.cc = s.email_cc || '';
}

async function loadStats() {
  try {
    const res = await api.getStats();
    stats.value = res.stats;
  } catch {
    // non-fatal
  }
}

async function loadReps() {
  try {
    const res = await api.getReps();
    reps.value = res.items;
  } catch (err) {
    showToast(err instanceof Error ? err.message : '加载业务员失败', 'error');
  }
}

async function loadLeads() {
  if (activeTab.value !== 'unassigned' && activeTab.value !== 'all') return;
  loadingLeads.value = true;
  selectedIds.value = [];
  try {
    const status =
      activeTab.value === 'unassigned'
        ? 'unassigned'
        : showSpamOnly.value
          ? 'spam'
          : 'all';

    const res = await api.getLeads({
      status,
      rep_id: activeTab.value === 'all' && !showSpamOnly.value ? filters.rep_id : undefined,
      channel: activeTab.value === 'all' ? filters.channel : undefined,
      stage: activeTab.value === 'all' && !showSpamOnly.value ? filters.stage : undefined,
      grade: activeTab.value === 'all' && !showSpamOnly.value ? filters.grade : undefined,
      date_range: activeTab.value === 'all' ? filters.date_range : undefined,
      due_followup:
        activeTab.value === 'all' && !showSpamOnly.value && showDueFollowUpOnly.value
          ? '1'
          : undefined,
      q: activeTab.value === 'all' ? filters.q.trim() : undefined,
      page: filters.page,
      page_size: 30,
    });
    leads.value = res.items;
    counts.value = res.counts;
    pagination.value = res.pagination;
  } catch (err) {
    showToast(err instanceof Error ? err.message : '加载询盘列表失败', 'error');
  } finally {
    loadingLeads.value = false;
  }
}

async function refreshAll() {
  await Promise.all([loadStats(), loadReps(), loadLeads()]);
}

function checkHighlightParam() {
  const params = new URLSearchParams(window.location.search);
  const hl = Number(params.get('highlight'));
  if (Number.isInteger(hl) && hl > 0) {
    highlightedCustomerId.value = hl;
    selectedCustomerId.value = hl;
  }
}

async function handleLoggedIn() {
  isAuthenticated.value = true;
  await Promise.all([loadFeatureFlags(), refreshAll()]);
  checkHighlightParam();
}

function handleLogout() {
  clearStoredToken();
  isAuthenticated.value = false;
  selectedCustomerId.value = null;
}

async function handleCardAssignSelect(item: LeadListItem, event: Event) {
  const select = event.target as HTMLSelectElement;
  const repId = Number(select.value);
  if (!Number.isInteger(repId) || repId <= 0) return;
  const rep = activeReps.value.find((r) => r.id === repId);
  if (!rep) return;

  assigningCustomerId.value = item.id;
  try {
    const res = await api.assignCustomer(item.id, rep.id);
    const label = item.name || item.email || item.phone_raw || '该客户';
    const emailTip = res.email_result
      ? res.email_result.ok
        ? `，已邮件转发给 ${rep.name}`
        : `（自动发邮件失败：${res.email_result.error}）`
      : '';
    if (autoCopyOnAssign.value && res.forward_text) {
      const copied = await copyToClipboard(res.forward_text);
      showToast(
        copied
          ? `已将【${label}】分配给 ${rep.name} 并复制话术${emailTip}`
          : `已分配给 ${rep.name}${emailTip}`,
        'success'
      );
    } else {
      showToast(`已将【${label}】分配给 ${rep.name}${emailTip}`, 'success');
    }
    await refreshAll();
  } catch (err) {
    select.value = '';
    showToast(err instanceof Error ? err.message : '分配失败', 'error');
  } finally {
    assigningCustomerId.value = null;
  }
}

async function handleQuickMarkSpam(item: LeadListItem) {
  const label = item.name || item.email || item.phone_raw || `#${item.id}`;
  if (!window.confirm(`确定将【${label}】移入垃圾箱吗？`)) return;
  try {
    await api.markCustomerSpam(item.id);
    showToast(`已将【${label}】移入垃圾箱`, 'success');
    await refreshAll();
  } catch (err) {
    showToast(err instanceof Error ? err.message : '操作失败', 'error');
  }
}

async function handleRestoreSpam(inquiryId: number | null) {
  if (!inquiryId) return;
  try {
    await api.restoreInquiry(inquiryId);
    showToast('已从垃圾箱恢复为正常询盘', 'success');
    await refreshAll();
  } catch (err) {
    showToast(err instanceof Error ? err.message : '恢复失败', 'error');
  }
}

async function handleDeleteCustomer(item: LeadListItem) {
  const label = item.name || item.email || item.phone_raw || `#${item.id}`;
  if (!window.confirm(`确定永久删除【${label}】及其名下询盘记录吗？删除后将不再提醒。`)) {
    return;
  }
  deletingCustomerId.value = item.id;
  try {
    await api.deleteCustomer(item.id);
    if (selectedCustomerId.value === item.id) {
      selectedCustomerId.value = null;
    }
    showToast(`已删除【${label}】`, 'success');
    await refreshAll();
  } catch (err) {
    showToast(err instanceof Error ? err.message : '删除失败', 'error');
  } finally {
    deletingCustomerId.value = null;
  }
}

async function handleBatchAction(action: 'delete' | 'mark_spam' | 'assign') {
  if (selectedIds.value.length === 0) return;
  if (action === 'assign' && !batchAssignRepId.value) {
    showToast('请先选择要批量分配的业务员', 'error');
    return;
  }
  const count = selectedIds.value.length;
  const confirmMsg =
    action === 'delete'
      ? `确定永久批量删除选中的 ${count} 条客户档案吗？`
      : action === 'mark_spam'
        ? `确定将选中的 ${count} 条客户移入垃圾箱吗？`
        : `确定将选中的 ${count} 条客户批量分配给选定业务员吗？`;
  if (!window.confirm(confirmMsg)) return;

  batchBusy.value = true;
  try {
    await api.batchCustomers({
      ids: selectedIds.value,
      action,
      rep_id: action === 'assign' ? Number(batchAssignRepId.value) : undefined,
    });
    selectedIds.value = [];
    batchAssignRepId.value = '';
    showToast(
      action === 'delete'
        ? `已批量删除 ${count} 条记录`
        : action === 'mark_spam'
          ? `已批量移入垃圾箱 ${count} 条`
          : `已批量分配 ${count} 条客户`,
      'success'
    );
    await refreshAll();
  } catch (err) {
    showToast(err instanceof Error ? err.message : '批量操作失败', 'error');
  } finally {
    batchBusy.value = false;
  }
}

async function handleClearSpam() {
  if (counts.value.spam === 0) return;
  if (!window.confirm(`确定永久清空垃圾箱里的全部 ${counts.value.spam} 条垃圾记录吗？此操作不可撤销。`)) {
    return;
  }
  clearingSpam.value = true;
  try {
    await api.clearSpam();
    showToast('已清空垃圾箱', 'success');
    await refreshAll();
  } catch (err) {
    showToast(err instanceof Error ? err.message : '清空失败', 'error');
  } finally {
    clearingSpam.value = false;
  }
}

async function handleExportCsv() {
  exportingCsv.value = true;
  try {
    await api.exportCsv({
      status: showSpamOnly.value ? 'spam' : 'all',
      mode: 'customers',
      rep_id: !showSpamOnly.value ? filters.rep_id : undefined,
      channel: filters.channel,
      stage: !showSpamOnly.value ? filters.stage : undefined,
      grade: !showSpamOnly.value ? filters.grade : undefined,
      date_range: filters.date_range,
      q: filters.q.trim() || undefined,
    });
    showToast('CSV 文件已开始下载（支持 Excel 直接打开）', 'success');
  } catch (err) {
    showToast(err instanceof Error ? err.message : '导出失败', 'error');
  } finally {
    exportingCsv.value = false;
  }
}

function openDueFollowUps() {
  activeTab.value = 'all';
  showSpamOnly.value = false;
  showDueFollowUpOnly.value = true;
}

function goPage(nextPage: number) {
  if (nextPage < 1 || nextPage > pagination.value.total_pages) return;
  filters.page = nextPage;
  loadLeads();
}

let filterTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => [filters.rep_id, filters.channel, filters.stage, filters.grade, filters.date_range],
  () => {
    if (isAuthenticated.value && activeTab.value === 'all') {
      filters.page = 1;
      loadLeads();
    }
  }
);
watch(
  () => filters.q,
  () => {
    if (!isAuthenticated.value || activeTab.value !== 'all') return;
    if (filterTimer) clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      filters.page = 1;
      loadLeads();
    }, 280);
  }
);
watch([activeTab, showSpamOnly, showDueFollowUpOnly], () => {
  filters.page = 1;
  selectedIds.value = [];
  if (isAuthenticated.value && (activeTab.value === 'unassigned' || activeTab.value === 'all')) {
    loadLeads();
  }
});

onMounted(async () => {
  if (isAuthenticated.value) {
    await Promise.all([loadFeatureFlags(), refreshAll()]);
    checkHighlightParam();
  }
});
</script>

<template>
  <LoginView v-if="!isAuthenticated" @logged-in="handleLoggedIn" />

  <div v-else class="min-h-screen bg-slate-50 flex flex-col">
    <!-- 顶部导航栏 -->
    <header class="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-slate-200">
      <div class="max-w-6xl mx-auto px-3.5 sm:px-6 h-14 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <ShieldCheck class="w-5 h-5" />
          </div>
          <div class="truncate">
            <span class="font-bold text-slate-900 tracking-tight text-base">SoloTrade CRM</span>
            <span class="hidden sm:inline text-xs text-slate-400 ml-2">外贸防撞单与询盘工作台</span>
          </div>
        </div>

        <div class="flex items-center gap-1.5 sm:gap-2">
          <button
            v-if="showFollowUp && stats.due_followups > 0"
            type="button"
            @click="openDueFollowUps"
            class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold transition"
          >
            <CalendarClock class="w-3.5 h-3.5" />
            <span>{{ stats.due_followups }} 个待跟进</span>
          </button>
          <button
            type="button"
            @click="refreshAll"
            class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 transition"
            title="刷新数据"
          >
            <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': loadingLeads }" />
            <span class="hidden sm:inline">刷新</span>
          </button>
          <button
            type="button"
            @click="handleLogout"
            class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition"
            title="退出登录"
          >
            <LogOut class="w-4 h-4" />
            <span class="hidden sm:inline">退出</span>
          </button>
        </div>
      </div>
    </header>

    <!-- 主内容区 -->
    <main class="flex-1 max-w-6xl w-full mx-auto px-3.5 sm:px-6 py-4 sm:py-5 space-y-4">
      <!-- 顶部极简数据概览条 -->
      <section class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div class="bg-white rounded-xl border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between shadow-sm">
          <div>
            <p class="text-[11px] font-medium text-slate-500">今日有效询盘</p>
            <p class="text-xl font-bold text-slate-900 mt-0.5">{{ stats.today_leads }}</p>
          </div>
          <span class="w-1.5 h-8 rounded-full bg-indigo-500/80" />
        </div>
        <div
          @click="activeTab = 'unassigned'"
          class="bg-white rounded-xl border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between shadow-sm cursor-pointer hover:border-indigo-300 transition"
        >
          <div>
            <p class="text-[11px] font-medium text-slate-500">当前待分配</p>
            <p
              class="text-xl font-bold mt-0.5"
              :class="stats.unassigned_count > 0 ? 'text-rose-600' : 'text-emerald-600'"
            >
              {{ stats.unassigned_count }}
            </p>
          </div>
          <span
            class="w-1.5 h-8 rounded-full"
            :class="stats.unassigned_count > 0 ? 'bg-rose-500/80' : 'bg-emerald-500/80'"
          />
        </div>
        <div
          @click="activeTab = 'analytics'"
          class="bg-white rounded-xl border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between shadow-sm cursor-pointer hover:border-indigo-300 transition"
        >
          <div>
            <p class="text-[11px] font-medium text-slate-500">近 7 天有效询盘</p>
            <p class="text-xl font-bold text-slate-900 mt-0.5">{{ stats.week_leads }}</p>
          </div>
          <span class="w-1.5 h-8 rounded-full bg-sky-500/80" />
        </div>
        <div
          @click="activeTab = 'analytics'"
          class="bg-white rounded-xl border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between shadow-sm cursor-pointer hover:border-indigo-300 transition"
        >
          <div>
            <p class="text-[11px] font-medium text-slate-500">近 7 天撞单拦截</p>
            <p class="text-xl font-bold text-amber-600 mt-0.5">{{ stats.week_duplicates }}</p>
          </div>
          <span class="w-1.5 h-8 rounded-full bg-amber-500/80" />
        </div>
      </section>

      <!-- 常驻置顶：WhatsApp / 电话秒级查重与快速建档框 -->
      <QuickCheckBox
        :reps="reps"
        @created="refreshAll"
        @open-customer="(id) => (selectedCustomerId = id)"
        @toast="showToast"
      />

      <!-- Tab 切换栏 -->
      <nav class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <button
          type="button"
          @click="activeTab = 'unassigned'"
          class="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          :class="
            activeTab === 'unassigned'
              ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/20'
              : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
          "
        >
          <Inbox class="w-4 h-4" />
          <span>待分配询盘</span>
          <span
            class="px-2 py-0.5 rounded-full text-xs font-bold"
            :class="
              activeTab === 'unassigned'
                ? 'bg-white/20 text-white'
                : counts.unassigned > 0
                  ? 'bg-rose-500 text-white'
                  : 'bg-slate-100 text-slate-500'
            "
          >
            {{ counts.unassigned }}
          </span>
        </button>

        <button
          type="button"
          @click="
            activeTab = 'all';
            showSpamOnly = false;
            showDueFollowUpOnly = false;
          "
          class="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          :class="
            activeTab === 'all'
              ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/20'
              : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
          "
        >
          <Users class="w-4 h-4" />
          <span>全部客户档案</span>
          <span
            class="px-1.5 py-0.5 rounded-full text-xs font-medium"
            :class="
              activeTab === 'all' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
            "
          >
            {{ counts.all }}
          </span>
        </button>

        <button
          type="button"
          @click="activeTab = 'analytics'"
          class="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          :class="
            activeTab === 'analytics'
              ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/20'
              : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
          "
        >
          <BarChart3 class="w-4 h-4" />
          <span>数据复盘与备份</span>
        </button>

        <button
          type="button"
          @click="activeTab = 'reps'"
          class="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          :class="
            activeTab === 'reps'
              ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/20'
              : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
          "
        >
          <UserCog class="w-4 h-4" />
          <span>业务员管理</span>
        </button>

        <button
          type="button"
          @click="activeTab = 'settings'"
          class="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          :class="
            activeTab === 'settings'
              ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/20'
              : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
          "
        >
          <Settings class="w-4 h-4" />
          <span>系统设置</span>
        </button>
      </nav>

      <!-- 批量操作浮动条 -->
      <div
        v-if="(activeTab === 'unassigned' || activeTab === 'all') && selectedIds.length > 0"
        class="bg-slate-900 text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-md"
      >
        <div class="flex items-center gap-2 text-xs sm:text-sm font-medium">
          <CheckSquare class="w-4 h-4 text-indigo-400" />
          <span>已选中 {{ selectedIds.length }} 条客户</span>
          <button
            type="button"
            @click="selectedIds = []"
            class="text-xs text-slate-300 hover:text-white underline ml-1"
          >
            取消全选
          </button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <div v-if="!showSpamOnly && activeReps.length > 0" class="flex items-center gap-1.5">
            <select
              v-model="batchAssignRepId"
              class="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none"
            >
              <option value="">选择业务员...</option>
              <option v-for="rep in activeReps" :key="rep.id" :value="String(rep.id)">
                {{ rep.name }} (本周{{ rep.week_assigned_count ?? 0 }})
              </option>
            </select>
            <button
              type="button"
              :disabled="batchBusy || !batchAssignRepId"
              @click="handleBatchAction('assign')"
              class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold"
            >
              批量分配
            </button>
          </div>
          <button
            v-if="!showSpamOnly"
            type="button"
            :disabled="batchBusy"
            @click="handleBatchAction('mark_spam')"
            class="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-semibold"
          >
            批量标垃圾
          </button>
          <button
            type="button"
            :disabled="batchBusy"
            @click="handleBatchAction('delete')"
            class="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold"
          >
            批量删除
          </button>
        </div>
      </div>

      <!-- Tab 1: 待分配询盘（下拉选业务员，清爽不占空间） -->
      <section v-if="activeTab === 'unassigned'" class="space-y-3">
        <div
          v-if="activeReps.length === 0"
          class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-800 flex items-center justify-between gap-2"
        >
          <span>当前还没有可用的在职业务员，请先前往“业务员管理”添加后再分配。</span>
          <button type="button" @click="activeTab = 'reps'" class="shrink-0 font-semibold underline">
            去添加
          </button>
        </div>

        <div v-if="leads.length > 0" class="flex items-center justify-between text-xs text-slate-500 px-1">
          <label class="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              :checked="allSelectedOnPage"
              @change="toggleSelectAll"
              class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>全选本页 ({{ leads.length }})</span>
          </label>
          <span class="text-[11px] text-slate-400">
            下拉选择业务员即完成分配，括号内为该业务员近 7 天已分配数
          </span>
        </div>

        <div v-if="loadingLeads && leads.length === 0" class="py-16 flex justify-center">
          <Loader2 class="w-7 h-7 text-indigo-600 animate-spin" />
        </div>

        <div
          v-else-if="leads.length === 0"
          class="bg-white rounded-2xl border border-slate-200 p-12 text-center"
        >
          <Inbox class="w-12 h-12 text-emerald-400 mx-auto mb-3" />
          <p class="text-base font-semibold text-slate-800">所有新询盘都已分配完毕！</p>
          <p class="text-xs text-slate-400 mt-1">
            独立站表单、Catalog 目录表单与 Google Ads 落地页询盘将自动出现在这里
          </p>
        </div>

        <div v-else class="space-y-3">
          <article
            v-for="item in leads"
            :key="item.id"
            class="bg-white rounded-2xl border p-4 sm:p-5 shadow-sm hover:shadow-md transition"
            :class="
              highlightedCustomerId === item.id
                ? 'border-indigo-400 ring-2 ring-indigo-100'
                : showSla && getSlaLevel(item.latest_inquiry_at || item.created_at) === 'urgent'
                  ? 'border-rose-300'
                  : 'border-slate-200'
            "
          >
            <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <!-- 左侧客户与询盘信息 -->
              <div class="flex items-start gap-3 flex-1 min-w-0">
                <input
                  type="checkbox"
                  :checked="selectedIds.includes(item.id)"
                  @change="toggleSelectOne(item.id)"
                  class="mt-1.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 shrink-0"
                />
                <div
                  class="flex-1 min-w-0 space-y-2 cursor-pointer"
                  @click="selectedCustomerId = item.id"
                >
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-bold text-slate-900 text-base">
                      {{ item.name || '未留姓名' }}
                    </span>
                    <span v-if="item.country" class="text-xs text-slate-500 font-medium">
                      {{ getCountryMeta(item.country, item.phone_raw).flag }} {{ item.country }}
                    </span>
                    <span
                      v-if="item.grade"
                      class="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold border"
                      :class="gradeBadgeClass(item.grade)"
                    >
                      {{ gradeLabel(item.grade) }}
                    </span>
                    <span
                      v-if="showUtm && item.latest_utm_source"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-violet-600 text-white"
                    >
                      <Megaphone class="w-3 h-3" />
                      {{ formatAdsLabel(item.latest_utm_source, item.latest_utm_campaign) }}
                    </span>
                    <span
                      v-else
                      class="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium ring-1 ring-inset"
                      :class="channelBadgeClass(item.latest_channel)"
                    >
                      {{ channelLabel(item.latest_channel) }}
                    </span>
                    <span
                      v-if="item.latest_form_name"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-slate-100 text-slate-600"
                    >
                      <FileText class="w-3 h-3 text-slate-400" />
                      {{ item.latest_form_name }}
                    </span>
                    <span
                      v-if="item.inquiry_count > 1"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-100 text-amber-800"
                    >
                      <AlertTriangle class="w-3 h-3" />
                      {{ item.inquiry_count }} 次询盘
                    </span>
                    <span
                      class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium"
                      :class="
                        showSla && getSlaLevel(item.latest_inquiry_at || item.created_at) === 'urgent'
                          ? 'bg-rose-100 text-rose-700 font-semibold'
                          : showSla && getSlaLevel(item.latest_inquiry_at || item.created_at) === 'warn'
                            ? 'bg-amber-100 text-amber-800'
                            : 'text-slate-400'
                      "
                    >
                      <Clock class="w-3 h-3" />
                      {{ formatRelativeTime(item.latest_inquiry_at || item.created_at) }}
                    </span>
                  </div>

                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-600">
                    <a
                      v-if="item.email"
                      :href="`mailto:${item.email}`"
                      @click.stop
                      class="inline-flex items-center gap-1 hover:text-indigo-700 hover:underline"
                    >
                      <Mail class="w-3.5 h-3.5 text-slate-400" />
                      {{ item.email }}
                    </a>
                    <span v-if="item.phone_raw" class="inline-flex items-center gap-1 font-mono">
                      <Phone class="w-3.5 h-3.5 text-slate-400" />
                      {{ item.phone_raw }}
                      <a
                        v-if="whatsappUrl(item.phone_clean || item.phone_raw)"
                        :href="whatsappUrl(item.phone_clean || item.phone_raw)!"
                        target="_blank"
                        rel="noopener noreferrer"
                        @click.stop
                        class="ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 hover:bg-emerald-200 text-[11px] font-sans font-semibold"
                        title="直接打开 WhatsApp"
                      >
                        <MessageCircle class="w-3 h-3" />
                        WA
                      </a>
                    </span>
                    <span v-if="item.company" class="inline-flex items-center gap-1">
                      <Building2 class="w-3.5 h-3.5 text-slate-400" />
                      {{ item.company }}
                    </span>
                  </div>

                  <p class="text-sm text-slate-700 bg-slate-50 rounded-xl px-3 py-2.5 border border-slate-100 line-clamp-3">
                    {{ item.latest_content || '（无询盘正文）' }}
                  </p>

                  <div
                    v-if="item.latest_landing_url || item.latest_source_url"
                    class="text-xs text-slate-500 truncate flex items-center gap-1.5"
                  >
                    <ExternalLink class="w-3 h-3 text-indigo-500 shrink-0" />
                    <span v-if="item.latest_landing_url" class="text-violet-700 font-semibold shrink-0">
                      落地页：
                    </span>
                    <span class="truncate text-indigo-600 font-mono">
                      {{ shortUrlPath(item.latest_landing_url || item.latest_source_url) }}
                    </span>
                  </div>
                </div>
              </div>

              <!-- 右侧紧凑分配下拉框 + 操作按钮 -->
              <div class="lg:w-64 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 lg:border-l border-slate-100 lg:pl-4 space-y-2">
                <select
                  value=""
                  :disabled="assigningCustomerId === item.id || activeReps.length === 0"
                  @change="handleCardAssignSelect(item, $event)"
                  class="w-full px-3 py-2.5 rounded-xl border-2 border-indigo-200 bg-indigo-50/60 hover:border-indigo-400 text-indigo-900 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 transition cursor-pointer disabled:opacity-50"
                >
                  <option value="" disabled>
                    {{ assigningCustomerId === item.id ? '正在分配...' : '选择业务员一键分配 ▾' }}
                  </option>
                  <option v-for="rep in activeReps" :key="rep.id" :value="String(rep.id)">
                    分配给：{{ rep.name }} (本周{{ rep.week_assigned_count ?? 0 }})
                  </option>
                </select>

                <div class="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    @click="selectedCustomerId = item.id"
                    class="py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs text-slate-700 font-medium transition"
                  >
                    详情
                  </button>
                  <button
                    type="button"
                    @click="handleQuickMarkSpam(item)"
                    class="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-50 text-xs font-medium transition"
                    title="标为垃圾询盘"
                  >
                    <Ban class="w-3 h-3" />
                    <span>垃圾</span>
                  </button>
                  <button
                    type="button"
                    :disabled="deletingCustomerId === item.id"
                    @click="handleDeleteCustomer(item)"
                    class="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-50 text-xs font-medium transition"
                    title="永久删除"
                  >
                    <Loader2 v-if="deletingCustomerId === item.id" class="w-3 h-3 animate-spin" />
                    <Trash2 v-else class="w-3 h-3" />
                    <span>删除</span>
                  </button>
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>

      <!-- Tab 2: 全部客户档案 -->
      <section v-if="activeTab === 'all'" class="space-y-3.5">
        <div class="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm space-y-2.5">
          <div class="flex flex-col sm:flex-row gap-2.5">
            <div class="relative flex-1">
              <Search class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                v-model="filters.q"
                type="text"
                placeholder="搜索姓名、邮箱、电话、公司、国家、广告落地页路径或询盘内容..."
                class="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                :disabled="exportingCsv"
                @click="handleExportCsv"
                class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 text-xs sm:text-sm font-semibold transition"
              >
                <Loader2 v-if="exportingCsv" class="w-4 h-4 animate-spin" />
                <Download v-else class="w-4 h-4" />
                <span>导出 CSV</span>
              </button>

              <button
                type="button"
                @click="
                  showSpamOnly = !showSpamOnly;
                  if (showSpamOnly) showDueFollowUpOnly = false;
                "
                class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs sm:text-sm font-medium transition"
                :class="
                  showSpamOnly
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                "
              >
                <Trash2 class="w-4 h-4" />
                <span>垃圾箱 ({{ counts.spam }})</span>
              </button>

              <button
                v-if="showSpamOnly && counts.spam > 0"
                type="button"
                :disabled="clearingSpam"
                @click="handleClearSpam"
                class="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50 text-xs sm:text-sm font-semibold transition"
              >
                <Loader2 v-if="clearingSpam" class="w-3.5 h-3.5 animate-spin" />
                <span>清空垃圾箱</span>
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <select
              v-if="!showSpamOnly"
              v-model="filters.rep_id"
              class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">全部业务员</option>
              <option value="unassigned">仅看未分配</option>
              <option v-for="rep in reps" :key="rep.id" :value="String(rep.id)">
                {{ rep.name }}{{ rep.is_active ? '' : '（停用）' }}
              </option>
            </select>

            <select
              v-model="filters.channel"
              class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">全部渠道</option>
              <option value="WP_FORM">独立站表单</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">邮件</option>
            </select>

            <select
              v-if="!showSpamOnly"
              v-model="filters.stage"
              class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">全部阶段</option>
              <option v-for="s in STAGE_OPTIONS" :key="s.value" :value="s.value">
                {{ s.label }}
              </option>
            </select>

            <select
              v-if="!showSpamOnly"
              v-model="filters.grade"
              class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">全部分级</option>
              <option value="UNGRADED">未分级</option>
              <option v-for="g in GRADE_OPTIONS.filter((x) => x.value)" :key="g.value" :value="g.value">
                {{ g.label }}
              </option>
            </select>

            <select
              v-model="filters.date_range"
              class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">全部时间</option>
              <option value="today">今天</option>
              <option value="7d">近 7 天</option>
              <option value="30d">近 30 天</option>
            </select>

            <button
              v-if="showFollowUp && !showSpamOnly"
              type="button"
              @click="showDueFollowUpOnly = !showDueFollowUpOnly"
              class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-medium transition"
              :class="
                showDueFollowUpOnly
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              "
            >
              <CalendarClock class="w-3.5 h-3.5" />
              <span>仅看到期跟进 ({{ stats.due_followups }})</span>
            </button>
          </div>
        </div>

        <div v-if="loadingLeads && leads.length === 0" class="py-16 flex justify-center">
          <Loader2 class="w-7 h-7 text-indigo-600 animate-spin" />
        </div>

        <div
          v-else-if="leads.length === 0"
          class="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500"
        >
          <p class="text-sm font-medium text-slate-700">
            {{ showSpamOnly ? '垃圾箱为空，没有拦截到垃圾询盘' : '没有符合筛选条件的客户档案' }}
          </p>
        </div>

        <div v-else class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-4 py-2.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between text-xs text-slate-500">
            <label class="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                :checked="allSelectedOnPage"
                @change="toggleSelectAll"
                class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>全选本页</span>
            </label>
            <span>共 {{ pagination.total }} 位客户 · 第 {{ pagination.page }} / {{ pagination.total_pages }} 页</span>
          </div>

          <div class="divide-y divide-slate-100">
            <div
              v-for="item in leads"
              :key="item.id"
              @click="selectedCustomerId = item.id"
              class="p-4 hover:bg-indigo-50/30 cursor-pointer transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div class="flex items-start gap-3 min-w-0 flex-1">
                <input
                  type="checkbox"
                  :checked="selectedIds.includes(item.id)"
                  @click.stop
                  @change="toggleSelectOne(item.id)"
                  class="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 shrink-0"
                />
                <div class="min-w-0 flex-1 space-y-1.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-bold text-slate-900 text-sm sm:text-base">
                      {{ item.name || '未填姓名' }}
                    </span>
                    <span v-if="item.country" class="text-xs text-slate-500">
                      {{ getCountryMeta(item.country, item.phone_raw).flag }} {{ item.country }}
                    </span>
                    <span
                      v-if="item.grade"
                      class="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold border"
                      :class="gradeBadgeClass(item.grade)"
                    >
                      {{ gradeLabel(item.grade) }}
                    </span>
                    <span
                      v-if="!showSpamOnly"
                      class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold"
                      :class="stageBadgeClass(item.stage)"
                    >
                      {{ stageLabel(item.stage) }}
                    </span>
                    <span
                      v-if="showUtm && item.latest_utm_source"
                      class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-violet-100 text-violet-800"
                    >
                      {{ formatAdsLabel(item.latest_utm_source) }}
                      <span v-if="item.latest_landing_url" class="font-mono font-normal opacity-80">
                        · {{ shortUrlPath(item.latest_landing_url) }}
                      </span>
                    </span>
                    <span
                      v-else-if="item.latest_form_name"
                      class="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] bg-slate-100 text-slate-600"
                    >
                      {{ item.latest_form_name }}
                    </span>
                    <span
                      v-if="item.duplicate_count > 0"
                      class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800"
                    >
                      撞单 ×{{ item.duplicate_count }}
                    </span>
                    <span
                      v-if="showFollowUp && isFollowUpDue(item.next_follow_up_at, item.stage)"
                      class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-rose-100 text-rose-700"
                    >
                      到期跟进 {{ item.next_follow_up_at }}
                    </span>
                  </div>

                  <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                    <a
                      v-if="item.email"
                      :href="`mailto:${item.email}`"
                      @click.stop
                      class="hover:text-indigo-700 hover:underline"
                    >
                      {{ item.email }}
                    </a>
                    <span v-if="item.phone_raw" class="font-mono inline-flex items-center gap-1">
                      {{ item.phone_raw }}
                      <a
                        v-if="whatsappUrl(item.phone_clean || item.phone_raw)"
                        :href="whatsappUrl(item.phone_clean || item.phone_raw)!"
                        target="_blank"
                        rel="noopener noreferrer"
                        @click.stop
                        class="text-emerald-600 hover:text-emerald-800 font-sans font-semibold"
                        title="打开 WhatsApp"
                      >
                        [WA]
                      </a>
                    </span>
                    <span v-if="item.company">{{ item.company }}</span>
                    <span v-if="item.email_domain" class="text-indigo-600">@{{ item.email_domain }}</span>
                  </div>

                  <p class="text-xs sm:text-sm text-slate-600 line-clamp-1">
                    {{ item.latest_content || '（无询盘内容）' }}
                  </p>
                </div>
              </div>

              <div class="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pl-7 sm:pl-0">
                <div class="text-left sm:text-right">
                  <span
                    v-if="item.assigned_rep_name"
                    class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
                  >
                    {{ item.assigned_rep_name }}
                  </span>
                  <span
                    v-else
                    class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200"
                  >
                    待分配
                  </span>
                  <p class="text-[11px] text-slate-400 mt-1">
                    {{ item.inquiry_count }} 条记录 ·
                    {{ formatRelativeTime(item.latest_inquiry_at || item.updated_at) }}
                  </p>
                </div>

                <button
                  v-if="showSpamOnly && item.latest_inquiry_id"
                  type="button"
                  @click.stop="handleRestoreSpam(item.latest_inquiry_id)"
                  class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100"
                >
                  <RotateCcw class="w-3.5 h-3.5" />
                  恢复
                </button>

                <button
                  type="button"
                  :disabled="deletingCustomerId === item.id"
                  @click.stop="handleDeleteCustomer(item)"
                  class="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 disabled:opacity-50 transition"
                  title="删除此客户与询盘"
                >
                  <Loader2 v-if="deletingCustomerId === item.id" class="w-4 h-4 animate-spin" />
                  <Trash2 v-else class="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <!-- 分页控件 -->
          <div
            v-if="pagination.total_pages > 1"
            class="px-4 py-3 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between text-xs"
          >
            <button
              type="button"
              :disabled="pagination.page <= 1"
              @click="goPage(pagination.page - 1)"
              class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 font-medium"
            >
              <ChevronLeft class="w-4 h-4" />
              上一页
            </button>
            <span class="text-slate-500">
              第 <strong>{{ pagination.page }}</strong> / {{ pagination.total_pages }} 页（共 {{ pagination.total }} 条）
            </span>
            <button
              type="button"
              :disabled="pagination.page >= pagination.total_pages"
              @click="goPage(pagination.page + 1)"
              class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 font-medium"
            >
              下一页
              <ChevronRight class="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      <!-- Tab 3: 数据复盘与备份 -->
      <AnalyticsBackupPanel
        v-if="activeTab === 'analytics'"
        @imported="refreshAll"
        @toast="showToast"
      />

      <!-- Tab 4: 业务员管理 -->
      <RepsPanel
        v-if="activeTab === 'reps'"
        :reps="reps"
        @changed="refreshAll"
        @toast="showToast"
      />

      <!-- Tab 5: 系统设置 -->
      <SettingsPanel
        v-if="activeTab === 'settings'"
        @settings-saved="applySettingsFlags"
        @toast="showToast"
      />
    </main>

    <!-- 右侧客户时间轴抽屉 -->
    <CustomerDrawer
      :customer-id="selectedCustomerId"
      :reps="reps"
      :show-utm="showUtm"
      :auto-copy-on-assign="autoCopyOnAssign"
      :show-follow-up="showFollowUp"
      :show-templates="showTemplates"
      :default-email-cc="emailConfig.cc"
      :email-provider="emailConfig.provider"
      @close="selectedCustomerId = null"
      @switch-customer="(id) => (selectedCustomerId = id)"
      @updated="refreshAll"
      @toast="showToast"
    />

    <!-- 全局轻量 Toast -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="translate-y-2 opacity-0"
        enter-to-class="translate-y-0 opacity-100"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="translate-y-0 opacity-100"
        leave-to-class="translate-y-2 opacity-0"
      >
        <div
          v-if="toast.visible"
          class="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] max-w-[92vw] px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium text-white flex items-center gap-2"
          :class="
            toast.type === 'error'
              ? 'bg-rose-600'
              : toast.type === 'info'
                ? 'bg-indigo-600'
                : 'bg-slate-900'
          "
        >
          <span>{{ toast.message }}</span>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
