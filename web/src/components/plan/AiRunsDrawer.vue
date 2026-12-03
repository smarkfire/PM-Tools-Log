<template>
  <el-drawer
    v-model="visible"
    title="AI 运行记录"
    size="720px"
    append-to-body
    :close-on-click-modal="false"
    class="ai-runs-drawer"
  >
    <div class="ar-toolbar">
      <el-select
        v-model="runTypeFilter"
        size="small"
        clearable
        placeholder="全部类型"
        class="ar-filter-select"
        @change="handleFilterChange"
      >
        <el-option label="生成" value="generate" />
        <el-option label="质检" value="review" />
      </el-select>
      <el-select
        v-model="statusFilter"
        size="small"
        clearable
        placeholder="全部状态"
        class="ar-filter-select"
        @change="handleFilterChange"
      >
        <el-option label="成功" value="success" />
        <el-option label="失败" value="failed" />
      </el-select>
      <el-button size="small" :loading="loading" @click="loadList">
        <el-icon><Refresh /></el-icon>刷新
      </el-button>
      <span class="ar-total">共 {{ total }} 条</span>
    </div>

    <el-alert
      v-if="error"
      type="error"
      :closable="false"
      show-icon
      :title="error"
      class="ar-alert"
    />

    <el-table
      v-loading="loading"
      :data="items"
      size="small"
      border
      class="ar-table"
      empty-text="暂无 AI 运行记录"
      @row-click="openDetail"
    >
      <el-table-column prop="id" label="编号" width="64" />
      <el-table-column label="类型" width="72">
        <template #default="{ row }">
          <el-tag
            size="small"
            :type="row.runType === 'review' ? 'success' : 'primary'"
            effect="plain"
          >
            {{ row.runType === 'review' ? '质检' : '生成' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="72">
        <template #default="{ row }">
          <el-tag size="small" :type="row.status === 'success' ? 'success' : 'danger'" effect="plain">
            {{ row.status === 'success' ? '成功' : '失败' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="provider" label="Provider" width="84">
        <template #default="{ row }">{{ row.provider || '—' }}</template>
      </el-table-column>
      <el-table-column prop="model" label="模型" min-width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ row.model || '—' }}</template>
      </el-table-column>
      <el-table-column label="耗时" width="72">
        <template #default="{ row }">{{ formatDuration(row.durationMs) }}</template>
      </el-table-column>
      <el-table-column label="Tokens" width="82">
        <template #default="{ row }">{{ row.usage ? row.usage.totalTokens : '—' }}</template>
      </el-table-column>
      <el-table-column label="创建人" width="86" show-overflow-tooltip>
        <template #default="{ row }">{{ row.createdByName || '—' }}</template>
      </el-table-column>
      <el-table-column label="创建时间" width="136">
        <template #default="{ row }">{{ formatDateTime(row.createdAt) }}</template>
      </el-table-column>
    </el-table>

    <div v-if="total > 0" class="ar-footer">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[10, 20, 50]"
        layout="total, sizes, prev, pager, next"
        small
        background
        @current-change="loadList"
        @size-change="handleSizeChange"
      />
    </div>

    <!-- 单条运行详情 -->
    <el-dialog
      v-model="detailVisible"
      title="AI 运行详情"
      width="600px"
      append-to-body
      class="ai-run-detail-dialog"
    >
      <div v-loading="detailLoading" class="ard-body">
        <template v-if="detail">
          <el-descriptions :column="2" size="small" border>
            <el-descriptions-item label="编号">#{{ detail.id }}</el-descriptions-item>
            <el-descriptions-item label="类型">
              {{ detail.runType === 'review' ? '质检' : '生成' }}
            </el-descriptions-item>
            <el-descriptions-item label="状态">
              <el-tag
                size="small"
                :type="detail.status === 'success' ? 'success' : 'danger'"
                effect="plain"
              >
                {{ detail.status === 'success' ? '成功' : '失败' }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="Provider">
              {{ detail.provider || '—' }}
            </el-descriptions-item>
            <el-descriptions-item label="模型">{{ detail.model || '—' }}</el-descriptions-item>
            <el-descriptions-item label="耗时">
              {{ formatDuration(detail.durationMs) }}
            </el-descriptions-item>
            <el-descriptions-item label="Token 用量">
              {{ formatUsage(detail.usage) }}
            </el-descriptions-item>
            <el-descriptions-item label="创建人">
              {{ detail.createdByName || '—' }}
            </el-descriptions-item>
            <el-descriptions-item label="创建时间" :span="2">
              {{ formatDateTime(detail.createdAt) }}
            </el-descriptions-item>
            <el-descriptions-item v-if="detail.errorSummary" label="错误摘要" :span="2">
              <span class="ard-error">{{ detail.errorSummary }}</span>
            </el-descriptions-item>
          </el-descriptions>

          <div class="ard-title">输出摘要</div>

          <el-descriptions :column="2" size="small" border>
            <el-descriptions-item label="运行模式">
              {{ modeLabel(detail.summary.mode) }}
            </el-descriptions-item>
            <el-descriptions-item label="警告数">
              {{ detail.summary.warningCount }}
            </el-descriptions-item>

            <template v-if="detail.runType === 'generate'">
              <el-descriptions-item label="计划名称" :span="2">
                {{ detail.summary.planName || '—' }}
              </el-descriptions-item>
              <el-descriptions-item label="任务数">
                {{ numberOrDash(detail.summary.taskCount) }}
              </el-descriptions-item>
              <el-descriptions-item label="最大层级">
                {{ numberOrDash(detail.summary.maxDepth) }}
              </el-descriptions-item>
              <el-descriptions-item label="任务类型分布" :span="2">
                {{ formatDistribution(detail.summary.taskTypes) }}
              </el-descriptions-item>
            </template>

            <template v-else>
              <el-descriptions-item label="评分">
                {{ numberOrDash(detail.summary.score) }}
              </el-descriptions-item>
              <el-descriptions-item label="问题数">
                {{ numberOrDash(detail.summary.issueCount) }}
              </el-descriptions-item>
              <el-descriptions-item label="严重程度分布" :span="2">
                {{ formatSeverity(detail.summary.bySeverity) }}
              </el-descriptions-item>
              <el-descriptions-item label="问题类型分布" :span="2">
                {{ formatDistribution(detail.summary.byType) }}
              </el-descriptions-item>
              <el-descriptions-item label="任务抽样截断">
                {{ detail.summary.truncated ? '是' : '否' }}
              </el-descriptions-item>
              <el-descriptions-item label="质检摘要" :span="2">
                {{ detail.summary.reviewSummary || '—' }}
              </el-descriptions-item>
            </template>
          </el-descriptions>
        </template>
        <el-empty v-else-if="!detailLoading" description="记录不存在" :image-size="70" />
      </div>
      <template #footer>
        <el-button size="small" @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { planAiApi } from '../../api';
import type {
  PlanAiRunDetail,
  PlanAiRunListItem,
  PlanAiRunStatus,
  PlanAiRunType,
} from '../../types';

interface Props {
  modelValue: boolean;
  projectId: number;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const loading = ref(false);
const error = ref('');
const items = ref<PlanAiRunListItem[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(10);
const runTypeFilter = ref<PlanAiRunType | ''>('');
const statusFilter = ref<PlanAiRunStatus | ''>('');

const detailVisible = ref(false);
const detailLoading = ref(false);
const detail = ref<PlanAiRunDetail | null>(null);

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function formatDuration(ms: number | null) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatUsage(usage: { promptTokens: number; completionTokens: number; totalTokens: number } | null) {
  if (!usage) return '—';
  return `输入 ${usage.promptTokens} / 输出 ${usage.completionTokens} / 合计 ${usage.totalTokens}`;
}

function numberOrDash(value: number | null) {
  return value === null || value === undefined ? '—' : value;
}

function modeLabel(mode: string | null) {
  if (mode === 'ai') return 'AI 模式';
  if (mode === 'fallback') return '规则模式';
  return mode || '—';
}

function formatDistribution(dist: Record<string, number> | null) {
  if (!dist) return '—';
  const entries = Object.entries(dist).filter(([, count]) => count > 0);
  if (!entries.length) return '—';
  return entries.map(([key, count]) => `${key}：${count}`).join('，');
}

function formatSeverity(dist: Record<string, number> | null) {
  if (!dist) return '—';
  return `高 ${dist.high ?? 0} / 中 ${dist.medium ?? 0} / 低 ${dist.low ?? 0}`;
}

async function loadList() {
  if (!props.projectId) return;
  loading.value = true;
  error.value = '';
  try {
    const res = await planAiApi.listRuns(props.projectId, {
      page: page.value,
      pageSize: pageSize.value,
      runType: runTypeFilter.value || undefined,
      status: statusFilter.value || undefined,
    });
    const data = res.data;
    items.value = data.items || [];
    total.value = data.total || 0;
    if (!items.value.length && total.value > 0 && page.value > 1) {
      page.value -= 1;
      loading.value = false;
      await loadList();
    }
  } catch (err: any) {
    const status = err?.response?.status;
    items.value = [];
    total.value = 0;
    if (status === 403) {
      error.value = '无权限查看该项目的 AI 运行记录';
    } else {
      error.value = err?.response?.data?.message || err?.message || '加载 AI 运行记录失败';
    }
  } finally {
    loading.value = false;
  }
}

function handleFilterChange() {
  page.value = 1;
  loadList();
}

function handleSizeChange() {
  page.value = 1;
  loadList();
}

async function openDetail(row: PlanAiRunListItem) {
  detailVisible.value = true;
  detailLoading.value = true;
  detail.value = null;
  try {
    const res = await planAiApi.getRun(props.projectId, row.id);
    detail.value = res.data;
  } catch {
    detail.value = null;
  } finally {
    detailLoading.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    page.value = 1;
    detailVisible.value = false;
    detail.value = null;
    loadList();
  }
);
</script>

<style scoped>
.ar-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.ar-filter-select {
  width: 128px;
}

.ar-total {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-secondary);
}

.ar-alert {
  margin-bottom: 12px;
}

.ar-table {
  width: 100%;
}

.ar-table :deep(.el-table__row) {
  cursor: pointer;
}

.ar-footer {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

.ard-body {
  min-height: 160px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ard-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.ard-error {
  color: var(--el-color-danger);
  word-break: break-all;
}
</style>
