<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  BarChart3,
  Download,
  DatabaseBackup,
  Upload,
  Loader2,
  ExternalLink,
  Trophy,
  Globe2,
  Megaphone,
  FileSpreadsheet,
} from 'lucide-vue-next';
import { api } from '@/api/client';
import type { AnalyticsData } from '@/types/crm';
import { formatAdsLabel, getCountryMeta } from '@/utils/format';

const emit = defineEmits<{
  (e: 'imported'): void;
  (e: 'toast', message: string, type?: 'success' | 'error' | 'info'): void;
}>();

const dateRange = ref<'7d' | '30d' | 'all' | 'custom'>('30d');
const dateFrom = ref('');
const dateTo = ref('');
const loading = ref(true);
const exportingInquiries = ref(false);
const exportingCustomers = ref(false);
const backingUp = ref(false);
const importing = ref(false);
const data = ref<AnalyticsData | null>(null);

const maxRepInquiries = computed(() =>
  Math.max(1, ...(data.value?.by_rep.map((r) => r.inquiry_count) ?? [1]))
);
const maxSourceCount = computed(() =>
  Math.max(1, ...(data.value?.by_source.map((s) => s.count) ?? [1]))
);
const maxPageCount = computed(() =>
  Math.max(1, ...(data.value?.by_landing_page.map((p) => p.count) ?? [1]))
);
const maxCountryCount = computed(() =>
  Math.max(1, ...(data.value?.by_country.map((c) => c.count) ?? [1]))
);

function currentDateParams() {
  if (dateRange.value === 'custom' && (dateFrom.value || dateTo.value)) {
    return {
      date_from: dateFrom.value || undefined,
      date_to: dateTo.value || undefined,
    };
  }
  return {
    date_range: dateRange.value === 'custom' ? 'all' : dateRange.value,
  };
}

async function loadAnalytics() {
  loading.value = true;
  try {
    const res = await api.getAnalytics(currentDateParams());
    data.value = res.analytics;
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '加载复盘数据失败', 'error');
  } finally {
    loading.value = false;
  }
}

watch([dateRange, dateFrom, dateTo], () => {
  if (dateRange.value !== 'custom' || dateFrom.value || dateTo.value) {
    loadAnalytics();
  }
});

onMounted(loadAnalytics);

async function handleExportInquiries() {
  exportingInquiries.value = true;
  try {
    await api.exportCsv({
      status: 'all',
      mode: 'inquiries',
      ...currentDateParams(),
    });
    emit('toast', '询盘明细报表（含广告落地页与归属业务员）已导出', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '导出失败', 'error');
  } finally {
    exportingInquiries.value = false;
  }
}

async function handleExportCustomers() {
  exportingCustomers.value = true;
  try {
    await api.exportCsv({
      status: 'all',
      mode: 'customers',
      ...currentDateParams(),
    });
    emit('toast', '客户档案汇总 CSV 已导出', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '导出失败', 'error');
  } finally {
    exportingCustomers.value = false;
  }
}

async function handleDownloadBackup() {
  backingUp.value = true;
  try {
    await api.downloadBackupJson();
    emit('toast', '整库完整 JSON 备份已下载，建议妥善本地存档', 'success');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '备份失败', 'error');
  } finally {
    backingUp.value = false;
  }
}

function downloadImportTemplate() {
  const bom = '\uFEFF';
  const csv = [
    '姓名,邮箱,电话,公司,国家,业务员,备注',
    'Jean Dupont,jean@acme-france.fr,+33612345678,Acme France SAS,法国 (France),Vicky,老客户防撞单底库',
  ].join('\r\n');
  const blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'solotrade-import-template.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function parseCsvLines(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.length > 0));
}

async function handleCsvFileSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  importing.value = true;
  try {
    const text = await file.text();
    const matrix = parseCsvLines(text);
    if (matrix.length < 2) {
      emit('toast', 'CSV 文件为空或缺少数据行', 'error');
      return;
    }
    const headers = matrix[0].map((h) => h.toLowerCase());
    const findCol = (keys: string[]) =>
      headers.findIndex((h) => keys.some((k) => h.includes(k)));

    const iName = findCol(['姓名', 'name', '客户']);
    const iEmail = findCol(['邮箱', 'email', 'mail']);
    const iPhone = findCol(['电话', '手机', 'whatsapp', 'phone', 'tel']);
    const iCompany = findCol(['公司', 'company']);
    const iCountry = findCol(['国家', 'country']);
    const iRep = findCol(['业务员', '归属', 'rep', 'sales']);
    const iNotes = findCol(['备注', 'note', '需求']);

    const rows = matrix.slice(1).map((cols) => ({
      name: iName >= 0 ? cols[iName] : undefined,
      email: iEmail >= 0 ? cols[iEmail] : undefined,
      phone: iPhone >= 0 ? cols[iPhone] : undefined,
      company: iCompany >= 0 ? cols[iCompany] : undefined,
      country: iCountry >= 0 ? cols[iCountry] : undefined,
      rep_name: iRep >= 0 ? cols[iRep] : undefined,
      notes: iNotes >= 0 ? cols[iNotes] : undefined,
    }));

    const res = await api.importCustomersCsv(rows);
    emit(
      'toast',
      `导入完成：新增 ${res.created} 位客户，合并既有 ${res.merged} 条，跳过空行 ${res.skipped} 条`,
      'success'
    );
    emit('imported');
    await loadAnalytics();
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '导入失败', 'error');
  } finally {
    importing.value = false;
    input.value = '';
  }
}
</script>

