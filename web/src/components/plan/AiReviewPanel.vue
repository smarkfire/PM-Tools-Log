<template>
  <el-drawer
    v-model="visible"
    title="AI 计划质检"
    size="560px"
    append-to-body
    :close-on-click-modal="false"
    class="ai-review-panel"
  >
    <div v-loading="loading" class="ar-body">
      <div v-if="loading && !result" class="ar-loading">
        <el-icon class="is-loading"><Loading /></el-icon>
        <span>正在质检计划…已用时 {{ elapsed }}s</span>
        <span v-if="elapsed >= 30" class="ar-loading-hint">质检耗时较长，请耐心等待。</span>
      </div>

      <el-alert
        v-if="error"
        type="error"
        :closable="false"
        show-icon
        :title="error"
        class="ar-alert"
      />

      <template v-if="result">
        <div class="ar-score-card">
          <el-progress
            type="dashboard"
            :percentage="result.score"
            :width="132"
            :stroke-width="10"
            :color="scoreColor"
          >
            <template #default>
              <div class="ar-score-num" :style="{ color: scoreColor }">{{ result.score }}</div>
              <div class="ar-score-label" :style="{ color: scoreColor }">{{ scoreLabel }}</div>
            </template>
          </el-progress>
          <div class="ar-score-meta">
            <div class="ar-score-title">{{ planName || '项目计划' }} · 质检得分</div>
            <div class="ar-score-tags">
              <el-tag v-if="isFallback" type="warning" effect="plain" size="small">规则模式</el-tag>
              <el-tag v-else type="success" effect="plain" size="small">AI 模式</el-tag>
              <el-tag type="info" effect="plain" size="small">
                任务 {{ result.stats.taskCount }}
              </el-tag>
              <el-tag type="info" effect="plain" size="small">
                问题 {{ result.stats.issueCount }}
              </el-tag>
              <el-tag v-if="result.durationMs" type="info" effect="plain" size="small">
                耗时 {{ (result.durationMs / 1000).toFixed(1) }}s
              </el-tag>
            </div>
            <div class="ar-summary">{{ result.summary || '暂无质检摘要' }}</div>
          </div>
        </div>

        <el-alert
          v-if="isFallback"
          type="warning"
          :closable="false"
          show-icon
          class="ar-alert"
          title="当前为规则模式，质检结果由内置规则生成，仅供参照"
          :description="result.aiError ? `AI 调用未成功：${result.aiError}` : undefined"
        />
        <el-alert
          v-if="result.stats.truncatedTasks"
          type="info"
          :closable="false"
          show-icon
          class="ar-alert"
          title="任务数量超过 300，AI 质检仅抽样分析，规则检查覆盖全部任务。"
        />

        <div class="ar-stats">
          <span
            v-for="item in severityStats"
            :key="item.key"
            class="ar-stat"
            :class="`is-${item.key}`"
          >
            {{ item.label }} {{ item.count }}
          </span>
        </div>

        <div class="ar-filter">
          <span class="ar-filter-label">
            问题列表 {{ filteredIssues.length }} / {{ sortedIssues.length }}
          </span>
          <el-radio-group v-model="severityFilter" size="small">
            <el-radio-button label="all">全部</el-radio-button>
            <el-radio-button label="high">高 {{ severityCount('high') }}</el-radio-button>
            <el-radio-button label="medium">中 {{ severityCount('medium') }}</el-radio-button>
            <el-radio-button label="low">低 {{ severityCount('low') }}</el-radio-button>
          </el-radio-group>
        </div>

        <div v-if="!sortedIssues.length" class="ar-empty">
          <el-empty description="未发现问题，计划质量良好" :image-size="70" />
        </div>
        <div v-else-if="!filteredIssues.length" class="ar-empty">
          <el-empty :description="`当前没有${severityLabel(severityFilter)}级别的问题`" :image-size="70" />
        </div>
        <div v-else class="ar-issues">
          <div
            v-for="(issue, index) in filteredIssues"
            :key="`${issue.code}-${issue.taskId ?? 'p'}-${index}`"
            class="ar-issue"
            :class="[`sev-${issue.severity}`, { clickable: canLocate(issue) }]"
            @click="locate(issue)"
          >
            <div class="ar-issue-head">
              <el-tag size="small" :type="severityTag(issue.severity)" effect="plain">
                {{ severityLabel(issue.severity) }}
              </el-tag>
              <span class="ar-issue-type">{{ typeLabel(issue.type) }}</span>
              <el-tag
                v-if="issue.taskWbs"
                size="small"
                type="info"
                effect="plain"
                class="ar-issue-wbs"
              >
                WBS {{ issue.taskWbs }}
              </el-tag>
              <span v-if="canLocate(issue)" class="ar-issue-locate">
                定位<el-icon><Aim /></el-icon>
              </span>
            </div>
            <div class="ar-issue-message">{{ issue.message }}</div>
            <div v-if="issue.suggestion" class="ar-issue-suggestion">
              建议：{{ issue.suggestion }}
            </div>
          </div>
        </div>
      </template>

      <el-empty
        v-else-if="!loading && !error"
        description="点击「开始质检」生成 AI 质检报告"
        :image-size="80"
      />
    </div>

    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button type="primary" :loading="loading" @click="runReview">
        {{ result ? '重新质检' : '开始质检' }}
      </el-button>
    </template>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { planAiApi } from '../../api';
