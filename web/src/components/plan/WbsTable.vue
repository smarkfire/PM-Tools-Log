<template>
  <div class="wbs-table" v-loading="loading">
    <el-empty
      v-if="!visibleTasks.length"
      :description="tasks.length ? '没有匹配的任务' : '暂无任务'"
      :image-size="80"
    />

    <div v-else ref="scrollEl" class="wbs-scroll" @scroll.passive="onScroll">
      <div class="wbs-inner" :style="{ minWidth: `${totalWidth}px` }">
        <!-- 表头 -->
        <div class="wbs-head" :style="[gridStyle, { height: `${headerHeight}px` }]">
          <div v-for="col in mergedColumns" :key="col.columnKey" class="wbs-cell">
            {{ columnLabel(col) }}
          </div>
        </div>

        <!-- 虚拟滚动：顶部占位，仅渲染视口内行 -->
        <div v-if="paddingTop" class="wbs-pad" :style="{ height: `${paddingTop}px` }"></div>

        <!-- 数据行 -->
        <div
          v-for="task in renderTasks"
          :key="task.id"
          class="wbs-row"
          :class="{
            'is-selected': task.id === selectedId,
            'is-summary': task.taskType === 'summary',
            'is-milestone': task.taskType === 'milestone',
            'is-warning': warningSet.has(task.id),
            'is-row-bold': isRowBold(task),
            'is-dragging': dragTaskId === task.id,
            'is-drop-before': dropTarget?.taskId === task.id && dropTarget.zone === 'before',
            'is-drop-after': dropTarget?.taskId === task.id && dropTarget.zone === 'after',
            'is-drop-inside': dropTarget?.taskId === task.id && dropTarget.zone === 'inside',
          }"
          :style="[gridStyle, rowStyle(task), { height: `${rowHeight}px` }]"
          :draggable="editable"
          @dragstart="handleDragStart(task, $event)"
          @dragover="handleDragOver(task, $event)"
          @dragleave="handleDragLeave(task, $event)"
          @drop="handleDrop(task, $event)"
          @dragend="handleDragEnd"
          @contextmenu="openContextMenu(task, null, $event)"
        >
          <div
            v-for="col in mergedColumns"
            :key="col.columnKey"
            class="wbs-cell"
            :class="[
              {
                'is-editable': canEditColumn(col),
                'is-cell-selected': isCellSelected(task.id, col.columnKey),
                'is-editing': isEditing(task.id, col.columnKey),
              },
              cellClass(task, col.columnKey),
            ]"
            :style="cellStyle(task, col.columnKey)"
            :title="canEditColumn(col) ? '双击编辑' : undefined"
            @click.stop="onCellClick(task, col, $event)"
            @dblclick.stop="startEdit(task, col)"
            @contextmenu.stop="openContextMenu(task, col.columnKey, $event)"
          >
            <!-- 任务名称：拖拽手柄 + 缩进 + 折叠图标 + 里程碑 -->
            <template v-if="col.columnKey === 'name'">
              <div class="name-cell" :style="{ paddingLeft: `${task.depth * 16}px` }">
                <el-icon v-if="editable" class="drag-handle" :size="12"><Rank /></el-icon>
                <span
                  v-if="hasChildren(task.id)"
                  class="collapse-toggle"
                  @click.stop="toggle(task.id)"
                >
                  <el-icon :size="12">
                    <ArrowRight v-if="isCollapsed(task.id)" />
                    <ArrowDown v-else />
                  </el-icon>
                </span>
                <span v-else class="collapse-placeholder"></span>
                <span v-if="task.taskType === 'milestone'" class="milestone-mark">◆</span>
                <el-icon
                  v-if="warningSet.has(task.id)"
                  class="warning-mark"
                  :size="13"
                  title="该手动任务存在依赖冲突"
                >
                  <Warning />
                </el-icon>

                <el-input
                  v-if="isEditing(task.id, 'name')"
                  v-model="editValue"
                  size="small"
                  class="cell-editor"
                  @keyup.enter="commitEdit(task)"
                  @keyup.esc="cancelEdit"
                  @blur="commitEdit(task)"
                />
                <span v-else class="task-name" :title="task.name">{{ task.name }}</span>
              </div>
            </template>

            <!-- 进度 -->
            <template v-else-if="col.columnKey === 'progress'">
              <div v-if="isEditing(task.id, 'progress')" class="cell-editor-wrap">
                <el-input-number
                  v-model="editValue"
                  :min="0"
                  :max="100"
                  :precision="0"
                  :controls="false"
                  size="small"
                  class="cell-editor"
                  @change="commitEdit(task)"
                  @keyup.enter="commitEdit(task)"
                  @keyup.esc="cancelEdit"
                />
                <span class="editor-suffix">%</span>
              </div>
              <div v-else class="progress-cell">
                <div class="progress-track">
                  <div class="progress-fill" :style="{ width: `${task.progress || 0}%` }"></div>
                </div>
                <span class="progress-text">{{ task.progress || 0 }}%</span>
              </div>
            </template>

            <!-- 优先级 -->
            <template v-else-if="col.columnKey === 'priority'">
              <el-select
                v-if="isEditing(task.id, 'priority')"
                v-model="editValue"
                size="small"
                class="cell-editor"
                @change="commitEdit(task)"
              >
                <el-option
                  v-for="item in PRIORITY_OPTIONS"
                  :key="item.value"
                  :label="item.label"
                  :value="item.value"
                />
              </el-select>
              <span v-else class="priority-text" :class="`priority-${task.priority}`">
                {{ priorityLabel(task.priority) }}
              </span>
            </template>

            <!-- 开始/完成日期 -->
            <template v-else-if="col.columnKey === 'startDate' || col.columnKey === 'endDate'">
              <el-date-picker
                v-if="isEditing(task.id, col.columnKey)"
                v-model="editValue"
                type="date"
                value-format="YYYY-MM-DD"
                size="small"
                class="cell-editor date-editor"
                @change="commitEdit(task)"
                @visible-change="(open: boolean) => { if (!open) commitEdit(task); }"
              />
              <span v-else class="ellipsis">
                {{ (col.columnKey === 'startDate' ? task.startDate : task.endDate) || '—' }}
              </span>
            </template>

            <!-- 工期 -->
            <template v-else-if="col.columnKey === 'durationDays'">
              <div v-if="isEditing(task.id, 'durationDays')" class="cell-editor-wrap">
                <el-input-number
                  v-model="editValue"
                  :min="0"
                  :precision="1"
                  :controls="false"
                  size="small"
                  class="cell-editor"
                  @change="commitEdit(task)"
                  @keyup.enter="commitEdit(task)"
                  @keyup.esc="cancelEdit"
                />
                <span class="editor-suffix">天</span>
              </div>
              <span v-else class="ellipsis">{{ task.durationDays ?? 0 }} 天</span>
            </template>

            <!-- 备注 -->
            <template v-else-if="col.columnKey === 'notes'">
              <el-input
                v-if="isEditing(task.id, 'notes')"
                v-model="editValue"
                type="textarea"
                :rows="2"
                size="small"
                class="cell-editor notes-editor"
                @keyup.esc="cancelEdit"
                @blur="commitEdit(task)"
              />
              <span v-else class="ellipsis" :title="task.notes || ''">{{ task.notes || '—' }}</span>
            </template>

            <!-- 资源：多人折叠展示，点击跳转资源页签 -->
            <template v-else-if="col.columnKey === 'assignees'">
              <div
                class="assignee-cell"
                :title="assigneeDetail(task)"
                @click.stop="openAssignees(task)"
              >
                <template v-if="task.assignees.length">
                  <span
                    v-for="a in visibleAssignees(task)"
                    :key="a.id"
                    class="assignee-chip"
                  >
                    {{ a.displayName || a.username }}
                  </span>
                  <span
                    v-if="task.assignees.length > ASSIGNEE_VISIBLE_COUNT"
                    class="assignee-more"
                  >
                    +{{ task.assignees.length - ASSIGNEE_VISIBLE_COUNT }}
                  </span>
                </template>
                <span v-else class="ellipsis">—</span>
              </div>
            </template>

            <!-- 前置任务（双击编辑依赖） -->
            <template v-else-if="col.columnKey === 'predecessor'">
              <span class="ellipsis" :title="predecessorDetail(task.id)">
                {{ predecessorText(task.id) }}
              </span>
            </template>

            <!-- 其余列（WBS / 自定义列等） -->
            <template v-else>
              <span class="ellipsis" :title="cellText(task, col.columnKey)">
                {{ cellText(task, col.columnKey) }}
              </span>
            </template>
          </div>
        </div>

        <div v-if="paddingBottom" class="wbs-pad" :style="{ height: `${paddingBottom}px` }"></div>
      </div>
    </div>

    <!-- 右键菜单 -->
    <Teleport to="body">
      <div
        v-if="contextMenu.visible"
        class="wbs-context-menu"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
        @mousedown.stop
        @click.stop
      >
        <div class="ctx-item" @click="emitContextAction('add-task')">添加任务</div>
        <div class="ctx-item" @click="emitContextAction('add-subtask')">添加子任务</div>
        <div class="ctx-item" @click="emitContextAction('insert-above')">在上方插入</div>
        <div class="ctx-item" @click="emitContextAction('insert-below')">在下方插入</div>
        <div class="ctx-divider"></div>
        <div class="ctx-item" @click="emitContextAction('add-predecessor')">添加前置任务</div>
        <div class="ctx-item" @click="emitContextAction('add-successor')">添加后置任务</div>
        <div class="ctx-divider"></div>
        <div class="ctx-item" @click="emitContextAction('outdent')">升级层级</div>
        <div class="ctx-item" @click="emitContextAction('indent')">降级层级</div>
        <div class="ctx-item" @click="emitContextAction('toggle-milestone')">
          {{ contextMenu.task?.taskType === 'milestone' ? '取消里程碑' : '设为里程碑' }}
        </div>
        <div class="ctx-divider"></div>
        <div class="ctx-label">单元格样式</div>
        <div class="ctx-item" @click="emitStyleAction('style-bold')">
          加粗<span v-if="ctxStyle.bold" class="ctx-check">✓</span>
        </div>
        <div class="ctx-item" @click="emitStyleAction('style-italic')">
          斜体<span v-if="ctxStyle.italic" class="ctx-check">✓</span>
        </div>
        <div class="ctx-item" @click="emitStyleAction('style-underline')">
          下划线<span v-if="ctxStyle.underline" class="ctx-check">✓</span>
        </div>
        <div class="ctx-item" @click="emitStyleAction('style-strike')">
          删除线<span v-if="ctxStyle.strike" class="ctx-check">✓</span>
        </div>
        <div class="ctx-item" @click="emitStyleAction('style-wrap')">
          自动换行<span v-if="ctxStyle.wrap" class="ctx-check">✓</span>
        </div>
        <div class="ctx-item" @click="emitStyleAction('style-align-left')">
          左对齐<span v-if="ctxStyle.align === 'left'" class="ctx-check">✓</span>
        </div>
        <div class="ctx-item" @click="emitStyleAction('style-align-center')">
          居中<span v-if="ctxStyle.align === 'center'" class="ctx-check">✓</span>
        </div>
        <div class="ctx-item" @click="emitStyleAction('style-align-right')">
          右对齐<span v-if="ctxStyle.align === 'right'" class="ctx-check">✓</span>
        </div>
        <div class="ctx-item" @click="emitStyleAction('style-more')">字体/字号/颜色…</div>
        <div class="ctx-item" @click="emitStyleAction('style-clear')">清除格式</div>
        <div class="ctx-divider"></div>
        <div class="ctx-item is-danger" @click="emitContextAction('delete')">删除任务</div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
  type CSSProperties,
} from 'vue';
import type { PlanCellStyle, PlanColumn, PlanDependency, PlanTask } from '../../types';
import {
  DEFAULT_COLUMN_LABELS,
  DEFAULT_COLUMN_WIDTHS,
  DEFAULT_PLAN_COLUMNS,
} from '../../utils/planColumns';
import { formatLag } from '../../utils/planSchedule';

