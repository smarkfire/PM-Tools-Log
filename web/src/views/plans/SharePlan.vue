<template>
  <div class="share-page">
    <div class="share-shell">
      <!-- 加载中 -->
      <div v-if="state === 'loading'" class="state-card">
        <el-icon class="state-spinner is-loading"><Loading /></el-icon>
        <h1>正在加载分享内容</h1>
        <p>请稍候…</p>
      </div>

      <!-- 失效（不存在 / 过期 / 停用统一文案） -->
      <div v-else-if="state === 'invalid'" class="state-card">
        <el-icon class="state-icon is-invalid"><WarningFilled /></el-icon>
        <h1>分享链接无效或已失效</h1>
        <p>链接不存在、已过期或已被停用，请联系分享人获取新的链接。</p>
      </div>

      <!-- 网络 / 服务异常 -->
      <div v-else-if="state === 'error'" class="state-card">
        <el-icon class="state-icon is-error"><CircleCloseFilled /></el-icon>
        <h1>内容加载失败</h1>
        <p>网络异常或服务暂时不可用，请稍后重试。</p>
        <el-button type="primary" @click="init">重新加载</el-button>
      </div>

      <!-- 密码页 -->
      <div v-else-if="state === 'password'" class="state-card password-card">
        <el-icon class="state-icon is-lock"><Lock /></el-icon>
        <h1>{{ meta?.planName || '项目计划' }}</h1>
        <p class="password-sub">{{ meta?.projectName || '' }} · 该分享需要访问密码</p>
        <div class="password-form">
          <el-input
            v-model="password"
            type="password"
            show-password
            size="large"
            placeholder="请输入访问密码"
            :disabled="unlocking"
            @keyup.enter="unlock"
          />
          <el-button type="primary" size="large" :loading="unlocking" @click="unlock">
            查看计划
          </el-button>
        </div>
        <el-alert
          v-if="passwordError"
          type="error"
          :closable="false"
          show-icon
          class="password-error"
          :title="passwordError"
        />
      </div>

      <!-- 只读内容 -->
      <template v-else-if="state === 'ready' && data">
        <header class="share-header">
          <div class="share-brand">
            <span class="brand-dot"></span>
            <span>MateLog 脉络</span>
            <span class="brand-sep">/</span>
            <span>项目计划分享</span>
          </div>

          <div class="share-head-main">
            <div class="share-head-left">
              <div class="share-project">{{ data.project.name }}</div>
              <h1 class="share-plan">{{ data.plan.name }}</h1>
            </div>
            <div class="share-head-right">
              <el-tag size="small" type="info" effect="plain">只读</el-tag>
              <span class="share-meta">计划起止：{{ rangeText }}</span>
              <span class="share-meta">链接有效期至：{{ formatDateTime(meta?.expiresAt) }}</span>
            </div>
          </div>
        </header>

        <div class="share-toolbar">
          <span class="share-count">共 {{ tasks.length }} 个任务</span>
          <div class="zoom-group">
            <span class="zoom-label">甘特图缩放</span>
            <el-radio-group v-model="zoom" size="small">
              <el-radio-button label="day">日</el-radio-button>
              <el-radio-button label="week">周</el-radio-button>
              <el-radio-button label="month">月</el-radio-button>
            </el-radio-group>
          </div>
        </div>

        <section class="share-card">
          <div class="card-title">任务列表</div>
          <div class="table-scroll">
            <table class="share-table">
              <thead>
                <tr>
                  <th class="col-wbs">WBS</th>
                  <th class="col-name">任务名称</th>
                  <th class="col-type">类型</th>
                  <th class="col-date">开始</th>
                  <th class="col-date">结束</th>
                  <th class="col-duration">工期</th>
                  <th class="col-progress">进度</th>
                  <th v-if="showAssignees" class="col-extra">资源</th>
                  <th v-if="showDeliverables" class="col-extra">交付物</th>
                  <th v-if="showDependencies" class="col-extra">前置依赖</th>
                  <th v-if="showNotes" class="col-notes">备注</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="task in tasks"
                  :key="task.id"
                  :class="{ 'is-selected': task.id === selectedId }"
                  @click="selectTask(task.id)"
                >
                  <td class="col-wbs">{{ task.wbsCode }}</td>
                  <td class="col-name">
                    <span
                      class="task-name"
                      :style="{ paddingLeft: `${task.depth * 16}px` }"
                    >
                      <span class="type-dot" :class="`is-${task.taskType}`"></span>
                      <span class="task-name-text" :title="task.name">{{ task.name }}</span>
                    </span>
                  </td>
                  <td class="col-type">
                    <span class="type-chip" :class="`is-${task.taskType}`">
                      {{ taskTypeLabel(task.taskType) }}
                    </span>
                  </td>
                  <td class="col-date">{{ dateText(task.startDate) }}</td>
                  <td class="col-date">{{ dateText(task.endDate) }}</td>
                  <td class="col-duration">{{ task.durationDays }} 天</td>
                  <td class="col-progress">
                    <div class="progress-wrap">
                      <span class="progress-bar">
                        <span
                          class="progress-inner"
                          :style="{ width: `${progressPct(task.progress)}%` }"
                        ></span>
                      </span>
                      <span class="progress-text">{{ progressPct(task.progress) }}%</span>
                    </div>
                  </td>
                  <td v-if="showAssignees" class="col-extra">
                    <div class="tag-stack">
                      <el-tag
                        v-for="(assignee, index) in task.assignees || []"
                        :key="index"
                        size="small"
                        effect="plain"
                        type="info"
                      >
                        {{ assignee.displayName
                        }}<template v-if="assignee.role"> · {{ assignee.role }}</template>
                      </el-tag>
                      <span v-if="!(task.assignees && task.assignees.length)" class="text-muted">—</span>
                    </div>
                  </td>
                  <td v-if="showDeliverables" class="col-extra">
                    <div class="tag-stack">
                      <el-tag
                        v-for="deliverable in task.deliverables || []"
                        :key="deliverable.id"
                        size="small"
                        effect="plain"
                        type="success"
                        :title="deliverable.description || deliverable.name"
                      >
                        {{ deliverable.name }}
                      </el-tag>
                      <span
                        v-if="!(task.deliverables && task.deliverables.length)"
                        class="text-muted"
                      >
                        —
                      </span>
                    </div>
                  </td>
                  <td v-if="showDependencies" class="col-extra">
                    <div class="dep-list">
                      <span
                        v-for="dep in dependenciesFor(task.id)"
                        :key="dep.id"
                        class="dep-item"
                        :title="dependencyText(dep)"
                      >
                        {{ dependencyText(dep) }}
                      </span>
                      <span v-if="!dependenciesFor(task.id).length" class="text-muted">—</span>
                    </div>
                  </td>
                  <td v-if="showNotes" class="col-notes">
                    <span class="notes-text" :title="task.notes || ''">
                      {{ task.notes || '—' }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="!tasks.length" class="card-empty">该计划暂无可展示的任务</div>
        </section>

        <section v-if="ganttTasks.length" class="share-card">
          <div class="card-title">甘特图</div>
          <div class="gantt-panel">
            <div class="gantt-labels">
              <div class="gantt-labels-head">任务</div>
              <div class="gantt-labels-body">
                <div
                  class="gantt-labels-inner"
                  :style="{ transform: `translateY(-${ganttScrollTop}px)` }"
                >
                  <div
                    v-for="task in ganttTasks"
                    :key="task.id"
                    class="gantt-label-row"
                    :class="{ 'is-selected': task.id === selectedId }"
                    :style="{ height: `${GANTT_ROW_HEIGHT}px` }"
                    @click="selectTask(task.id)"
                  >
                    <span
                      class="gantt-label-name"
                      :title="`${task.wbsCode} ${task.name}`"
                      :style="{ paddingLeft: `${task.depth * 10}px` }"
                    >
                      {{ task.wbsCode }} {{ task.name }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
            <GanttChart
              class="share-gantt"
              :rows="ganttTasks"
              :dependencies="data.dependencies"
              :selected-id="selectedId"
              :editable="false"
              :settings="ganttSettings"
              @select="selectTask"
              @scroll="onGanttScroll"
            />
          </div>
        </section>
        <section v-else class="share-card">
          <div class="card-title">甘特图</div>
          <div class="card-empty">暂无带日期的任务，无法绘制甘特图</div>
        </section>

        <footer class="share-footer">
          <span>本页面为只读分享，不提供任何编辑入口</span>
          <span>内容由 MateLog 脉络提供</span>
        </footer>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import GanttChart from '../../components/plan/GanttChart.vue';
import { publicPlanShareApi } from '../../api';
import type {
  PlanDependency,
  PlanGanttSettings,
  PlanGanttZoom,
  PlanSharePublicMeta,
  PlanTask,
  PublicPlanData,
  PublicPlanTask,
} from '../../types';

type PageState = 'loading' | 'invalid' | 'error' | 'password' | 'ready';
type FetchResult = 'ok' | 'unauthorized' | 'invalid' | 'error';

const route = useRoute();
const token = computed(() => String(route.params.token || ''));
const ticketKey = computed(() => `plan-share-ticket:${token.value}`);

const state = ref<PageState>('loading');
const meta = ref<PlanSharePublicMeta | null>(null);
const data = ref<PublicPlanData | null>(null);

const password = ref('');
const passwordError = ref('');
const unlocking = ref(false);

const zoom = ref<PlanGanttZoom>('day');
const selectedId = ref<number | null>(null);
const ganttScrollTop = ref(0);

/** 与 GanttChart 行高保持一致，用于左侧任务名同步滚动 */
const GANTT_ROW_HEIGHT = 34;

const tasks = computed(() => data.value?.tasks || []);
const rangeText = computed(() => {
  const start = data.value?.plan.startDate || '—';
  const end = data.value?.plan.endDate || '—';
  return `${start} 至 ${end}`;
});

/** 公开数据按 scope 裁剪：字段不存在表示未授权展示 */
const showAssignees = computed(
  () => tasks.value.length > 0 && tasks.value[0].assignees !== undefined
);
const showDeliverables = computed(
  () => tasks.value.length > 0 && tasks.value[0].deliverables !== undefined
);
const showNotes = computed(() => tasks.value.length > 0 && tasks.value[0].notes !== undefined);
const showDependencies = computed(() => (data.value?.dependencies.length || 0) > 0);

const taskById = computed(() => {
  const map = new Map<number, PublicPlanTask>();
  for (const task of tasks.value) map.set(task.id, task);
  return map;
});

const dependenciesBySuccessor = computed(() => {
  const map = new Map<number, PlanDependency[]>();
  for (const dep of data.value?.dependencies || []) {
    const list = map.get(dep.successorId) || [];
    list.push(dep);
    map.set(dep.successorId, list);
  }
  return map;
});

/** 甘特图只读数据：补齐 PlanTask 必填字段并保留层级 */
const ganttTasks = computed<PlanTask[]>(() =>
  tasks.value
    .filter((task) => task.startDate || task.endDate)
    .map((task) => ({
      id: task.id,
      parentId: task.parentId,
      wbsCode: task.wbsCode,
      depth: task.depth,
      sortOrder: task.sortOrder,
      name: task.name,
      taskType: task.taskType,
      startDate: task.startDate,
      endDate: task.endDate,
      durationDays: task.durationDays,
      progress: task.progress,
      priority: task.priority,
      scheduleMode: 'manual',
      isCollapsed: false,
      notes: task.notes ?? null,
      cellStyles: {},
      customFields: {},
      assignees: (task.assignees || []).map((assignee, index) => ({
        id: index + 1,
        userId: index + 1,
        username: assignee.displayName,
        displayName: assignee.displayName,
        allocationPct: 100,
        plannedHours: null,
        role: assignee.role,
      })),
      deliverables: task.deliverables || [],
      links: [],
    }))
);

const ganttSettings = computed<Partial<PlanGanttSettings>>(() => ({
  zoom: zoom.value,
  rowHeight: GANTT_ROW_HEIGHT,
  barColorBy: 'taskType',
  labelFields: ['name'],
  showDependencies: showDependencies.value,
  showTodayLine: true,
  showWeekend: true,
  showProgress: true,
  showMilestones: true,
}));

function httpStatus(error: unknown): number | null {
  const status = (error as { response?: { status?: number } })?.response?.status;
  return typeof status === 'number' ? status : null;
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (num: number) => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function dateText(value: string | null) {
  return value || '—';
}

function taskTypeLabel(type: string) {
  if (type === 'summary') return '汇总';
  if (type === 'milestone') return '里程碑';
  return '任务';
}

function progressPct(value: number) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

function selectTask(taskId: number) {
  selectedId.value = taskId;
}

function onGanttScroll(scrollTop: number) {
  ganttScrollTop.value = scrollTop;
}

function dependenciesFor(taskId: number) {
  return dependenciesBySuccessor.value.get(taskId) || [];
}

function dependencyText(dep: PlanDependency) {
  const predecessor = taskById.value.get(dep.predecessorId);
  const label = predecessor
    ? `${predecessor.wbsCode} ${predecessor.name}`
    : `#${dep.predecessorId}`;
  return dep.lagDays
    ? `${label} · ${dep.depType} +${dep.lagDays} 天`
    : `${label} · ${dep.depType}`;
}

/** 拉取只读数据；401 表示票据无效，410 表示链接失效 */
async function fetchData(ticket: string | null): Promise<FetchResult> {
  try {
    const res = await publicPlanShareApi.getData(token.value, ticket);
    const payload = res.data?.data;
    if (!payload) return 'invalid';
    data.value = payload;
    state.value = 'ready';
    return 'ok';
  } catch (error) {
    const status = httpStatus(error);
    if (status === 401) return 'unauthorized';
    if (status === 410 || status === 404) return 'invalid';
    return 'error';
  }
}

async function init() {
  state.value = 'loading';
  data.value = null;
  meta.value = null;
  passwordError.value = '';
  selectedId.value = null;

  if (!token.value) {
    state.value = 'invalid';
    return;
  }

  try {
    const res = await publicPlanShareApi.getMeta(token.value);
    meta.value = res.data?.data || null;
  } catch (error) {
    const status = httpStatus(error);
    state.value = status === 410 || status === 404 ? 'invalid' : 'error';
    return;
  }

  if (!meta.value) {
    state.value = 'invalid';
    return;
  }

  // 无密码分享：直接取数
  if (!meta.value.requiresPassword) {
    const result = await fetchData(null);
    if (result === 'invalid') state.value = 'invalid';
    else if (result === 'error') state.value = 'error';
    else if (result === 'unauthorized') state.value = 'password';
    return;
  }

  // 有密码分享：尝试使用 sessionStorage 中的票据（刷新后仍可查看）
  const ticket = sessionStorage.getItem(ticketKey.value);
  if (ticket) {
    const result = await fetchData(ticket);
    if (result === 'ok') return;
    sessionStorage.removeItem(ticketKey.value);
    if (result === 'invalid') {
      state.value = 'invalid';
      return;
    }
    if (result === 'error') {
      state.value = 'error';
      return;
    }
  }
  state.value = 'password';
}

async function unlock() {
  if (!password.value) {
    passwordError.value = '请输入访问密码';
    return;
  }
  unlocking.value = true;
  passwordError.value = '';
  try {
    const res = await publicPlanShareApi.unlock(token.value, password.value);
    const ticket = res.data?.data?.ticket;
    if (!ticket) {
      passwordError.value = '解锁失败，请重试';
      return;
    }
    sessionStorage.setItem(ticketKey.value, ticket);
    password.value = '';
    const result = await fetchData(ticket);
    if (result === 'ok') return;
    if (result === 'unauthorized') {
      sessionStorage.removeItem(ticketKey.value);
      passwordError.value = '访问凭证已失效，请重新输入密码';
    } else if (result === 'invalid') {
      state.value = 'invalid';
    } else {
      state.value = 'error';
    }
  } catch (error) {
    const status = httpStatus(error);
    if (status === 401) {
      passwordError.value = '访问密码错误，请重新输入';
    } else if (status === 429) {
      const retryAfter = Number(
        (error as { response?: { headers?: Record<string, string> } })?.response?.headers?.[
          'retry-after'
        ] || 0
      );
      const minutes = retryAfter > 0 ? Math.max(1, Math.ceil(retryAfter / 60)) : 15;
      passwordError.value = `访问尝试过于频繁，已临时锁定，请约 ${minutes} 分钟后再试`;
    } else if (status === 410 || status === 404) {
      state.value = 'invalid';
    } else {
      passwordError.value = '解锁失败，请稍后重试';
    }
  } finally {
    unlocking.value = false;
  }
}

onMounted(init);
</script>

<style scoped>
.share-page {
  min-height: 100vh;
  background: var(--bg-page);
  padding: 20px 16px 28px;
}

.share-shell {
  max-width: 1360px;
  margin: 0 auto;
}

/* ============ 状态页 ============ */
.state-card {
  max-width: 460px;
  margin: 12vh auto 0;
  padding: 36px 32px;
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-base);
  text-align: center;
}

.state-card h1 {
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 8px;
}

.state-card p {
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-secondary);
}

.state-spinner {
  font-size: 30px;
  color: var(--primary-color);
  margin-bottom: 12px;
}

.state-icon {
  font-size: 40px;
  margin-bottom: 12px;
}

.state-icon.is-invalid {
  color: var(--warning-color);
}

.state-icon.is-error {
  color: var(--danger-color);
}

.state-icon.is-lock {
  color: var(--primary-color);
}

.password-card {
  padding-top: 32px;
}

.password-sub {
  margin-bottom: 18px;
}

.password-form {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}

.password-form .el-button {
  flex: none;
}

.password-error {
  text-align: left;
}

/* ============ 顶部 ============ */
.share-header {
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  padding: 18px 20px;
  margin-bottom: 14px;
}

.share-brand {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 12px;
}

.brand-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--primary-color);
}

