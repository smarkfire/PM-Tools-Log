<template>
  <el-dialog
    v-model="visible"
    :title="title"
    width="620px"
    class="dep-dialog"
    :close-on-click-modal="false"
  >
    <div v-if="task" class="dep-dialog-sub">
      <el-tag size="small" effect="plain" type="info">WBS {{ task.wbsCode }}</el-tag>
      <span class="dep-dialog-task">{{ task.name }}</span>
    </div>
    <div class="dep-dialog-tip">{{ directionTip }}</div>

    <div class="dep-rows">
      <div v-for="(row, index) in rows" :key="row.key" class="dep-row">
        <el-select
          v-model="row.taskId"
          class="dep-task-select"
          size="small"
          filterable
          :disabled="!editable"
          :placeholder="direction === 'predecessor' ? '选择前置任务' : '选择后置任务'"
        >
          <el-option
            v-for="item in candidateTasks(row)"
            :key="item.id"
            :label="`${item.wbsCode} ${item.name}`"
            :value="item.id"
          />
        </el-select>

        <el-select v-model="row.depType" class="dep-type-select" size="small" :disabled="!editable">
          <el-option
            v-for="item in DEP_TYPE_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>

        <div class="dep-lag-wrap">
          <el-input-number
            v-model="row.lagDays"
            class="dep-lag-input"
            size="small"
            :min="-365"
            :max="365"
            :precision="0"
            :controls="false"
            :disabled="!editable"
          />
          <span class="dep-lag-suffix">天</span>
        </div>

        <el-button
          text
          type="danger"
          size="small"
          :disabled="!editable"
          @click="removeRow(index)"
        >
          删除
        </el-button>
      </div>
    </div>

    <el-button v-if="editable" text type="primary" size="small" @click="addRow">
      <el-icon><Plus /></el-icon>添加一行
    </el-button>

    <template #footer>
      <span class="dep-dialog-footer-tip">依赖类型：FS 完成-开始 / SS 开始-开始 / FF 完成-完成 / SF 开始-完成；延隔可正可负。</span>
      <el-button @click="visible = false">取消</el-button>
      <el-button v-if="editable" type="primary" :loading="saving" @click="submit">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { PlanDependency, PlanTask } from '../../types';
import { DEP_TYPE_OPTIONS } from '../../utils/planSchedule';
import type { DependencyDirection, DependencyOperation } from '../../utils/planSchedule';

interface DepRow {
  key: number;
  id: number | null;
  originalTaskId: number | null;
  originalDepType: string;
  originalLag: number;
  taskId: number | null;
  depType: string;
  lagDays: number;
}

interface Props {
  modelValue: boolean;
  task: PlanTask | null;
  direction: DependencyDirection;
  tasks: PlanTask[];
  dependencies: PlanDependency[];
  editable?: boolean;
  saving?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  editable: false,
  saving: false,
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'submit', operations: DependencyOperation[]): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const title = computed(
  () => (props.direction === 'predecessor' ? '前置任务' : '后置任务')
);
const directionTip = computed(() =>
  props.direction === 'predecessor'
    ? '为当前任务设置一个或多个前置任务：当前任务的日期取决于这些任务的完成/开始时间。'
    : '为当前任务设置一个或多个后置任务：这些任务的日期取决于当前任务的完成/开始时间。'
);

const rows = ref<DepRow[]>([]);
let rowKey = 0;

function nextKey() {
  rowKey += 1;
  return rowKey;
}

function makeRow(init: Partial<DepRow> = {}): DepRow {
  return {
    key: nextKey(),
    id: null,
    originalTaskId: null,
    originalDepType: 'FS',
    originalLag: 0,
    taskId: null,
    depType: 'FS',
    lagDays: 0,
    ...init,
  };
}

/** 打开弹窗时从当前依赖构建可编辑行，并额外追加一行空白行 */
function resetRows() {
  const task = props.task;
  if (!task) {
    rows.value = [];
    return;
  }
  const related =
    props.direction === 'predecessor'
      ? props.dependencies.filter((dep) => dep.successorId === task.id)
      : props.dependencies.filter((dep) => dep.predecessorId === task.id);

  const next: DepRow[] = related.map((dep) => {
    const linkedId = props.direction === 'predecessor' ? dep.predecessorId : dep.successorId;
    return makeRow({
      id: dep.id,
      originalTaskId: linkedId,
      originalDepType: dep.depType,
      originalLag: dep.lagDays,
      taskId: linkedId,
      depType: dep.depType,
      lagDays: dep.lagDays,
    });
  });
  next.push(makeRow());
  rows.value = next;
}