/** 单元格引用（多选批量设置样式） */
interface PlanCellRef {
  taskId: number;
  columnKey: string;
}

interface TaskPatchPayload {
  taskId: number;
  patch: Record<string, unknown>;
}

interface MovePayload {
  taskId: number;
  parentId: number | null;
  beforeTaskId?: number;
  afterTaskId?: number;
}

interface CellSelectPayload extends PlanCellRef {
  ctrlKey?: boolean;
  shiftKey?: boolean;
}

interface ContextActionPayload {
  action: string;
  task: PlanTask;
  columnKey?: string;
}

interface Props {
  tasks: PlanTask[];
  columns?: PlanColumn[];
  dependencies?: PlanDependency[];
  selectedId?: number | null;
  selectedCell?: PlanCellRef | null;
  /** 多选单元格（Ctrl/Shift 多选时由父级维护） */
  selectedCells?: PlanCellRef[];
  loading?: boolean;
  /** 存在依赖冲突的手动任务 ID（黄色高亮） */
  warningTaskIds?: number[];
  /** 可编辑：控制行内编辑、拖拽、右键菜单 */
  editable?: boolean;
  /** 受控可见行（与甘特图共用同一份 visibleRows）；不传则按 collapsedIds 自行计算 */
  visibleRows?: PlanTask[];
  /** 受控折叠任务 ID（与甘特图共用）；不传则内部维护 */
  collapsedIds?: number[];
  /** 行高（与甘特图一致） */
  rowHeight?: number;
  /** 表头高度（与甘特图时间轴一致） */
  headerHeight?: number;
}