.brand-sep {
  color: var(--text-placeholder);
}

.share-head-main {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.share-project {
  font-size: 13px;
  color: var(--text-secondary);
  margin-bottom: 2px;
}

.share-plan {
  font-size: 22px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--text-primary);
  word-break: break-word;
}

.share-head-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.share-meta {
  line-height: 1.5;
}

/* ============ 工具栏 ============ */
.share-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.share-count {
  font-size: 13px;
  color: var(--text-secondary);
}

.zoom-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.zoom-label {
  font-size: 12px;
  color: var(--text-secondary);
}

/* ============ 卡片 ============ */
.share-card {
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  margin-bottom: 14px;
  overflow: hidden;
}

.card-title {
  padding: 12px 18px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  border-bottom: 1px solid var(--border-lighter);
  background: var(--fill-light);
}

.card-empty {
  padding: 28px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--text-placeholder);
}

/* ============ 任务表 ============ */
.table-scroll {
  overflow-x: auto;
}

.share-table {
  width: 100%;
  min-width: 900px;
  border-collapse: collapse;
  font-size: 13px;
}

.share-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg-card);
  color: var(--text-regular);
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-light);
}

.share-table td {
  padding: 9px 12px;
  border-bottom: 1px solid var(--border-lighter);
  color: var(--text-regular);
  vertical-align: top;
}

