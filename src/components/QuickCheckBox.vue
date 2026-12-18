<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  Search,
  AlertTriangle,
  CheckCircle2,
  Copy,
  UserPlus,
  X,
  Loader2,
  ExternalLink,
  MessageSquarePlus,
} from 'lucide-vue-next';
import { api } from '@/api/client';
import type { RealtimeSearchItem, SalesRep } from '@/types/crm';
import {
  buildClientForwardText,
  channelBadgeClass,
  channelLabel,
  copyToClipboard,
  formatRelativeTime,
} from '@/utils/format';

const props = defineProps<{
  reps: SalesRep[];
}>();

const emit = defineEmits<{
  (e: 'created'): void;
  (e: 'open-customer', id: number): void;
  (e: 'toast', message: string, type?: 'success' | 'error' | 'info'): void;
}>();

const query = ref('');
const searching = ref(false);
const hasSearched = ref(false);
const results = ref<RealtimeSearchItem[]>([]);
const appendNotes = reactive<Record<number, string>>({});
const appendChannels = reactive<Record<number, string>>({});
const appendingId = ref<number | null>(null);
const savingNew = ref(false);
const forceCreateMode = ref(false);

const newForm = reactive({
  name: '',
  phone: '',
  email: '',
  company: '',
  country: '',
  source_channel: 'WHATSAPP',
  content: '',
  assigned_rep_id: '' as string | number,
});

const activeReps = computed(() => props.reps.filter((r) => r.is_active === 1));

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function smartPrefillFromQuery(q: string) {
  const trimmed = q.trim();
  newForm.name = '';
  newForm.phone = '';
  newForm.email = '';
  newForm.company = '';

  if (!trimmed) return;
  if (trimmed.includes('@')) {
    newForm.email = trimmed;
  } else if (/^[\d\s+\-()]{6,}$/.test(trimmed)) {
    newForm.phone = trimmed;
  } else {
    newForm.name = trimmed;
  }
}

watch(query, (val) => {
  if (debounceTimer) clearTimeout(debounceTimer);
  const trimmed = val.trim();
  forceCreateMode.value = false;

  if (!trimmed) {
    results.value = [];
    hasSearched.value = false;
    searching.value = false;
    return;
  }

  searching.value = true;
  debounceTimer = setTimeout(async () => {
    try {
      const res = await api.searchRealtime(trimmed);
      results.value = res.items;
      hasSearched.value = true;
      if (res.items.length === 0) {
        smartPrefillFromQuery(trimmed);
      }
    } catch (err) {
      emit('toast', err instanceof Error ? err.message : '查重请求失败', 'error');
    } finally {
      searching.value = false;
    }
  }, 300);
});

function clearSearch() {
  query.value = '';
  results.value = [];
  hasSearched.value = false;
  forceCreateMode.value = false;
  newForm.name = '';
  newForm.phone = '';
  newForm.email = '';
  newForm.company = '';
  newForm.country = '';
  newForm.content = '';
  newForm.source_channel = 'WHATSAPP';
  newForm.assigned_rep_id = '';
}

function getPreviewForwardText(item: RealtimeSearchItem): string {
  const note = appendNotes[item.customer.id]?.trim();
  return buildClientForwardText({
    assignedRepName: item.customer.assigned_rep_name,
    name: item.customer.name,
    email: item.customer.email,
    phoneRaw: item.customer.phone_raw,
    sourceUrl: item.latest_inquiry?.source_url || 'WhatsApp 人工查重录入',
    content: note || item.latest_inquiry?.content || '客户通过 WhatsApp 再次联系询价',
  });
}

async function handleAppendAndCopy(item: RealtimeSearchItem) {
  appendingId.value = item.customer.id;
  try {
    const note =
      appendNotes[item.customer.id]?.trim() || '客户通过 WhatsApp 再次联系（管理员查重追加）';
    const channel = appendChannels[item.customer.id] || 'WHATSAPP';
    const res = await api.createManualLead({
      customer_id: item.customer.id,
      source_channel: channel,
      content: note,
    });
    const copied = await copyToClipboard(res.forward_text);
    appendNotes[item.customer.id] = '';
    emit(
      'toast',
      copied
        ? `已追加记录到【${item.customer.name || item.customer.phone_raw || '该客户'}】并复制转发话术！`
        : '已追加记录（剪贴板复制受限，请在客户抽屉手动复制）',
      'success'
    );
    emit('created');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '追加失败', 'error');
  } finally {
    appendingId.value = null;
  }
}

async function handleCopyOnly(item: RealtimeSearchItem) {
  const text = getPreviewForwardText(item);
  const copied = await copyToClipboard(text);
  emit('toast', copied ? '已复制转发话术到剪贴板' : '复制失败，请手动复制', copied ? 'success' : 'error');
}