const props = withDefaults(defineProps<Props>(), {
  columns: () => [],
  dependencies: () => [],
  selectedId: null,
  selectedCell: null,
  selectedCells: () => [],
  loading: false,
  warningTaskIds: () => [],
  editable: false,
  visibleRows: undefined,
  collapsedIds: undefined,
  rowHeight: 34,
  headerHeight: 34,
});

const emit = defineEmits<{
  (e: 'select', task: PlanTask): void;
  (e: 'cell-select', payload: CellSelectPayload): void;
  (e: 'update-task', payload: TaskPatchPayload): void;
  (e: 'move-task', payload: MovePayload): void;
  (e: 'context-action', payload: ContextActionPayload): void;
  (e: 'edit-dependencies', payload: { taskId: number; direction: 'predecessor' | 'successor' }): void;
  (e: 'open-assignees', payload: { taskId: number }): void;
  (e: 'toggle-collapse', taskId: number): void;
  (e: 'scroll', scrollTop: number): void;
}>();

const PRIORITY_OPTIONS = [
  { value: 'highest', label: '最高' },
  { value: 'high', label: '高' },
  { value: 'normal', label: '普通' },
  { value: 'low', label: '低' },
  { value: 'lowest', label: '最低' },
  { value: 'none', label: '无' },
];

/** 可编辑列（行内编辑；predecessor 使用依赖弹窗） */
const EDITABLE_KEYS = new Set([
  'name',
  'startDate',
  'endDate',
  'durationDays',
  'progress',
  'priority',
  'notes',
  'predecessor',
]);

const warningSet = computed(() => new Set(props.warningTaskIds));