<template>
  <div class="space-y-5">
    <!-- 顶部周期切换 & 导出备份工具栏 -->
    <div class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-4">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <BarChart3 class="w-5 h-5 text-indigo-600" />
          <h3 class="text-base font-bold text-slate-900">询盘周报 / 月报复盘与数据备份</h3>
          <div class="flex items-center gap-1 bg-slate-100 p-1 rounded-xl ml-0 sm:ml-2">
            <button
              v-for="opt in [
                { v: '7d', label: '本周 (近7天)' },
                { v: '30d', label: '本月 (近30天)' },
                { v: 'all', label: '全部时间' },
                { v: 'custom', label: '自定义日期' },
              ]"
              :key="opt.v"
              type="button"
              @click="dateRange = opt.v as '7d' | '30d' | 'all' | 'custom'"
              class="px-2.5 py-1 rounded-lg text-xs font-semibold transition"
              :class="
                dateRange === opt.v
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              "
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            :disabled="exportingInquiries"
            @click="handleExportInquiries"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm transition"
          >
            <Loader2 v-if="exportingInquiries" class="w-3.5 h-3.5 animate-spin" />
            <FileSpreadsheet v-else class="w-3.5 h-3.5" />
            <span>导出询盘明细 (CSV)</span>
          </button>
          <button
            type="button"
            :disabled="exportingCustomers"
            @click="handleExportCustomers"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-700 text-xs font-semibold transition"
          >
            <Loader2 v-if="exportingCustomers" class="w-3.5 h-3.5 animate-spin" />
            <Download v-else class="w-3.5 h-3.5" />
            <span>导出客户汇总 (CSV)</span>
          </button>
          <button
            type="button"
            :disabled="backingUp"
            @click="handleDownloadBackup"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold transition"
            title="下载完整数据库 JSON 快照到本地留底"
          >
            <Loader2 v-if="backingUp" class="w-3.5 h-3.5 animate-spin" />
            <DatabaseBackup v-else class="w-3.5 h-3.5 text-indigo-600" />
            <span>整库数据备份 (JSON)</span>
          </button>
        </div>
      </div>

      <!-- 自定义日期区间选择 -->
      <div v-if="dateRange === 'custom'" class="flex flex-wrap items-center gap-2 text-xs pt-1">
        <span class="text-slate-500 font-medium">自定义区间：</span>
        <input
          v-model="dateFrom"
          type="date"
          class="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <span class="text-slate-400">至</span>
        <input
          v-model="dateTo"
          type="date"
          class="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>
    </div>

    <div v-if="loading && !data" class="py-16 flex justify-center">
      <Loader2 class="w-7 h-7 text-indigo-600 animate-spin" />
    </div>

    <template v-else-if="data">
      <!-- 周期汇总指标 -->
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p class="text-xs text-slate-500">有效询盘总数</p>
          <p class="text-2xl font-bold text-slate-900 mt-1">{{ data.summary.total_inquiries }}</p>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p class="text-xs text-slate-500">独立客户数</p>
          <p class="text-2xl font-bold text-indigo-600 mt-1">{{ data.summary.unique_customers }}</p>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p class="text-xs text-slate-500">付费广告 / UTM 询盘</p>
          <p class="text-2xl font-bold text-violet-600 mt-1">{{ data.summary.ads_inquiries }}</p>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p class="text-xs text-slate-500">防撞单拦截</p>
          <p class="text-2xl font-bold text-amber-600 mt-1">{{ data.summary.duplicate_blocks }}</p>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p class="text-xs text-slate-500">已成交客户</p>
          <p class="text-2xl font-bold text-emerald-600 mt-1">{{ data.summary.won_customers }}</p>
        </div>
      </div>

      <!-- 四大复盘排行榜 -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <!-- 1. 业务员询盘排行 -->
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Trophy class="w-4 h-4 text-amber-500" />
              <span>业务员分配与询盘排行</span>
            </h4>
            <span class="text-xs text-slate-400">按询盘数降序</span>
          </div>

          <div v-if="data.by_rep.length === 0" class="text-xs text-slate-400 py-6 text-center">
            该时间段暂无分配数据
          </div>
          <div v-else class="space-y-3">
            <div v-for="(rep, idx) in data.by_rep" :key="`${rep.rep_id}-${rep.rep_name}`" class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <div class="flex items-center gap-2">
                  <span
                    class="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold"
                    :class="
                      idx === 0
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-600'
                    "
                  >
                    {{ idx + 1 }}
                  </span>
                  <span class="font-semibold text-slate-800">{{ rep.rep_name }}</span>
                </div>
                <div class="flex items-center gap-2 text-slate-500">
                  <span><strong class="text-slate-900">{{ rep.inquiry_count }}</strong> 条询盘</span>
                  <span>· {{ rep.customer_count }} 客户</span>
                  <span v-if="rep.quoted_count > 0" class="text-indigo-600">报价 {{ rep.quoted_count }}</span>
                  <span v-if="rep.won_count > 0" class="text-emerald-600 font-semibold">成交 {{ rep.won_count }}</span>
                </div>
              </div>
              <div class="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  class="h-full rounded-full transition-all"
                  :class="rep.rep_id === null ? 'bg-rose-400' : 'bg-indigo-500'"
                  :style="{ width: `${Math.round((rep.inquiry_count / maxRepInquiries) * 100)}%` }"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- 2. 广告与渠道来源分布 -->
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Megaphone class="w-4 h-4 text-violet-600" />
              <span>询盘渠道与广告来源分布</span>
            </h4>
            <span class="text-xs text-slate-400">自动识别 Google / Meta Ads</span>
          </div>

          <div v-if="data.by_source.length === 0" class="text-xs text-slate-400 py-6 text-center">
            该时间段暂无询盘
          </div>
          <div v-else class="space-y-3">
            <div v-for="src in data.by_source" :key="src.label" class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-slate-800 flex items-center gap-1.5">
                  <span
                    v-if="src.isAds"
                    class="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px] font-bold"
                  >
                    ADS
                  </span>
                  {{ src.label }}
                </span>
                <span class="font-semibold text-slate-900">{{ src.count }} 条</span>
              </div>
              <div class="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  class="h-full rounded-full"
                  :class="src.isAds ? 'bg-violet-500' : 'bg-sky-500'"
                  :style="{ width: `${Math.round((src.count / maxSourceCount) * 100)}%` }"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- 3. 热门广告落地页 / 产品页排行 -->
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <ExternalLink class="w-4 h-4 text-indigo-600" />
              <span>广告落地页 / 热门页面排行</span>
            </h4>
            <span class="text-xs text-slate-400">追踪各语种落地页转化</span>
          </div>

          <div v-if="data.by_landing_page.length === 0" class="text-xs text-slate-400 py-6 text-center">
            暂无落地页数据
          </div>
          <div v-else class="space-y-2.5">
            <div v-for="pg in data.by_landing_page" :key="`${pg.path}-${pg.utmSource}`" class="space-y-1">
              <div class="flex items-center justify-between gap-2 text-xs">
                <div class="min-w-0 flex items-center gap-1.5">
                  <span
                    v-if="pg.utmSource"
                    class="shrink-0 px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px] font-bold"
                  >
                    {{ formatAdsLabel(pg.utmSource) }}
                  </span>
                  <a
                    :href="pg.sampleUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="truncate text-slate-700 hover:text-indigo-700 hover:underline font-mono"
                    :title="pg.sampleUrl"
                  >
                    {{ pg.path }}
                  </a>
                </div>
                <span class="shrink-0 font-semibold text-slate-900">{{ pg.count }} 条</span>
              </div>
              <div class="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  class="h-full rounded-full"
                  :class="pg.utmSource ? 'bg-violet-500' : 'bg-indigo-400'"
                  :style="{ width: `${Math.round((pg.count / maxPageCount) * 100)}%` }"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- 4. 来源国家分布 Top 12 -->
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Globe2 class="w-4 h-4 text-emerald-600" />
              <span>客户国家/地区分布</span>
            </h4>
            <span class="text-xs text-slate-400">按国际区号自动识别</span>
          </div>

          <div v-if="data.by_country.length === 0" class="text-xs text-slate-400 py-6 text-center">
            暂无国家分布数据
          </div>
          <div v-else class="space-y-2.5">
            <div v-for="c in data.by_country" :key="c.country" class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-slate-800">
                  {{ getCountryMeta(c.country).flag }} {{ c.country }}
                </span>
                <span class="font-semibold text-slate-900">{{ c.count }} 位客户</span>
              </div>
              <div class="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  class="h-full rounded-full bg-emerald-500"
                  :style="{ width: `${Math.round((c.count / maxCountryCount) * 100)}%` }"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 老客户 CSV 批量导入底库 -->
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="space-y-1">
          <h4 class="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Upload class="w-4 h-4 text-indigo-600" />
            <span>老客户底库 CSV 批量导入（防老客户撞单）</span>
          </h4>
          <p class="text-xs text-slate-500">
            支持导入历史客户表格（列头包含：姓名、邮箱、电话、公司、国家、业务员、备注），自动按防撞单规则清洗去重入库。
          </p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            @click="downloadImportTemplate"
            class="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            下载 CSV 模板
          </button>
          <label
            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer transition"
          >
            <Loader2 v-if="importing" class="w-3.5 h-3.5 animate-spin" />
            <Upload v-else class="w-3.5 h-3.5" />
            <span>{{ importing ? '导入中...' : '选择 CSV 文件导入' }}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              class="hidden"
              :disabled="importing"
              @change="handleCsvFileSelected"
            />
          </label>
        </div>
      </div>
    </template>
  </div>
</template>