.share-table tbody tr {
  cursor: pointer;
  transition: background var(--transition-fast);
}

.share-table tbody tr:hover {
  background: #f5f9ff;
}

.share-table tbody tr.is-selected {
  background: #ecf5ff;
}

.share-table tbody tr:last-child td {
  border-bottom: none;
}

.col-wbs {
  width: 78px;
  white-space: nowrap;
  color: var(--text-secondary);
}

.col-name {
  min-width: 220px;
}

.col-type {
  width: 78px;
}

.col-date {
  width: 96px;
  white-space: nowrap;
}

.col-duration {
  width: 70px;
  white-space: nowrap;
}

.col-progress {
  width: 150px;
}

.col-extra {
  min-width: 130px;
}

.col-notes {
  min-width: 160px;
  max-width: 240px;
}

.task-name {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.task-name-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.type-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--primary-color);
}

.type-dot.is-summary {
  background: var(--text-primary);
}

.type-dot.is-milestone {
  background: var(--warning-color);
  border-radius: 1px;
  transform: rotate(45deg);
}

.type-chip {
  display: inline-block;
  padding: 0 6px;
  font-size: 11px;
  line-height: 18px;
  border-radius: var(--radius-sm);
  color: var(--text-regular);
  background: var(--fill-light);
  border: 1px solid var(--border-light);
  white-space: nowrap;
}