/** 合并列配置：接口未返回时使用内置默认列 */
const mergedColumns = computed<PlanColumn[]>(() => {
  const source = props.columns.length ? props.columns : DEFAULT_PLAN_COLUMNS;
  return source
    .filter((col) => col.visible)
    .map((col) => ({
      ...col,
      label: col.label || DEFAULT_COLUMN_LABELS[col.columnKey] || col.columnKey,
      width: col.width > 0 ? col.width : DEFAULT_COLUMN_WIDTHS[col.columnKey] || 120,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
});

const totalWidth = computed(() =>
  mergedColumns.value.reduce((sum, col) => sum + (col.width || 120), 0)
);

const gridStyle = computed(() => ({
  gridTemplateColumns: mergedColumns.value.map((col) => `${col.width || 120}px`).join(' '),
}));

function columnLabel(col: PlanColumn) {
  return col.label || DEFAULT_COLUMN_LABELS[col.columnKey] || col.columnKey;
}

function canEditColumn(col: PlanColumn) {
  return props.editable && !col.isCustom && EDITABLE_KEYS.has(col.columnKey);
}

function priorityLabel(priority: string) {
  return PRIORITY_OPTIONS.find((item) => item.value === priority)?.label || priority || '—';
}

// ==================== 折叠（受控时由父级与甘特图共享） ====================
const internalCollapsedIds = ref<Set<number>>(new Set());
const isCollapseControlled = computed(() => props.collapsedIds !== undefined);
const effectiveCollapsedIds = computed(
  () => (props.collapsedIds ? new Set(props.collapsedIds) : internalCollapsedIds.value)
);

const parentIds = computed(
  () => new Set(props.tasks.map((t) => t.parentId).filter((id): id is number => id !== null))
);

function hasChildren(taskId: number) {
  return parentIds.value.has(taskId);
}

function isCollapsed(taskId: number) {
  return effectiveCollapsedIds.value.has(taskId);
}

function toggle(taskId: number) {
  if (isCollapseControlled.value) {
    emit('toggle-collapse', taskId);
    return;
  }
  const next = new Set(internalCollapsedIds.value);
  if (next.has(taskId)) next.delete(taskId);
  else next.add(taskId);
  internalCollapsedIds.value = next;
}

/** 过滤被折叠父级下的后代（任务列表为扁平先序）；受控时直接使用父级可见行 */
const visibleTasks = computed<PlanTask[]>(() => {
  if (props.visibleRows) return props.visibleRows;
  const collapsed = effectiveCollapsedIds.value;
  const result: PlanTask[] = [];
  let skipDepth = -1;
  for (const task of props.tasks) {
    if (skipDepth >= 0) {
      if (task.depth > skipDepth) continue;
      skipDepth = -1;
    }
    result.push(task);
    if (collapsed.has(task.id) && hasChildren(task.id)) {
      skipDepth = task.depth;
    }
  }
  return result;
});

// ==================== 虚拟滚动（仅渲染视口内行） ====================
const OVERSCAN_ROWS = 8;
const scrollTop = ref(0);
const viewportHeight = ref(600);
let viewportObserver: ResizeObserver | null = null;

/** 依据滚动位置计算渲染区间（行区域从表头下方开始） */
const virtualRange = computed(() => {
  const total = visibleTasks.value.length;
  const height = Math.max(1, props.rowHeight);
  const top = Math.max(0, scrollTop.value - props.headerHeight);
  const start = Math.max(0, Math.floor(top / height) - OVERSCAN_ROWS);
  const end = Math.min(total, Math.ceil((top + viewportHeight.value) / height) + OVERSCAN_ROWS);
  return { start: Math.min(start, total), end: Math.max(start, end) };
});

const renderTasks = computed(() =>
  visibleTasks.value.slice(virtualRange.value.start, virtualRange.value.end)
);
const paddingTop = computed(() => virtualRange.value.start * props.rowHeight);
const paddingBottom = computed(
  () => Math.max(0, visibleTasks.value.length - virtualRange.value.end) * props.rowHeight
);

/** 读取滚动容器可视高度与当前位置（首屏、尺寸变化与滚动时刷新） */
function updateViewport() {
  const el = scrollEl.value;
  if (!el) return;
  viewportHeight.value = el.clientHeight;
  scrollTop.value = el.scrollTop;
}

// ==================== 行内编辑 ====================
const editing = ref<{ taskId: number; columnKey: string } | null>(null);
// 编辑中的临时值（兼容字符串/数字/日期）
const editValue = ref<any>('');

function isEditing(taskId: number, columnKey: string) {
  return editing.value?.taskId === taskId && editing.value?.columnKey === columnKey;
}

function startEdit(task: PlanTask, col: PlanColumn) {
  // 前置任务列通过依赖弹窗编辑（支持多前置、类型与延隔）
  if (col.columnKey === 'predecessor') {
    if (!props.editable) return;
    emit('edit-dependencies', { taskId: task.id, direction: 'predecessor' });
    return;
  }
  if (!canEditColumn(col)) return;
  editing.value = { taskId: task.id, columnKey: col.columnKey };
  switch (col.columnKey) {
    case 'startDate':
      editValue.value = task.startDate || null;
      break;
    case 'endDate':
      editValue.value = task.endDate || null;
      break;
    case 'durationDays':
      editValue.value = task.durationDays ?? 0;
      break;
    case 'progress':
      editValue.value = task.progress ?? 0;
      break;
    case 'priority':
      editValue.value = task.priority || 'normal';
      break;
    case 'notes':
      editValue.value = task.notes || '';
      break;
    default:
      editValue.value = task.name;
  }
}

function cancelEdit() {
  editing.value = null;
}

function commitEdit(task: PlanTask) {
  const state = editing.value;
  if (!state || state.taskId !== task.id) return;
  const key = state.columnKey;
  const value = editValue.value;
  editing.value = null;

  const patch: Record<string, unknown> = {};
  switch (key) {
    case 'name': {
      const name = String(value ?? '').trim();
      if (!name) return;
      if (name !== task.name) patch.name = name;
      break;
    }
    case 'startDate':
    case 'endDate': {
      const date = value ? String(value) : null;
      const current = key === 'startDate' ? task.startDate : task.endDate;
      if (date !== (current || null)) patch[key] = date;
      break;
    }
    case 'durationDays': {
      const num = Number(value);
      if (!Number.isFinite(num) || num < 0) return;
      const duration = Math.round(num * 100) / 100;
      if (duration !== task.durationDays) patch.durationDays = duration;
      break;
    }
    case 'progress': {
      const num = Number(value);
      if (!Number.isFinite(num)) return;
      const progress = Math.max(0, Math.min(100, Math.round(num)));
      if (progress !== task.progress) patch.progress = progress;
      break;
    }
    case 'priority': {
      if (value && value !== task.priority) patch.priority = value;
      break;
    }
    case 'notes': {
      const notes = String(value ?? '');
      if (notes !== (task.notes || '')) patch.notes = notes || null;
      break;
    }
    default:
      break;
  }

  if (Object.keys(patch).length) {
    emit('update-task', { taskId: task.id, patch });
  }
}

// ==================== 单元格样式 ====================
/** cellStyles：键为 columnKey，__row__ 为整行样式（稀疏存储，缺失字段按默认渲染） */
function styleMap(task: PlanTask): Record<string, PlanCellStyle> {
  return (task.cellStyles || {}) as Record<string, PlanCellStyle>;
}

/** 行级样式为默认值，单元格级样式覆盖行级（浅合并） */
function mergedCellStyle(task: PlanTask, columnKey: string): PlanCellStyle {
  const map = styleMap(task);
  return { ...(map.__row__ || {}), ...(map[columnKey] || {}) };
}

function cssFromStyle(style: PlanCellStyle): CSSProperties {
  const css: CSSProperties = {};
  if (style.color) css.color = style.color;
  if (style.background) css.backgroundColor = style.background;
  if (style.bold) css.fontWeight = 600;
  if (style.italic) css.fontStyle = 'italic';
  if (style.fontFamily) css.fontFamily = style.fontFamily;
  if (style.fontSize) css.fontSize = `${style.fontSize}px`;
  if (style.underline && style.strike) css.textDecoration = 'underline line-through';
  else if (style.underline) css.textDecoration = 'underline';
  else if (style.strike) css.textDecoration = 'line-through';
  if (style.align === 'center') {
    css.justifyContent = 'center';
    css.textAlign = 'center';
  } else if (style.align === 'right') {
    css.justifyContent = 'flex-end';
    css.textAlign = 'right';
  } else if (style.align === 'left') {
    css.justifyContent = 'flex-start';
    css.textAlign = 'left';
  }
  if (style.wrap) {
    css.whiteSpace = 'normal';
    css.wordBreak = 'break-word';
  }
  return css;
}

/** 行样式：背景作用于整行，避免选中/悬浮态被覆盖 */
function rowStyle(task: PlanTask): CSSProperties {
  const row = styleMap(task).__row__ || {};
  const css: CSSProperties = {};
  if (row.background) css.backgroundColor = row.background;
  return css;
}

function isRowBold(task: PlanTask) {
  return !!styleMap(task).__row__?.bold;
}

function cellClass(task: PlanTask, columnKey: string) {
  const style = mergedCellStyle(task, columnKey);
  return {
    'is-wrap': !!style.wrap,
    'is-align-center': style.align === 'center',
    'is-align-right': style.align === 'right',
  };
}

function cellStyle(task: PlanTask, columnKey: string): CSSProperties {
  const map = styleMap(task);
  const cell = map[columnKey] || {};
  const css = cssFromStyle(mergedCellStyle(task, columnKey));
  // 行背景已在 rowStyle 应用，避免覆盖选中/悬浮态
  if (!cell.background) delete css.backgroundColor;
  return css;
}

// ==================== 单元格展示 ====================
const taskWbsMap = computed(() => {
  const map = new Map<number, string>();
  for (const t of props.tasks) map.set(t.id, t.wbsCode);
  return map;
});

/** 每个任务的前置任务 WBS 文本 */
const predecessorMap = computed(() => {
  const map = new Map<number, string[]>();
  for (const dep of props.dependencies) {
    const wbs = taskWbsMap.value.get(dep.predecessorId);
    if (!wbs) continue;
    const list = map.get(dep.successorId);
    const text = `${wbs}(${dep.depType}${formatLag(dep.lagDays)})`;
    if (list) list.push(text);
    else map.set(dep.successorId, [text]);
  }
  return map;
});

/** 前置任务详情（含任务名，用于 title 提示） */
const predecessorDetailMap = computed(() => {
  const byId = new Map(props.tasks.map((task) => [task.id, task]));
  const map = new Map<number, string[]>();
  for (const dep of props.dependencies) {
    const predecessor = byId.get(dep.predecessorId);
    if (!predecessor) continue;
    const text = `${dep.depType}${formatLag(dep.lagDays)} · ${predecessor.wbsCode} ${predecessor.name}`;
    const list = map.get(dep.successorId);
    if (list) list.push(text);
    else map.set(dep.successorId, [text]);
  }
  return map;
});

function predecessorText(taskId: number) {
  const list = predecessorMap.value.get(taskId);
  return list && list.length ? list.join('、') : '—';
}

function predecessorDetail(taskId: number) {
  const list = predecessorDetailMap.value.get(taskId);
  return list && list.length ? list.join('\n') : '双击添加前置任务';
}

/** 资源列默认只展示 1 人，其余折叠为 +N，避免窄列被截断 */
const ASSIGNEE_VISIBLE_COUNT = 1;

function visibleAssignees(task: PlanTask) {
  return task.assignees.slice(0, ASSIGNEE_VISIBLE_COUNT);
}

function assigneeDetail(task: PlanTask) {
  if (!task.assignees.length) return '点击分配资源';
  return task.assignees
    .map((a) => {
      const name = a.displayName || a.username;
      const parts = [`${name}（${a.allocationPct}%）`];
      if (a.plannedHours !== null) parts.push(`计划 ${a.plannedHours} 小时`);
      if (a.role) parts.push(a.role);
      return parts.join(' · ');
    })
    .join('\n');
}

function openAssignees(task: PlanTask) {
  emit('select', task);
  emit('open-assignees', { taskId: task.id });
}

function cellText(task: PlanTask, columnKey: string) {
  switch (columnKey) {
    case 'wbs':
      return task.wbsCode;
    case 'name':
      return task.name;
    case 'type':
      return task.taskType;
    case 'startDate':
      return task.startDate || '—';
    case 'endDate':
      return task.endDate || '—';
    case 'durationDays':
      return `${task.durationDays ?? 0} 天`;
    case 'priority':
      return priorityLabel(task.priority);
    case 'notes':
      return task.notes || '—';
    default: {
      const value = task.customFields?.[columnKey];
      return value === null || value === undefined || value === '' ? '—' : String(value);
    }
  }
}

// ==================== 选中 ====================
/** 已选单元格集合（含父级传入的多选与主选中单元格） */
const selectedCellKeys = computed(() => {
  const set = new Set<string>();
  for (const cell of props.selectedCells) set.add(`${cell.taskId}:${cell.columnKey}`);
  if (props.selectedCell) set.add(`${props.selectedCell.taskId}:${props.selectedCell.columnKey}`);
  return set;
});

function isCellSelected(taskId: number, columnKey: string) {
  return selectedCellKeys.value.has(`${taskId}:${columnKey}`);
}

function onCellClick(task: PlanTask, col: PlanColumn, event?: MouseEvent) {
  emit('cell-select', {
    taskId: task.id,
    columnKey: col.columnKey,
    ctrlKey: event?.ctrlKey || event?.metaKey,
    shiftKey: event?.shiftKey,
  });
}

// ==================== 拖拽调整层级/顺序 ====================
const dragTaskId = ref<number | null>(null);
const dropTarget = ref<{ taskId: number; zone: 'before' | 'after' | 'inside' } | null>(null);

const taskMap = computed(() => new Map(props.tasks.map((t) => [t.id, t])));

/** 选中行变化时自动展开其祖先，避免新增子任务后选中行不可见 */
watch(
  () => props.selectedId,
  (id) => {
    if (id === null || id === undefined) return;
    if (isCollapseControlled.value) return;
    const next = new Set(internalCollapsedIds.value);
    let parentId = taskMap.value.get(id)?.parentId ?? null;
    let changed = false;
    while (parentId !== null) {
      if (next.delete(parentId)) changed = true;
      parentId = taskMap.value.get(parentId)?.parentId ?? null;
    }
    if (changed) internalCollapsedIds.value = next;
  }
);

/** 判断 target 是否为 dragged 的后代（禁止移动到后代下） */
function isDescendantOf(targetId: number, ancestorId: number) {
  let current = taskMap.value.get(targetId);
  while (current && current.parentId !== null) {
    if (current.parentId === ancestorId) return true;
    current = taskMap.value.get(current.parentId);
  }
  return false;
}

function handleDragStart(task: PlanTask, event: DragEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea, .el-input, .el-select, .el-date-editor')) {
    event.preventDefault();
    return;
  }
  if (!props.editable) return;
  dragTaskId.value = task.id;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(task.id));
  }
}

