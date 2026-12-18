<script setup lang="ts">
import { ref } from 'vue';
import { ShieldCheck, Lock, ArrowRight, Loader2 } from 'lucide-vue-next';
import { api } from '@/api/client';

const emit = defineEmits<{
  (e: 'logged-in'): void;
}>();

const password = ref('');
const loading = ref(false);
const errorMsg = ref('');

async function handleSubmit() {
  if (!password.value.trim()) {
    errorMsg.value = '请输入管理员密码';
    return;
  }
  loading.value = true;
  errorMsg.value = '';
  try {
    await api.login(password.value);
    emit('logged-in');
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '登录失败';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 px-4 py-8">
    <div class="w-full max-w-md">
      <div class="bg-white/95 backdrop-blur rounded-2xl shadow-2xl border border-white/20 p-7 sm:p-8">
        <div class="flex flex-col items-center text-center mb-7">
          <div class="w-14 h-14 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-500/30 mb-4">
            <ShieldCheck class="w-8 h-8" />
          </div>
          <h1 class="text-2xl font-bold text-slate-900 tracking-tight">SoloTrade CRM</h1>
          <p class="text-sm text-slate-500 mt-1.5">外贸独立站防撞单与询盘分发工作台</p>
        </div>

        <form @submit.prevent="handleSubmit" class="space-y-4">
          <div>
            <label for="admin-pwd" class="block text-sm font-medium text-slate-700 mb-1.5">
              管理员密码
            </label>
            <div class="relative">
              <Lock class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="admin-pwd"
                v-model="password"
                type="password"
                autocomplete="current-password"
                placeholder="请输入后台访问密码"
                class="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 focus:bg-white transition"
              />
            </div>
          </div>

          <div
            v-if="errorMsg"
            class="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-700"
          >
            {{ errorMsg }}
          </div>

          <button
            type="submit"
            :disabled="loading"
            class="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-60 text-white font-semibold text-base shadow-md shadow-indigo-600/20 transition"
          >
            <Loader2 v-if="loading" class="w-5 h-5 animate-spin" />
            <span>{{ loading ? '验证中...' : '进入工作台' }}</span>
            <ArrowRight v-if="!loading" class="w-4 h-4" />
          </button>
        </form>

        <p class="text-xs text-slate-400 text-center mt-6">
          登录成功后将保持 30 天免登录状态 · 建议添加到手机主屏幕快速访问
        </p>
      </div>
    </div>
  </div>
</template>