watch(
  () => [props.modelValue, props.task?.id, props.direction] as const,
  ([open]) => {
    if (open) resetRows();
  },
  { immediate: true }
);

const usedTaskIds = computed(
  () => new Set(rows.value.map((row) => row.taskId).filter((id): id is number => id !== null))
);

/** 候选任务：排除当前任务与其它行已选任务（当前行已选任务仍保留，便于展示） */
function candidateTasks(row: DepRow) {
  const anchorId = props.task?.id;
  return props.tasks.filter((task) => {
    if (task.id === anchorId) return false;
    if (task.id === row.taskId) return true;
    return !usedTaskIds.value.has(task.id);
  });
}

function addRow() {
  rows.value.push(makeRow());
}

function removeRow(index: number) {
  rows.value.splice(index, 1);
}

function submit() {
  const task = props.task;
  if (!task) return;

  const filled = rows.value.filter((row) => row.taskId !== null);
  const seen = new Set<number>();
  for (const row of filled) {
    const id = row.taskId as number;
    if (seen.has(id)) {
      ElMessage.warning('同一任务不能重复添加，请检查依赖行');
      return;
    }
    if (id === task.id) {
      ElMessage.warning('任务不能依赖自身');
      return;
    }
    seen.add(id);
  }

  const operations: DependencyOperation[] = [];
  const deletes: DependencyOperation[] = [];
  const updates: DependencyOperation[] = [];
  const creates: DependencyOperation[] = [];

  for (const row of rows.value) {
    const depType = row.depType || 'FS';
    const lagDays = Math.max(-365, Math.min(365, Math.trunc(Number(row.lagDays) || 0)));

    if (row.id !== null) {
      if (row.taskId === null) {
        deletes.push({ kind: 'delete', dependencyId: row.id });
        continue;
      }
      if (row.taskId !== row.originalTaskId) {
        // 更换依赖对象：先删旧依赖，再按新任务创建
        deletes.push({ kind: 'delete', dependencyId: row.id });
        creates.push(buildCreate(task.id, row.taskId, depType, lagDays));
        continue;
      }
      if (depType !== row.originalDepType || lagDays !== row.originalLag) {
        updates.push({ kind: 'update', dependencyId: row.id, depType, lagDays });
      }
      continue;
    }

    if (row.taskId !== null) {
      creates.push(buildCreate(task.id, row.taskId, depType, lagDays));
    }
  }

  if (!deletes.length && !updates.length && !creates.length) {
    ElMessage.info('依赖未发生变化');
    return;
  }

  operations.push(...deletes, ...updates, ...creates);
  emit('submit', operations);
}

function buildCreate(
  anchorId: number,
  linkedId: number,
  depType: string,
  lagDays: number
): DependencyOperation {
  return props.direction === 'predecessor'
    ? {
        kind: 'create',
        predecessorId: linkedId,
        successorId: anchorId,
        depType,
        lagDays,
      }
    : {
        kind: 'create',
        predecessorId: anchorId,
        successorId: linkedId,
        depType,
        lagDays,
      };
}
</script>

<style scoped>
.dep-dialog-sub {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.dep-dialog-task {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dep-dialog-tip {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.6;
  margin-bottom: 12px;
}

.dep-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 8px;
  max-height: 320px;
  overflow: auto;
}

.dep-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dep-task-select {
  flex: 1;
  min-width: 0;
}

.dep-type-select {
  width: 128px;
  flex-shrink: 0;
}

.dep-lag-wrap {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.dep-lag-input {
  width: 64px;
}

.dep-lag-suffix {
  font-size: 12px;
  color: var(--text-secondary);
}

.dep-dialog-footer-tip {
  float: left;
  max-width: 340px;
  text-align: left;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-placeholder);
  padding-top: 6px;
}
</style>