function handleDragOver(task: PlanTask, event: DragEvent) {
  if (!props.editable || dragTaskId.value === null || task.id === dragTaskId.value) return;
  if (isDescendantOf(task.id, dragTaskId.value)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';

  const row = event.currentTarget as HTMLElement;
  const rect = row.getBoundingClientRect();
  const ratio = (event.clientY - rect.top) / rect.height;
  const zone: 'before' | 'after' | 'inside' =
    ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside';
  if (dropTarget.value?.taskId !== task.id || dropTarget.value.zone !== zone) {
    dropTarget.value = { taskId: task.id, zone };
  }
}

function handleDragLeave(task: PlanTask, event: DragEvent) {
  const row = event.currentTarget as HTMLElement | null;
  const related = event.relatedTarget as Node | null;
  // 在行内部子元素间移动时不清除拖放目标
  if (row && related && row.contains(related)) return;
  if (dropTarget.value?.taskId === task.id) dropTarget.value = null;
}

function handleDrop(task: PlanTask, event: DragEvent) {
  event.preventDefault();
  const taskId = dragTaskId.value;
  const target = dropTarget.value;
  dragTaskId.value = null;
  dropTarget.value = null;
  if (taskId === null || !target || target.taskId !== task.id) return;
  if (taskId === task.id || isDescendantOf(task.id, taskId)) return;

  if (target.zone === 'inside') {
    emit('move-task', { taskId, parentId: task.id });
  } else if (target.zone === 'before') {
    emit('move-task', { taskId, parentId: task.parentId, beforeTaskId: task.id });
  } else {
    emit('move-task', { taskId, parentId: task.parentId, afterTaskId: task.id });
  }
}

function handleDragEnd() {
  dragTaskId.value = null;
  dropTarget.value = null;
}

// ==================== 纵向滚动同步 ====================
const scrollEl = ref<HTMLElement | null>(null);
let suppressScroll = false;
let scrollRaf = 0;

function onScroll() {
  if (suppressScroll) return;
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    scrollTop.value = scrollEl.value?.scrollTop ?? 0;
    viewportHeight.value = scrollEl.value?.clientHeight ?? viewportHeight.value;
    emit('scroll', scrollEl.value?.scrollTop ?? 0);
  });
}

