<template>
  <el-dialog
    v-model="visible"
    title="AI 生成项目计划"
    width="94%"
    top="4vh"
    append-to-body
    class="ai-plan-dialog"
    :close-on-click-modal="false"
    :close-on-press-escape="!generating && !applying"
    :show-close="!generating && !applying"
    @closed="reset"
  >
    <div class="aip">
      <!-- 生成条件 -->
      <template v-if="!draft">
        <el-form label-position="top" class="aip-form">
          <el-form-item label="项目介绍 / 需求" required>
            <el-input
              v-model="form.description"
              type="textarea"
              :rows="7"
              maxlength="8000"
              show-word-limit
              placeholder="请描述项目背景、目标、范围、关键交付物与约束（例如：为新零售客户建设会员中台，包含需求分析、架构设计、开发、测试、上线与培训）"
            />
          </el-form-item>
          <el-row :gutter="12">
            <el-col :xs="24" :sm="12" :md="6">
              <el-form-item label="计划开始（可选）">
                <el-date-picker
                  v-model="form.startDate"
                  type="date"
                  value-format="YYYY-MM-DD"
                  placeholder="开始日期"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="6">
              <el-form-item label="计划结束（可选）">
                <el-date-picker
                  v-model="form.endDate"
                  type="date"
                  value-format="YYYY-MM-DD"
                  placeholder="结束日期"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
            <el-col :xs="12" :sm="6" :md="6">
              <el-form-item label="目标层级">
                <el-select v-model="form.targetDepth" style="width: 100%">
                  <el-option v-for="depth in 6" :key="depth" :label="`${depth} 级`" :value="depth" />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :xs="12" :sm="6" :md="6">
              <el-form-item label="最大任务数">
                <el-input-number
                  v-model="form.maxTasks"
                  :min="10"
                  :max="500"
                  :step="10"
                  controls-position="right"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <div class="aip-tip">
          生成结果仅为草稿，不会直接写入计划；可先预览、编辑并通过「应用草稿」确认。未配置 AI Key 或调用失败时，将自动使用内置规则生成。
        </div>

        <div v-if="generating" class="aip-loading">
          <el-icon class="is-loading"><Loading /></el-icon>
          <span>正在生成计划…已用时 {{ elapsed }}s</span>
          <span v-if="elapsed >= 25" class="aip-loading-hint">
            生成耗时较长，请耐心等待；超过 3 分钟将自动超时。
          </span>
        </div>
        <el-alert
          v-if="timeoutMessage"
          type="error"
          :closable="false"
          show-icon
          :title="timeoutMessage"
        />
        <el-alert
          v-else-if="errorMessage"
          type="error"
          :closable="false"
          show-icon
          :title="errorMessage"
        />
      </template>

      <!-- 草稿预览与编辑 -->
      <template v-else>
        <el-alert
          v-if="isFallback"
          type="warning"
          :closable="false"
          show-icon
          title="当前为规则模式，生成结果仅供参照"
          :description="
            draft.aiError
              ? `AI 调用未成功：${draft.aiError}`
              : '未配置 AI Key 或 AI 调用失败，已使用内置规则生成草稿。'
          "
        />

        <div class="aip-meta">
          <el-tag :type="isFallback ? 'warning' : 'success'" effect="plain" size="small">
            {{ isFallback ? '规则模式' : 'AI 模式' }}
          </el-tag>
          <el-tag size="small" type="info" effect="plain">任务 {{ flatTasks.length }}</el-tag>
          <el-tag size="small" type="info" effect="plain">最大层级 {{ draft.stats.maxDepth }}</el-tag>
          <span class="aip-meta-label">计划名称</span>
          <el-input
            v-model="applyPlanName"
            size="small"
            maxlength="100"
            class="aip-plan-name"
            placeholder="应用后的计划名称"
          />
        </div>

        <div v-if="draft.projectSummary" class="aip-summary">{{ draft.projectSummary }}</div>

        <div class="aip-toolbar">
          <el-button size="small" @click="addRoot">新增一级任务</el-button>
          <template v-if="currentRow">
            <el-button size="small" @click="addChild">添加子任务</el-button>
            <el-button size="small" :disabled="!canOutdent" @click="outdent">升级</el-button>
            <el-button size="small" :disabled="!canIndent" @click="indent">降级</el-button>
            <el-button size="small" type="danger" plain @click="removeRow">删除行</el-button>
          </template>
          <span class="aip-count">选中行后可调整层级或增删任务</span>
        </div>

        <el-table
          :data="treeRows"
          row-key="tempId"
          size="small"
          border
          max-height="380"
          highlight-current-row
          :tree-props="{ children: 'children' }"
          default-expand-all
          class="aip-table"
          @current-change="handleCurrentChange"
        >
          <el-table-column label="任务名称" min-width="230">
            <template #default="{ row }">
              <el-input
                v-model="row.name"
                size="small"
                maxlength="200"
                placeholder="任务名称"
                class="aip-cell-input"
              />
            </template>
          </el-table-column>
          <el-table-column label="类型" width="96">
            <template #default="{ row }">
              <el-select v-model="row.taskType" size="small" @change="onTypeChange(row)">
                <el-option label="任务" value="task" />
                <el-option label="摘要" value="summary" />
                <el-option label="里程碑" value="milestone" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="开始" width="142">
            <template #default="{ row }">
              <el-date-picker
                v-model="row.startDate"
                type="date"
                value-format="YYYY-MM-DD"
                size="small"
                placeholder="开始"
                style="width: 100%"
                @change="onStartChange(row)"
              />
            </template>
          </el-table-column>
          <el-table-column label="结束" width="142">
            <template #default="{ row }">
              <el-date-picker
                v-model="row.endDate"
                type="date"
                value-format="YYYY-MM-DD"
                size="small"
                placeholder="结束"
                style="width: 100%"
                @change="onEndChange(row)"
              />
            </template>
          </el-table-column>
          <el-table-column label="工期" width="88">
            <template #default="{ row }">
              <el-input-number
                v-model="row.durationDays"
                size="small"
                :min="0"
                :max="3650"
                :disabled="row.taskType === 'milestone'"
                controls-position="right"
                style="width: 100%"
              />
            </template>
          </el-table-column>
          <el-table-column label="依赖" min-width="150">
            <template #default="{ row }">
              <span class="aip-cell-text" :title="dependencyText(row)">
                {{ dependencyText(row) }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="资源角色 / 成员" min-width="150">
            <template #default="{ row }">
              <span class="aip-cell-text" :title="resourceText(row)">{{ resourceText(row) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="交付物" min-width="130">
            <template #default="{ row }">
              <span class="aip-cell-text" :title="deliverableText(row)">
                {{ deliverableText(row) }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="备注" min-width="140">
            <template #default="{ row }">
              <span class="aip-cell-text" :title="row.notes || ''">{{ row.notes || '—' }}</span>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="draft.warnings.length" class="aip-warnings">
          <div class="aip-warnings-title">生成提示（{{ draft.warnings.length }} 条）</div>
          <ul>
            <li v-for="(warning, index) in draft.warnings.slice(0, 12)" :key="`${warning.code}-${index}`">
              {{ warning.message }}
            </li>
          </ul>
          <div v-if="draft.warnings.length > 12" class="aip-warnings-more">
            另有 {{ draft.warnings.length - 12 }} 条提示未展示
          </div>
        </div>

        <div class="aip-apply">
          <div class="aip-apply-title">应用方式</div>
          <el-radio-group v-model="mode">
            <el-radio value="append" border>追加到现有计划</el-radio>
            <el-radio value="overwrite" border>覆盖现有计划</el-radio>
          </el-radio-group>
          <el-alert
            v-if="mode === 'overwrite'"
            type="warning"
            :closable="false"
            show-icon
            :title="`覆盖应用将删除现有 ${existingTaskCount} 个任务后写入草稿，需要二次确认。`"
          />
          <el-alert
            v-if="applyError"
            type="error"
            :closable="false"
            show-icon
            :title="applyError"
          />
        </div>
      </template>
    </div>

    <template #footer>
      <el-button :disabled="applying" @click="visible = false">
        {{ draft ? '关闭' : '取消' }}
      </el-button>
      <template v-if="!draft">
        <el-button type="primary" :loading="generating" @click="generate">生成草稿</el-button>
      </template>
      <template v-else>
        <el-button :loading="generating" :disabled="applying" @click="regenerate">
          重新生成
        </el-button>
        <el-button type="primary" :loading="applying" :disabled="generating" @click="applyDraft">
          应用草稿
        </el-button>
      </template>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { planAiApi } from '../../api';
import type {
  PlanAiApplyResult,
  PlanAiDraftTask,
  PlanAiGenerateResult,
} from '../../types';

interface Props {
  modelValue: boolean;
  projectId: number;
  baseVersion: number;
  /** 现有任务数（覆盖应用确认提示用） */
  existingTaskCount?: number;
}

interface DraftRow extends PlanAiDraftTask {
  children?: DraftRow[];
}

const props = withDefaults(defineProps<Props>(), {
  existingTaskCount: 0,
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'applied', result: PlanAiApplyResult): void;
  (e: 'conflict'): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const form = reactive({
  description: '',
  startDate: '',
  endDate: '',
  targetDepth: 4,
  maxTasks: 200,
});

const draft = ref<PlanAiGenerateResult | null>(null);
const flatTasks = ref<DraftRow[]>([]);
const currentRow = ref<DraftRow | null>(null);
const mode = ref<'append' | 'overwrite'>('append');
const applyPlanName = ref('');

const generating = ref(false);
const applying = ref(false);
const elapsed = ref(0);
const timeoutMessage = ref('');
const errorMessage = ref('');
const applyError = ref('');
let timer: number | undefined;

const isFallback = computed(() => draft.value?.mode === 'fallback');

/** 构建父子索引：父任务不存在时视为根任务，保持扁平先序 */
function buildChildrenMap(list: DraftRow[]): Map<string | null, DraftRow[]> {
  const ids = new Set(list.map((task) => task.tempId));
  const map = new Map<string | null, DraftRow[]>();
  for (const task of list) {
    const key = task.parentTempId && ids.has(task.parentTempId) ? task.parentTempId : null;
    const bucket = map.get(key);
    if (bucket) bucket.push(task);
    else map.set(key, [task]);
  }
  return map;
}

const treeRows = computed<DraftRow[]>(() => {
  const map = buildChildrenMap(flatTasks.value);
  const attach = (parentKey: string | null): DraftRow[] =>
    (map.get(parentKey) || []).map((task) => {
      const children = attach(task.tempId);
      if (children.length) task.children = children;
      else delete task.children;
      return task;
    });
  return attach(null);
});

const nameByTempId = computed(
  () => new Map(flatTasks.value.map((task) => [task.tempId, task.name]))
);

const canIndent = computed(() => !!currentRow.value && !!prevSibling(currentRow.value));
const canOutdent = computed(() => !!currentRow.value?.parentTempId);

watch(
  () => props.modelValue,
  (open) => {
    if (open) reset();
  }
);

function reset() {
  form.description = '';
  form.startDate = '';
  form.endDate = '';
  form.targetDepth = 4;
  form.maxTasks = 200;
  draft.value = null;
  flatTasks.value = [];
  currentRow.value = null;
  mode.value = 'append';
  applyPlanName.value = '';
  timeoutMessage.value = '';
  errorMessage.value = '';
  applyError.value = '';
  generating.value = false;
  applying.value = false;
  elapsed.value = 0;
  stopTimer();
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

function errorText(error: any, fallback: string): string {
  return error?.response?.data?.message || error?.message || fallback;
}

function isTimeout(error: any): boolean {
  return error?.code === 'ECONNABORTED' || /timeout/i.test(String(error?.message || ''));
}

/** 调整扁平数组，使其始终为树的先序顺序 */
function reorderDraft() {
  const map = buildChildrenMap(flatTasks.value);
  const result: DraftRow[] = [];
  const walk = (parentKey: string | null) => {
    for (const task of map.get(parentKey) || []) {
      result.push(task);
      walk(task.tempId);
    }
  };
  walk(null);
  flatTasks.value = result;
}

/** 结构变化后同步摘要类型（与后端归一化规则一致） */
function fixSummaryTypes() {
  const childCount = new Map<string, number>();
  for (const task of flatTasks.value) {
    if (task.parentTempId) {
      childCount.set(task.parentTempId, (childCount.get(task.parentTempId) || 0) + 1);
    }
  }
  for (const task of flatTasks.value) {
    const count = childCount.get(task.tempId) || 0;
    if (count > 0 && task.taskType !== 'summary') task.taskType = 'summary';
    else if (count === 0 && task.taskType === 'summary') task.taskType = 'task';
  }
}

function prevSibling(row: DraftRow): DraftRow | null {
  const siblings = flatTasks.value.filter(
    (task) => (task.parentTempId ?? null) === (row.parentTempId ?? null)
  );
  const index = siblings.findIndex((task) => task.tempId === row.tempId);
  return index > 0 ? siblings[index - 1] : null;
}

function handleCurrentChange(row: DraftRow | null) {
  currentRow.value = row || null;
}

let tempSeq = 0;

function createRow(parentTempId: string | null, name: string): DraftRow {
  tempSeq += 1;
  return {
    tempId: `new_${Date.now().toString(36)}_${tempSeq}`,
    parentTempId,
    level: 1,
    name,
    taskType: 'task',
    startDate: null,
    endDate: null,
    durationDays: 1,
    progress: 0,
    priority: 'medium',
    assigneeRoles: [],
    assigneeNames: [],
    deliverables: [],
    dependencies: [],
    notes: null,
  };
}

function addRoot() {
  const row = createRow(null, '新任务');
  flatTasks.value = [...flatTasks.value, row];
  fixSummaryTypes();
  currentRow.value = row;
}

function addChild() {
  const parent = currentRow.value;
  if (!parent) return;
  parent.taskType = 'summary';
  const row = createRow(parent.tempId, '新建子任务');
  flatTasks.value = [...flatTasks.value, row];
  reorderDraft();
  fixSummaryTypes();
  currentRow.value = row;
}

function indent() {
  const row = currentRow.value;
  if (!row) return;
  const prev = prevSibling(row);
  if (!prev) {
    ElMessage.info('当前任务没有同级前序任务，无法降级');
    return;
  }
  row.parentTempId = prev.tempId;
  reorderDraft();
  fixSummaryTypes();
}

function outdent() {
  const row = currentRow.value;
  if (!row || !row.parentTempId) {
    ElMessage.info('当前任务已是一级任务，无法升级');
    return;
  }
  const parent = flatTasks.value.find((task) => task.tempId === row.parentTempId);
  row.parentTempId = parent?.parentTempId ?? null;
  reorderDraft();
  fixSummaryTypes();
}

async function removeRow() {
  const row = currentRow.value;
  if (!row) return;
  const removed = new Set<string>([row.tempId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of flatTasks.value) {
      if (task.parentTempId && removed.has(task.parentTempId) && !removed.has(task.tempId)) {
        removed.add(task.tempId);
        changed = true;
      }
    }
  }
  const count = removed.size;
  if (count > 1) {
    try {
      await ElMessageBox.confirm(
        `任务「${row.name}」及其 ${count - 1} 个子任务将一并移除，是否继续？`,
        '删除草稿任务',
        { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
      );
    } catch {
      return;
    }
  }
  flatTasks.value = flatTasks.value.filter((task) => !removed.has(task.tempId));
  fixSummaryTypes();
  currentRow.value = null;
}

function onTypeChange(row: DraftRow) {
  if (row.taskType === 'milestone') {
    row.durationDays = 0;
    if (row.startDate) row.endDate = row.startDate;
  } else if (!row.durationDays || row.durationDays < 1) {
    row.durationDays = 1;
  }
}

function onStartChange(row: DraftRow) {
  if (row.startDate && row.endDate && row.endDate < row.startDate) {
    row.endDate = row.startDate;
  }
}

function onEndChange(row: DraftRow) {
  if (row.startDate && row.endDate && row.endDate < row.startDate) {
    row.endDate = row.startDate;
  }
}

function dependencyText(row: DraftRow): string {
  if (!row.dependencies.length) return '—';
  return row.dependencies
    .map((dep) => {
      const name = nameByTempId.value.get(dep.predecessorTempId) || '未知任务';
      const lag = dep.lagDays ? `${dep.lagDays > 0 ? '+' : ''}${dep.lagDays}` : '';
      return `${name} ${dep.depType}${lag}`;
    })
    .join('；');
}

function resourceText(row: DraftRow): string {
  const parts: string[] = [];
  if (row.assigneeNames.length) parts.push(row.assigneeNames.join('、'));
  if (row.assigneeRoles.length) parts.push(`角色：${row.assigneeRoles.join('、')}`);
  return parts.join(' / ') || '—';
}

function deliverableText(row: DraftRow): string {
  return row.deliverables.map((item) => item.name).join('、') || '—';
}

/** 序列化为接口入参：层级按树重新计算，parentTempId 与顺序保持一致 */
function serializeTasks(): PlanAiDraftTask[] {
  const map = buildChildrenMap(flatTasks.value);
  const result: PlanAiDraftTask[] = [];
  const walk = (parentKey: string | null, level: number) => {
    for (const task of map.get(parentKey) || []) {
      result.push({
        tempId: task.tempId,
        parentTempId: parentKey,
        level,
        name: task.name.trim() || '未命名任务',
        taskType: task.taskType,
        startDate: task.startDate || null,
        endDate: task.endDate || null,
        durationDays: task.taskType === 'milestone' ? 0 : task.durationDays || 0,
        progress: task.progress ?? 0,
        priority: task.priority || 'medium',
        assigneeRoles: [...task.assigneeRoles],
        assigneeNames: [...task.assigneeNames],
        deliverables: task.deliverables.map((item) => ({
          name: item.name,
          ...(item.description ? { description: item.description } : {}),
        })),
        dependencies: task.dependencies.map((dep) => ({ ...dep })),
        notes: task.notes?.trim() ? task.notes.trim() : null,
      });
      walk(task.tempId, level + 1);
    }
  };
  walk(null, 1);
  return result;
}

async function generate() {
  if (generating.value || applying.value) return;
  if (!form.description.trim()) {
    ElMessage.warning('请填写项目介绍 / 需求描述');
    return;
  }
  if (form.startDate && form.endDate && form.endDate < form.startDate) {
    ElMessage.warning('计划结束日期不能早于开始日期');
    return;
  }

  draft.value = null;
  flatTasks.value = [];
  currentRow.value = null;
  timeoutMessage.value = '';
  errorMessage.value = '';
  applyError.value = '';
  generating.value = true;
  startTimer();

  try {
    const res = await planAiApi.generate(props.projectId, {
      description: form.description.trim(),
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      targetDepth: form.targetDepth,
      maxTasks: form.maxTasks,
      baseVersion: props.baseVersion,
    });
    const data = res.data;
    draft.value = data;
    flatTasks.value = (data.tasks || []).map((task) => ({
      ...task,
      assigneeRoles: [...(task.assigneeRoles || [])],
      assigneeNames: [...(task.assigneeNames || [])],
      deliverables: (task.deliverables || []).map((item) => ({ ...item })),
      dependencies: (task.dependencies || []).map((item) => ({ ...item })),
    }));
    applyPlanName.value = data.planName || '';
    reorderDraft();
    currentRow.value = null;
    if (data.mode === 'fallback') {
      ElMessage.warning('当前为规则模式，生成结果仅供参照');
    }
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 403) {
      errorMessage.value = '无权限生成 AI 计划（仅项目总监、项目经理或小组长可生成）';
    } else if (status === 400) {
      errorMessage.value = errorText(error, '生成条件不合法');
    } else if (isTimeout(error)) {
      timeoutMessage.value = '生成超时（超过 3 分钟），请稍后重试或减少最大任务数。';
    } else {
      errorMessage.value = errorText(error, '生成失败，请稍后重试');
    }
  } finally {
    generating.value = false;
    stopTimer();
  }
}

async function regenerate() {
  if (generating.value || applying.value) return;
  try {
    await ElMessageBox.confirm(
      '重新生成将覆盖当前草稿中的修改，是否继续？',
      '重新生成',
      { type: 'warning', confirmButtonText: '重新生成', cancelButtonText: '取消' }
    );
  } catch {
    return;
  }
  await generate();
}

async function applyDraft() {
  if (!draft.value || applying.value || generating.value) return;
  const tasks = serializeTasks();
  if (!tasks.length) {
    applyError.value = '草稿任务为空，无法应用';
    return;
  }
  if (flatTasks.value.some((task) => !task.name.trim())) {
    applyError.value = '存在任务名称为空的行，请先补充名称';
    return;
  }
  if (mode.value === 'overwrite') {
    try {
      await ElMessageBox.confirm(
        `将删除现有 ${props.existingTaskCount} 个任务并写入 ${tasks.length} 个草稿任务，该操作不可撤销，是否继续？`,
        '覆盖应用确认',
        { type: 'warning', confirmButtonText: '确认覆盖', cancelButtonText: '取消' }
      );
    } catch {
      return;
    }
  }

  applying.value = true;
  applyError.value = '';
  try {
    const res = await planAiApi.apply(props.projectId, {
      baseVersion: props.baseVersion,
      mode: mode.value,
      confirm: mode.value === 'overwrite',
      planName: applyPlanName.value.trim() || undefined,
      tasks,
    });
    const result = res.data;
    ElMessage.success(
      `AI 草稿已应用：新增 ${result.created} 个任务${
        result.deleted ? `，删除 ${result.deleted} 个` : ''
      }`
    );
    emit('applied', result);
    visible.value = false;
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 409) {
      const version = error?.response?.data?.data?.version;
      applyError.value = version
        ? `计划已被他人更新（服务端 v${version}），请刷新后重试。`
        : '计划已被他人更新，请刷新后重试。';
      emit('conflict');
    } else if (status === 403) {
      applyError.value = '无权限应用 AI 草稿（仅项目总监、项目经理或小组长可应用）';
    } else if (status === 400) {
      applyError.value = errorText(error, '草稿格式不正确，请检查后重试');
    } else if (isTimeout(error)) {
      applyError.value = '应用超时，请刷新计划确认是否已写入后再试。';
    } else {
      applyError.value = errorText(error, '应用失败，请稍后重试');
    }
  } finally {
    applying.value = false;
  }
}
</script>

<style scoped>
.aip {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.aip-tip {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  background: var(--fill-light);
  border-radius: var(--radius-base);
  padding: 8px 10px;
}

.aip-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
  padding: 8px 0;
}

.aip-loading .el-icon {
  color: var(--primary-color);
}

.aip-loading-hint {
  color: var(--el-color-warning);
}

.aip-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.aip-meta-label {
  margin-left: 8px;
  font-size: 13px;
  color: var(--text-secondary);
}

.aip-plan-name {
  width: 240px;
}

.aip-summary {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
  background: var(--fill-light);
  border-radius: var(--radius-base);
  padding: 8px 10px;
}

.aip-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.aip-count {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-placeholder);
}

.aip-table :deep(.el-input__wrapper) {
  box-shadow: none;
  background: transparent;
  padding-left: 4px;
  padding-right: 4px;
}

.aip-table :deep(.el-input__wrapper:hover),
.aip-table :deep(.el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1px var(--el-color-primary) inset;
  background: var(--el-color-white);
}

.aip-cell-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: 12px;
}

.aip-warnings {
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  padding: 8px 12px;
  background: var(--el-color-warning-light-9, #fdf6ec);
}

.aip-warnings-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--el-color-warning);
  margin-bottom: 4px;
}

.aip-warnings ul {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-secondary);
}

.aip-warnings-more {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-placeholder);
}

.aip-apply {
  border-top: 1px solid var(--border-lighter);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aip-apply-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
</style>