import type {
  PlanAiIssue,
  PlanAiIssueType,
  PlanAiReviewResult,
  PlanAiSeverity,
} from '../../types';

interface Props {
  modelValue: boolean;
  projectId: number;
  planName?: string;
}

const props = withDefaults(defineProps<Props>(), {
  planName: '',
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'locate', payload: { taskId: number | null; taskWbs: string | null }): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const result = ref<PlanAiReviewResult | null>(null);
const loading = ref(false);
const error = ref('');
const elapsed = ref(0);
const severityFilter = ref<'all' | PlanAiSeverity>('all');
let timer: number | undefined;

const isFallback = computed(() => result.value?.mode === 'fallback');

const severityRank: Record<PlanAiSeverity, number> = { high: 0, medium: 1, low: 2 };

const sortedIssues = computed(() => {
  const issues = [...(result.value?.issues || [])];
  return issues.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
});

const filteredIssues = computed(() => {
  if (severityFilter.value === 'all') return sortedIssues.value;
  return sortedIssues.value.filter((issue) => issue.severity === severityFilter.value);
});

const severityStats = computed(() => {
  const stats = result.value?.stats.bySeverity;
  return [
    { key: 'high' as const, label: '高', count: stats?.high ?? 0 },
    { key: 'medium' as const, label: '中', count: stats?.medium ?? 0 },
    { key: 'low' as const, label: '低', count: stats?.low ?? 0 },
  ];
});

const scoreColor = computed(() => {
  const score = result.value?.score ?? 0;
  if (score >= 90) return '#67c23a';
  if (score >= 75) return '#409eff';
  if (score >= 60) return '#e6a23c';
  return '#f56c6c';
});

const scoreLabel = computed(() => {
  const score = result.value?.score ?? 0;
  if (score >= 90) return '优秀';
  if (score >= 75) return '良好';
  if (score >= 60) return '一般';
  return '待改进';
});

const typeLabels: Record<PlanAiIssueType, string> = {
  structure: '结构',
  schedule: '排期',
  dependency: '依赖',
  resource: '资源',
  milestone: '里程碑',
  deliverable: '交付物',
};

function severityLabel(severity: string): string {
  if (severity === 'high') return '高';
  if (severity === 'medium') return '中';
  if (severity === 'low') return '低';
  return '全部';
}

function severityTag(severity: PlanAiSeverity): 'danger' | 'warning' | 'info' {
  if (severity === 'high') return 'danger';
  if (severity === 'medium') return 'warning';
  return 'info';
}

function typeLabel(type: PlanAiIssueType): string {
  return typeLabels[type] || type;
}

function severityCount(severity: PlanAiSeverity): number {
  return result.value?.stats.bySeverity[severity] ?? 0;
}

function canLocate(issue: PlanAiIssue): boolean {
  return issue.taskId !== null || !!issue.taskWbs;
}

function locate(issue: PlanAiIssue) {
  if (!canLocate(issue)) return;
  emit('locate', { taskId: issue.taskId, taskWbs: issue.taskWbs });
}

function startTimer() {
  stopTimer();
  elapsed.value = 0;
  timer = window.setInterval(() => {
    elapsed.value += 1;
  }, 1000);
}

function stopTimer() {
  if (timer !== undefined) {
    window.clearInterval(timer);
    timer = undefined;
  }
}

onUnmounted(stopTimer);

function isTimeout(err: any): boolean {
  return err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || ''));
}