/** 由父级（甘特图滚动）调用，内部标记避免回传形成死循环 */
function setScrollTop(top: number) {
  const el = scrollEl.value;
  if (!el) return;
  const max = Math.max(0, el.scrollHeight - el.clientHeight);
  const next = Math.min(Math.max(0, top), max);
  if (Math.abs(el.scrollTop - next) < 0.5) return;
  suppressScroll = true;
  el.scrollTop = next;
  scrollTop.value = el.scrollTop;
  requestAnimationFrame(() => {
    suppressScroll = false;
    updateViewport();
  });
}

/** 滚动到指定任务行（垂直居中） */
function scrollToTask(taskId: number) {
  const el = scrollEl.value;
  if (!el) return;
  const index = visibleTasks.value.findIndex((task) => task.id === taskId);
  if (index < 0) return;
  const target =
    index * props.rowHeight + props.headerHeight - el.clientHeight / 2 + props.rowHeight / 2;
  setScrollTop(target);
}

defineExpose({ scrollToTask, setScrollTop });

// ==================== 右键菜单 ====================
const contextMenu = ref<{
  visible: boolean;
  x: number;
  y: number;
  task: PlanTask | null;
  columnKey: string | null;
}>({
  visible: false,
  x: 0,
  y: 0,
  task: null,
  columnKey: null,
});