.type-chip.is-summary {
  color: var(--text-primary);
  font-weight: 600;
}

.type-chip.is-milestone {
  color: #b88230;
  border-color: #f5dab1;
  background: #fdf6ec;
}

.progress-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}

.progress-bar {
  position: relative;
  flex: 1;
  height: 6px;
  border-radius: 3px;
  background: var(--border-lighter);
  overflow: hidden;
}

.progress-inner {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--primary-color);
}

.progress-text {
  flex: none;
  width: 38px;
  text-align: right;
  font-size: 12px;
  color: var(--text-secondary);
}

.tag-stack {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.dep-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dep-item {
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notes-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}

.text-muted {
  color: var(--text-placeholder);
}

/* 甘特图：左侧任务名 + 右侧只读图，纵向滚动同步 */
.gantt-panel {
  --plan-grid-height: 460px;
  display: flex;
  align-items: stretch;
}

.gantt-labels {
  flex: 0 0 220px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border-lighter);
}

.gantt-labels-head {
  height: 34px;
  flex: none;
  display: flex;
  align-items: center;
  padding: 0 12px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-regular);
  background: var(--fill-light);
  border-bottom: 1px solid var(--border-color);
}

.gantt-labels-body {
  position: relative;
  height: calc(var(--plan-grid-height) - 34px);
  min-height: 266px;
  overflow: hidden;
}