async function runReview() {
  if (loading.value) return;
  loading.value = true;
  error.value = '';
  severityFilter.value = 'all';
  startTimer();
  try {
    const res = await planAiApi.review(props.projectId);
    result.value = res.data;
    if (res.data.mode === 'fallback') {
      // 顶部警示已展示，这里不再重复弹窗
    }
  } catch (err: any) {
    const status = err?.response?.status;
    if (status === 403) {
      error.value = '无权限质检该项目计划（仅项目成员或项目总监可查看）';
    } else if (isTimeout(err)) {
      error.value = '质检超时（超过 3 分钟），请稍后重试。';
    } else {
      error.value = err?.response?.data?.message || err?.message || '质检失败，请稍后重试';
    }
  } finally {
    loading.value = false;
    stopTimer();
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    result.value = null;
    error.value = '';
    severityFilter.value = 'all';
    runReview();
  }
);
</script>

<style scoped>
.ar-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 200px;
}

.ar-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
  padding: 24px 0;
}

.ar-loading .el-icon {
  color: var(--primary-color);
}

.ar-loading-hint {
  color: var(--el-color-warning);
}

.ar-alert {
  margin: 0;
}

.ar-score-card {
  display: flex;
  align-items: center;
  gap: 18px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
  padding: 14px 16px;
  background: linear-gradient(135deg, #ffffff 0%, var(--fill-light) 100%);
}

.ar-score-num {
  font-size: 34px;
  font-weight: 700;
  line-height: 1.1;
}

.ar-score-label {
  font-size: 12px;
  margin-top: 2px;
}

.ar-score-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ar-score-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.ar-score-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ar-summary {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.ar-stats {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.ar-stat {
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--fill-light);
  color: var(--text-secondary);
}

.ar-stat.is-high {
  background: var(--el-color-danger-light-9, #fef0f0);
  color: var(--el-color-danger);
}

.ar-stat.is-medium {
  background: var(--el-color-warning-light-9, #fdf6ec);
  color: var(--el-color-warning);
}

.ar-stat.is-low {
  background: var(--el-color-info-light-9, #f4f4f5);
  color: var(--el-color-info);
}

.ar-filter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ar-filter-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.ar-issues {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ar-issue {
  border: 1px solid var(--border-lighter);
  border-left: 3px solid var(--border-lighter);
  border-radius: var(--radius-base);
  padding: 10px 12px;
  background: var(--el-color-white);
  transition: border-color var(--transition-base), box-shadow var(--transition-base);
}

.ar-issue.sev-high {
  border-left-color: var(--el-color-danger);
}

.ar-issue.sev-medium {
  border-left-color: var(--el-color-warning);
}

.ar-issue.sev-low {
  border-left-color: var(--el-color-info);
}

.ar-issue.clickable {
  cursor: pointer;
}

.ar-issue.clickable:hover {
  border-color: var(--primary-color);
  box-shadow: var(--shadow-hover);
}

.ar-issue-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ar-issue-type {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.ar-issue-locate {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 12px;
  color: var(--primary-color);
}

.ar-issue-message {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-primary);
}

.ar-issue-suggestion {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.ar-empty {
  padding: 6px 0;
}
</style>