/** 右键目标单元格当前样式（行级 + 单元格级合并，用于菜单勾选态） */
const ctxStyle = computed<PlanCellStyle>(() => {
  const task = contextMenu.value.task;
  if (!task) return {};
  const key = contextMenu.value.columnKey;
  return key ? mergedCellStyle(task, key) : { ...styleMap(task).__row__ };
});

function openContextMenu(task: PlanTask, columnKey: string | null, event: MouseEvent) {
  if (!props.editable) return;
  event.preventDefault();
  event.stopPropagation();
  // 右键未选中的单元格时收敛为单选；已在多选内则保留批量目标
  if (columnKey && !isCellSelected(task.id, columnKey)) {
    emit('cell-select', { taskId: task.id, columnKey });
  }
  const menuWidth = 168;
  const menuHeight = 620;
  contextMenu.value = {
    visible: true,
    x: Math.min(event.clientX, window.innerWidth - menuWidth - 8),
    y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
    task,
    columnKey,
  };
}

function closeContextMenu() {
  if (contextMenu.value.visible) contextMenu.value.visible = false;
}

function emitContextAction(action: string) {
  const { task, columnKey } = contextMenu.value;
  closeContextMenu();
  if (!task) return;
  emit('context-action', { action, task, columnKey: columnKey ?? undefined });
}

function emitStyleAction(action: string) {
  const { task, columnKey } = contextMenu.value;
  closeContextMenu();
  if (!task) return;
  emit('context-action', { action, task, columnKey: columnKey ?? undefined });
}

/** 行数/行高变化后浏览器会收敛滚动位置，同步一次视口状态避免残留空白区 */
watch(
  () => [visibleTasks.value.length, props.rowHeight, props.headerHeight] as const,
  async () => {
    await nextTick();
    updateViewport();
  }
);

onMounted(() => {
  document.addEventListener('mousedown', closeContextMenu);
  document.addEventListener('scroll', closeContextMenu, true);
  updateViewport();
  if (typeof ResizeObserver !== 'undefined' && scrollEl.value) {
    viewportObserver = new ResizeObserver(() => updateViewport());
    viewportObserver.observe(scrollEl.value);
  }
});

onUnmounted(() => {
  document.removeEventListener('mousedown', closeContextMenu);
  document.removeEventListener('scroll', closeContextMenu, true);
  viewportObserver?.disconnect();
  viewportObserver = null;
  if (scrollRaf) cancelAnimationFrame(scrollRaf);
});
</script>

<style scoped>
.wbs-table {
  width: 100%;
  min-height: 120px;
}

.wbs-scroll {
  overflow: auto;
  height: var(--plan-grid-height, calc(100vh - 380px));
  min-height: 300px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  background: var(--bg-card);
}

.wbs-inner {
  width: max-content;
  min-width: 100%;
}

.wbs-head,
.wbs-row {
  display: grid;
  align-items: stretch;
}

/* 虚拟滚动占位块：仅用于撑开滚动高度，不参与表格网格 */
.wbs-pad {
  width: 100%;
  pointer-events: none;
}

.wbs-head {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--fill-light);
  border-bottom: 1px solid var(--border-color);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-regular);
}

.wbs-head .wbs-cell {
  padding: 0 10px;
}

.wbs-row {
  border-bottom: 1px solid var(--border-lighter);
  cursor: pointer;
  transition: background var(--transition-fast);
  background: var(--bg-card);
  position: relative;
}

.wbs-row:last-child {
  border-bottom: none;
}

.wbs-row:hover {
  background: #f5f9ff;
}

.wbs-row.is-selected {
  background: #ecf5ff;
  box-shadow: inset 3px 0 0 var(--primary-color);
}

.wbs-row.is-summary .task-name {
  font-weight: 600;
  color: var(--text-primary);
}

.wbs-row.is-milestone {
  background-image: linear-gradient(90deg, rgba(230, 162, 60, 0.06), transparent 40%);
}

