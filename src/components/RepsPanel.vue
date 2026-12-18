<script setup lang="ts">
import { reactive, ref } from 'vue';
import { UserPlus, Pencil, Check, X, Trash2, Loader2, Users, Mail } from 'lucide-vue-next';
import { api } from '@/api/client';
import type { SalesRep } from '@/types/crm';

defineProps<{
  reps: SalesRep[];
}>();

const emit = defineEmits<{
  (e: 'changed'): void;
  (e: 'toast', message: string, type?: 'success' | 'error' | 'info'): void;
}>();

const creating = ref(false);
const newRep = reactive({
  name: '',
  email: '',
  wecom_userid: '',
  feishu_openid: '',
});

const editingId = ref<number | null>(null);
const editForm = reactive({
  name: '',
  email: '',
  wecom_userid: '',
  feishu_openid: '',
});
const busyId = ref<number | null>(null);

async function handleCreate() {
  if (!newRep.name.trim()) {
    emit('toast', '请输入业务员姓名', 'error');
    return;
  }
  creating.value = true;
  try {
    await api.createRep({
      name: newRep.name.trim(),
      email: newRep.email.trim() || undefined,
      wecom_userid: newRep.wecom_userid.trim() || undefined,
      feishu_openid: newRep.feishu_openid.trim() || undefined,
    });
    newRep.name = '';
    newRep.email = '';
    newRep.wecom_userid = '';
    newRep.feishu_openid = '';
    emit('toast', '已添加业务员', 'success');
    emit('changed');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '添加失败', 'error');
  } finally {
    creating.value = false;
  }
}

function startEdit(rep: SalesRep) {
  editingId.value = rep.id;
  editForm.name = rep.name;
  editForm.email = rep.email || '';
  editForm.wecom_userid = rep.wecom_userid || '';
  editForm.feishu_openid = rep.feishu_openid || '';
}

async function saveEdit(id: number) {
  if (!editForm.name.trim()) {
    emit('toast', '业务员姓名不能为空', 'error');
    return;
  }
  busyId.value = id;
  try {
    await api.updateRep(id, {
      name: editForm.name.trim(),
      email: editForm.email.trim() || null,
      wecom_userid: editForm.wecom_userid.trim() || null,
      feishu_openid: editForm.feishu_openid.trim() || null,
    });
    editingId.value = null;
    emit('toast', '已更新业务员信息', 'success');
    emit('changed');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '更新失败', 'error');
  } finally {
    busyId.value = null;
  }
}

async function toggleActive(rep: SalesRep) {
  busyId.value = rep.id;
  try {
    const next = rep.is_active ? 0 : 1;
    await api.updateRep(rep.id, { is_active: next });
    emit('toast', next ? `已启用【${rep.name}】` : `已停用【${rep.name}】`, 'success');
    emit('changed');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '状态切换失败', 'error');
  } finally {
    busyId.value = null;
  }
}

async function handleDelete(rep: SalesRep) {
  if (!window.confirm(`确定要删除业务员【${rep.name}】吗？`)) return;
  busyId.value = rep.id;
  try {
    await api.deleteRep(rep.id);
    emit('toast', `已删除业务员【${rep.name}】`, 'success');
    emit('changed');
  } catch (err) {
    emit('toast', err instanceof Error ? err.message : '删除失败', 'error');
  } finally {
    busyId.value = null;
  }
}
</script>