async function handleCreateNew() {
  if (!newForm.name.trim() && !newForm.phone.trim() && !newForm.email.trim() && !newForm.company.trim()) {
    emit('toast', '请至少填写姓名、号码、邮箱或公司之一', 'error');
    return;
  }
  savingNew.value = true;
  try {
    const res = await api.createManualLead({
      name: newForm.name.trim() || undefined,
      phone: newForm.phone.trim() || undefined,
      email: newForm.email.trim() || undefined,
      company: newForm.company.trim() || undefined,
      country: newForm.country.trim() || undefined,
      source_channel: newForm.source_channel,
      content: newForm.content.trim() || 'WhatsApp 人工沟通建档',
      assigned_rep_id: newForm.assigned_rep_id ? Number(newForm.assigned_rep_id) : null,
    });

    if (res.is_duplicate) {
      await copyToClipboard(res.forward_text);
      emit(
        'toast',
        `系统检测到撞单（${res.match_reason}），已自动合并到既有客户时间轴并复制转发话术`,
        'info'
      );
    } else {
      emit(
        'toast',
        res.customer.assigned_rep_name
          ? `新客户已建档并分配给【${res.customer.assigned_rep_name}】`
          : '新客户已建档（待分配）',
        'success'
      );
    }
    clearSearch();
    emit('created');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '建档失败', 'error');
  } finally {
    savingNew.value = false;
  }
}
</script>