.gantt-labels-inner {
  will-change: transform;
}

.gantt-label-row {
  display: flex;
  align-items: center;
  padding: 0 10px;
  border-bottom: 1px solid var(--border-lighter);
  cursor: pointer;
  font-size: 12px;
  color: var(--text-regular);
  transition: background var(--transition-fast);
}

.gantt-label-row:hover {
  background: #f5f9ff;
}

.gantt-label-row.is-selected {
  background: #ecf5ff;
}

.gantt-label-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.share-gantt {
  flex: 1 1 auto;
  min-width: 0;
}

/* ============ 页脚 ============ */
.share-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 4px 0;
  font-size: 12px;
  color: var(--text-placeholder);
}

@media (max-width: 768px) {
  .share-page {
    padding: 12px 10px 20px;
  }

  .share-header {
    padding: 14px 14px;
  }

  .share-plan {
    font-size: 18px;
  }

  .share-head-right {
    align-items: flex-start;
  }

  .share-gantt {
    --plan-grid-height: 360px;
  }

  .gantt-panel {
    --plan-grid-height: 360px;
  }

  .gantt-labels {
    flex-basis: 132px;
  }

  .gantt-labels-body {
    height: calc(var(--plan-grid-height) - 34px);
  }

  .state-card {
    margin-top: 8vh;
    padding: 28px 20px;
  }

  .password-form {
    flex-direction: column;
  }

  .password-form .el-button {
    width: 100%;
  }
}
</style>