<template>
  <div class="space-y-5">
    <!-- 新增业务员表单 -->
    <form
      @submit.prevent="handleCreate"
      class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm"
    >
      <h3 class="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
        <UserPlus class="w-4 h-4 text-indigo-600" />
        <span>新增业务员</span>
      </h3>
      <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <input
          v-model="newRep.name"
          type="text"
          placeholder="业务员姓名（必填，如：Vicky）"
          class="sm:col-span-2 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <input
          v-model="newRep.email"
          type="email"
          placeholder="业务员邮箱（用于一键/自动转发询盘邮件）"
          class="sm:col-span-4 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <input
          v-model="newRep.wecom_userid"
          type="text"
          placeholder="企微 UserID（选填）"
          class="sm:col-span-2 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <input
          v-model="newRep.feishu_openid"
          type="text"
          placeholder="飞书 OpenID（选填）"
          class="sm:col-span-2 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <button
          type="submit"
          :disabled="creating"
          class="sm:col-span-2 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition"
        >
          <Loader2 v-if="creating" class="w-4 h-4 animate-spin" />
          <span>添加</span>
        </button>
      </div>
    </form>

    <!-- 业务员列表 -->
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div v-if="reps.length === 0" class="p-10 text-center text-slate-500">
        <Users class="w-10 h-10 text-slate-300 mx-auto mb-2" />
        <p class="text-sm font-medium text-slate-700">还没有添加任何业务员</p>
        <p class="text-xs text-slate-400 mt-1">添加后即可在“待分配询盘”中下拉分配并一键转发邮件</p>
      </div>

      <div v-else class="divide-y divide-slate-100">
        <div
          v-for="rep in reps"
          :key="rep.id"
          class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition"
        >
          <!-- 编辑态 -->
          <div v-if="editingId === rep.id" class="flex-1 grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              v-model="editForm.name"
              type="text"
              placeholder="姓名"
              class="px-3 py-1.5 rounded-lg border border-indigo-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <input
              v-model="editForm.email"
              type="email"
              placeholder="业务员邮箱"
              class="px-3 py-1.5 rounded-lg border border-indigo-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <input
              v-model="editForm.wecom_userid"
              type="text"
              placeholder="企微 UserID"
              class="px-3 py-1.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <input
              v-model="editForm.feishu_openid"
              type="text"
              placeholder="飞书 OpenID"
              class="px-3 py-1.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <!-- 展示态 -->
          <div v-else class="flex items-center gap-3 min-w-0">
            <div
              class="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0"
              :class="
                rep.is_active
                  ? 'bg-indigo-100 text-indigo-700'
                  : 'bg-slate-200 text-slate-500'
              "
            >
              {{ rep.name.slice(0, 2) }}
            </div>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="font-semibold text-sm sm:text-base truncate"
                  :class="rep.is_active ? 'text-slate-900' : 'text-slate-400 line-through'"
                >
                  {{ rep.name }}
                </span>
                <span
                  class="px-2 py-0.5 rounded-full text-[11px] font-medium"
                  :class="
                    rep.is_active
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-500'
                  "
                >
                  {{ rep.is_active ? '在职可分配' : '已停用' }}
                </span>
                <span class="text-xs text-slate-400">
                  名下 {{ rep.customer_count ?? 0 }} 客户 · 本周 {{ rep.week_assigned_count ?? 0 }}
                </span>
              </div>
              <div class="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span v-if="rep.email" class="inline-flex items-center gap-1 text-indigo-700 font-medium">
                  <Mail class="w-3.5 h-3.5" />
                  {{ rep.email }}
                </span>
                <span v-else class="text-amber-600">未填邮箱（点右侧编辑补充后可邮件直发）</span>
                <span v-if="rep.wecom_userid">企微：{{ rep.wecom_userid }}</span>
                <span v-if="rep.feishu_openid">飞书：{{ rep.feishu_openid }}</span>
              </div>
            </div>
          </div>

          <!-- 操作按钮 -->
          <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <template v-if="editingId === rep.id">
              <button
                type="button"
                :disabled="busyId === rep.id"
                @click="saveEdit(rep.id)"
                class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
              >
                <Check class="w-3.5 h-3.5" />
                保存
              </button>
              <button
                type="button"
                @click="editingId = null"
                class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs hover:bg-slate-100"
              >
                <X class="w-3.5 h-3.5" />
                取消
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                :disabled="busyId === rep.id"
                @click="toggleActive(rep)"
                class="px-3 py-1.5 rounded-lg border text-xs font-medium transition"
                :class="
                  rep.is_active
                    ? 'border-amber-200 text-amber-700 hover:bg-amber-50'
                    : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                "
              >
                {{ rep.is_active ? '停用' : '启用' }}
              </button>
              <button
                type="button"
                @click="startEdit(rep)"
                class="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-indigo-600 hover:border-indigo-200 transition"
                title="编辑"
              >
                <Pencil class="w-4 h-4" />
              </button>
              <button
                v-if="(rep.customer_count ?? 0) === 0"
                type="button"
                :disabled="busyId === rep.id"
                @click="handleDelete(rep)"
                class="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 transition"
                title="删除"
              >
                <Trash2 class="w-4 h-4" />
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