<template>
  <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
    <!-- 顶部大号查重输入框 -->
    <div class="p-3.5 sm:p-5 bg-gradient-to-r from-indigo-50/70 via-white to-emerald-50/50">
      <div class="flex items-center justify-between gap-2 mb-2.5">
        <div class="flex items-center gap-2">
          <span class="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-indigo-600 text-white text-xs font-bold">
            查
          </span>
          <h2 class="text-sm sm:text-base font-semibold text-slate-900">
            WhatsApp / 电话秒级查重与快速建档
          </h2>
        </div>
        <span class="hidden sm:inline-flex text-xs text-slate-500">
          支持姓名 · 手机号/后8位 · 邮箱/企业域名 · 公司名
        </span>
      </div>

      <div class="relative">
        <Search class="w-5 h-5 text-indigo-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          v-model="query"
          type="text"
          placeholder="粘贴 WhatsApp 号码、邮箱、客户姓名或公司名，实时防撞单查重..."
          class="w-full pl-11 pr-20 py-3.5 rounded-xl border-2 border-indigo-200 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 bg-white text-slate-900 placeholder:text-slate-400 text-sm sm:text-base outline-none transition"
        />
        <div class="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
          <Loader2 v-if="searching" class="w-4 h-4 text-indigo-500 animate-spin" />
          <button
            v-if="query"
            type="button"
            @click="clearSearch"
            class="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
            title="清空"
          >
            <X class="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>

    <!-- 命中状态：撞单预警卡片 -->
    <div v-if="hasSearched && results.length > 0 && !forceCreateMode" class="border-t border-amber-200 bg-amber-50/50 p-3.5 sm:p-5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-amber-900">
          <AlertTriangle class="w-5 h-5 text-amber-600 shrink-0" />
          <span class="font-semibold text-sm sm:text-base">
            命中 {{ results.length }} 条既有客户记录，请核对避免撞单！
          </span>
        </div>
        <button
          type="button"
          @click="
            forceCreateMode = true;
            smartPrefillFromQuery(query);
          "
          class="text-xs font-medium text-indigo-700 hover:text-indigo-900 underline underline-offset-2"
        >
          确认不是同一人？仍要新建档案
        </button>
      </div>

      <div class="space-y-3">
        <div
          v-for="item in results"
          :key="item.customer.id"
          class="rounded-xl border-2 bg-white p-3.5 sm:p-4 shadow-sm"
          :class="
            item.match_level === 'exact'
              ? 'border-rose-300 ring-1 ring-rose-100'
              : 'border-amber-300 ring-1 ring-amber-100'
          "
        >
          <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
            <div class="space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold"
                  :class="
                    item.match_level === 'exact'
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-amber-100 text-amber-800'
                  "
                >
                  {{ item.match_reason }}
                </span>
                <span
                  v-if="item.customer.assigned_rep_name"
                  class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-600 text-white"
                >
                  该客户已归属业务员【{{ item.customer.assigned_rep_name }}】
                </span>
                <span
                  v-else
                  class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-200 text-slate-700"
                >
                  当前待分配
                </span>
              </div>

              <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                <span class="font-bold text-slate-900 text-base">
                  {{ item.customer.name || '未填姓名' }}
                </span>
                <span v-if="item.customer.company" class="text-slate-600 font-medium">
                  {{ item.customer.company }}
                </span>
                <span v-if="item.customer.phone_raw" class="text-slate-700 font-mono text-xs sm:text-sm">
                  {{ item.customer.phone_raw }}
                </span>
                <span v-if="item.customer.email" class="text-slate-700 text-xs sm:text-sm">
                  {{ item.customer.email }}
                </span>
              </div>

              <div
                v-if="item.latest_inquiry"
                class="text-xs text-slate-600 bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-100"
              >
                <div class="flex items-center gap-2 mb-1">
                  <span
                    class="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium ring-1 ring-inset"
                    :class="channelBadgeClass(item.latest_inquiry.source_channel)"
                  >
                    {{ channelLabel(item.latest_inquiry.source_channel) }}
                  </span>
                  <span class="text-slate-400">
                    历史共 {{ item.inquiry_count }} 条询盘 · 最近 {{ formatRelativeTime(item.latest_inquiry.created_at) }}
                  </span>
                </div>
                <p class="line-clamp-2 text-slate-700">
                  {{ item.latest_inquiry.content || '（无详细内容）' }}
                </p>
              </div>
            </div>

            <button
              type="button"
              @click="emit('open-customer', item.customer.id)"
              class="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 transition self-start"
            >
              <span>完整时间轴</span>
              <ExternalLink class="w-3.5 h-3.5" />
            </button>
          </div>

          <!-- 追加本次新记录 + 一键复制转发话术 -->
          <div class="mt-3 pt-3 border-t border-slate-100 flex flex-col sm:flex-row gap-2">
            <select
              v-model="appendChannels[item.customer.id]"
              class="sm:w-32 px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option :value="undefined">WhatsApp</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">邮件</option>
              <option value="WP_FORM">独立站表单</option>
            </select>
            <input
              v-model="appendNotes[item.customer.id]"
              type="text"
              placeholder="输入本次 WhatsApp 咨询摘要（选填），点击右侧直接追加并复制转发话术"
              class="flex-1 px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                @click="handleCopyOnly(item)"
                class="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium transition"
                title="仅复制当前话术"
              >
                <Copy class="w-3.5 h-3.5" />
                <span class="hidden sm:inline">仅复制</span>
              </button>
              <button
                type="button"
                :disabled="appendingId === item.customer.id"
                @click="handleAppendAndCopy(item)"
                class="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold shadow-sm transition"
              >
                <Loader2 v-if="appendingId === item.customer.id" class="w-4 h-4 animate-spin" />
                <MessageSquarePlus v-else class="w-4 h-4" />
                <span>追加本次新记录并复制转发话术</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 未命中状态：直接展开轻量快速建档表单 -->
    <div
      v-if="hasSearched && (results.length === 0 || forceCreateMode)"
      class="border-t border-emerald-200 bg-emerald-50/40 p-3.5 sm:p-5"
    >
      <div class="flex items-center justify-between gap-2 mb-3.5">
        <div class="flex items-center gap-2 text-emerald-900">
          <CheckCircle2 class="w-5 h-5 text-emerald-600 shrink-0" />
          <span class="font-semibold text-sm sm:text-base">
            {{ results.length === 0 ? '未命中历史档案，为全新客户！可直接快速建档并分配' : '手动新建独立客户档案' }}
          </span>
        </div>
        <button
          v-if="forceCreateMode && results.length > 0"
          type="button"
          @click="forceCreateMode = false"
          class="text-xs text-slate-600 hover:text-slate-900 underline"
        >
          返回查看命中记录
        </button>
      </div>

      <form @submit.prevent="handleCreateNew" class="space-y-3">
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <input
            v-model="newForm.name"
            type="text"
            placeholder="客户姓名"
            class="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <input
            v-model="newForm.phone"
            type="text"
            placeholder="WhatsApp / 手机号 (如 +1 555-0192)"
            class="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <input
            v-model="newForm.email"
            type="email"
            placeholder="联系邮箱"
            class="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <input
            v-model="newForm.company"
            type="text"
            placeholder="公司名称 / 国家（选填）"
            class="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
          <div class="sm:col-span-2">
            <select
              v-model="newForm.source_channel"
              class="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">邮件</option>
              <option value="WP_FORM">独立站表单</option>
            </select>
          </div>
          <div class="sm:col-span-5">
            <input
              v-model="newForm.content"
              type="text"
              placeholder="沟通需求备注 / 产品型号 / 数量..."
              class="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
          <div class="sm:col-span-3">
            <select
              v-model="newForm.assigned_rep_id"
              class="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="">暂不分配（进入待分配）</option>
              <option v-for="rep in activeReps" :key="rep.id" :value="rep.id">
                分配给：{{ rep.name }}
              </option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <button
              type="submit"
              :disabled="savingNew"
              class="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition"
            >
              <Loader2 v-if="savingNew" class="w-4 h-4 animate-spin" />
              <UserPlus v-else class="w-4 h-4" />
              <span>保存并分配</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  </section>
</template>