.wbs-row.is-warning {
  background-color: #fdf6ec;
  box-shadow: inset 3px 0 0 var(--warning-color, #e6a23c);
}

.wbs-row.is-warning.is-selected {
  background-color: #fbf0dc;
}

.warning-mark {
  color: var(--warning-color, #e6a23c);
  flex-shrink: 0;
}

.wbs-row.is-dragging {
  opacity: 0.45;
}

.wbs-row.is-drop-before {
  box-shadow: inset 0 2px 0 var(--primary-color);
}

.wbs-row.is-drop-after {
  box-shadow: inset 0 -2px 0 var(--primary-color);
}

.wbs-row.is-drop-inside {
  outline: 2px dashed var(--primary-color);
  outline-offset: -2px;
  background: #ecf5ff;
}

.wbs-cell {
  padding: 4px 10px;
  font-size: 13px;
  color: var(--text-regular);
  display: flex;
  align-items: center;
  min-width: 0;
  border-right: 1px solid var(--border-lighter);
  overflow: hidden;
}

.wbs-cell:last-child {
  border-right: none;
}

.wbs-cell.is-editable {
  cursor: text;
}

.wbs-cell.is-cell-selected {
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
  background: rgba(64, 158, 255, 0.06);
}

.wbs-cell.is-editing {
  overflow: visible;
  position: relative;
  z-index: 3;
  background: var(--bg-card);
}

/* 自动换行：行高固定（与甘特图对齐），内容在单元格内折行显示 */
.wbs-cell.is-wrap {
  align-items: flex-start;
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
  line-height: 1.3;
}

.wbs-cell.is-wrap .ellipsis,
.wbs-cell.is-wrap .task-name {
  white-space: normal;
  overflow: hidden;
  text-overflow: clip;
  overflow-wrap: anywhere;
}

.wbs-cell.is-align-center .name-cell {
  justify-content: center;
}

.wbs-cell.is-align-right .name-cell {
  justify-content: flex-end;
}

.wbs-head .wbs-cell {
  color: var(--text-regular);
  white-space: nowrap;
}

.ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 资源列 */
.assignee-cell {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  width: 100%;
  overflow: hidden;
  cursor: pointer;
}

.assignee-chip {
  font-size: 12px;
  line-height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--fill-light);
  color: var(--text-regular);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 48px;
}

.assignee-more {
  font-size: 12px;
  color: var(--primary-color);
  flex-shrink: 0;
}

/* 任务名称单元格 */
.name-cell {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  width: 100%;
}

.drag-handle {
  color: var(--text-placeholder);
  cursor: grab;
  flex-shrink: 0;
}

.wbs-row:hover .drag-handle {
  color: var(--text-secondary);
}

.collapse-toggle {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--text-secondary);
  border-radius: var(--radius-sm);
}

.collapse-toggle:hover {
  background: var(--border-lighter);
  color: var(--primary-color);
}

.collapse-placeholder {
  width: 16px;
  flex-shrink: 0;
}

.milestone-mark {
  color: var(--warning-color);
  font-size: 11px;
  flex-shrink: 0;
}

.task-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 行内编辑器 */
.cell-editor {
  width: 100%;
}

.cell-editor-wrap {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
}

.editor-suffix {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.cell-editor :deep(.el-input__wrapper),
.cell-editor :deep(.el-textarea__inner) {
  padding: 0 6px;
  font-size: 12px;
}

.date-editor :deep(.el-input__wrapper) {
  padding: 0 4px;
}

.notes-editor :deep(.el-textarea__inner) {
  min-height: 40px !important;
  line-height: 1.4;
}

/* 进度 */
.progress-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.progress-track {
  flex: 1;
  height: 6px;
  min-width: 24px;
  background: var(--border-lighter);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #409eff, #67c23a);
  border-radius: 3px;
}

.progress-text {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
  min-width: 32px;
  text-align: right;
}

/* 优先级 */
.priority-text {
  font-size: 12px;
}
.priority-highest {
  color: var(--danger-color);
  font-weight: 600;
}
.priority-high {
  color: var(--warning-color);
}
.priority-low {
  color: var(--text-secondary);
}
.priority-lowest,
.priority-none {
  color: var(--text-placeholder);
}
</style>

<style>
/* 右键菜单挂载到 body，需使用非 scoped 样式 */
.wbs-context-menu {
  position: fixed;
  z-index: 3000;
  width: 168px;
  padding: 6px;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-light, #e4e7ed);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  font-size: 13px;
  color: var(--text-regular, #606266);
  max-height: calc(100vh - 16px);
  overflow-y: auto;
}

.wbs-context-menu .ctx-item {
  padding: 7px 10px;
  border-radius: 5px;
  cursor: pointer;
  user-select: none;
}

.wbs-context-menu .ctx-item:hover {
  background: #ecf5ff;
  color: var(--primary-color, #409eff);
}

.wbs-context-menu .ctx-item.is-danger:hover {
  background: #fef0f0;
  color: var(--danger-color, #f56c6c);
}

.wbs-context-menu .ctx-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--border-lighter, #ebeef5);
}

.wbs-context-menu .ctx-label {
  padding: 4px 10px 2px;
  font-size: 12px;
  color: var(--text-placeholder, #909399);
  user-select: none;
}

.wbs-context-menu .ctx-check {
  float: right;
  color: var(--primary-color, #409eff);
  font-weight: 600;
}
</style>
