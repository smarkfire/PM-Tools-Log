<template>
  <div class="gantt-chart">
    <div v-if="!rows.length" class="gantt-empty">暂无可见任务</div>

    <div v-else ref="scrollEl" class="gantt-scroll" @scroll.passive="onScroll">
      <div class="gantt-inner" :style="{ width: `${timelineWidth}px` }">
        <!-- 时间轴表头（两层：期间 + 刻度） -->
        <div class="gantt-head" :style="{ height: `${HEADER_HEIGHT}px` }">
          <div class="gantt-head-row gantt-head-top">
            <div
              v-for="group in topGroups"
              :key="group.key"
              class="gantt-head-cell is-period"
              :style="{ left: `${group.x}px`, width: `${group.width}px` }"
            >
              {{ group.label }}
            </div>
          </div>
          <div class="gantt-head-row gantt-head-bottom">
            <div
              v-for="tick in bottomTicks"
              :key="tick.key"
              class="gantt-head-cell"
              :class="{ 'is-weekend': tick.weekend }"
              :style="{ left: `${tick.x}px`, width: `${tick.width}px` }"
            >
              {{ tick.label }}
            </div>
          </div>
        </div>

        <!-- 行区域：SVG 绘制网格、依赖线、任务条 -->
        <div class="gantt-rows" :style="{ height: `${rows.length * rowHeight}px` }">
          <svg
            class="gantt-svg"
            :width="timelineWidth"
            :height="rows.length * rowHeight"
            :viewBox="`0 0 ${timelineWidth} ${rows.length * rowHeight}`"
          >
            <!-- 周末 / 节假日底色 -->
            <rect
              v-for="col in backgroundColumns"
              :key="`bg-${col.key}`"
              :x="col.x"
              y="0"
              :width="col.width"
              :height="rows.length * rowHeight"
              :class="col.holiday ? 'gantt-holiday-col' : 'gantt-weekend-col'"
            >
              <title>{{ col.label }}</title>
            </rect>

            <!-- 行背景与横向分隔线（仅视口内行） -->
            <g v-for="row in renderRows" :key="`row-${row.task.id}`">
              <rect
                class="gantt-row-bg"
                :class="{ 'is-selected': row.task.id === selectedId }"
                x="0"
                :y="row.y"
                :width="timelineWidth"
                :height="rowHeight"
                @click="select(row.task.id)"
              />
              <line
                class="gantt-row-line"
                x1="0"
                :y1="row.y + rowHeight"
                :x2="timelineWidth"
                :y2="row.y + rowHeight"
              />
            </g>

            <!-- 纵向网格线 -->
            <line
              v-for="tick in bottomTicks"
              :key="`grid-${tick.key}`"
              class="gantt-grid-line"
              :x1="tick.x"
              y1="0"
              :x2="tick.x"
              :y2="rows.length * rowHeight"
            />

            <!-- 今日线 -->
            <line
              v-if="cfg.showTodayLine && todayX !== null"
              class="gantt-today-line"
              :x1="todayX"
              y1="0"
              :x2="todayX"
              :y2="rows.length * rowHeight"
            />

            <!-- 依赖线（仅视口内，且两端任务可见） -->
            <g v-for="dep in renderDependencies" :key="`dep-${dep.id}`">
              <path
                :d="dep.path"
                class="gantt-dep-line"
                :class="{ 'is-critical': dep.critical }"
                :stroke="dep.critical ? cfg.criticalColor : '#b1b8c4'"
              />
              <polygon
                :points="dep.arrow"
                :class="dep.critical ? 'gantt-dep-arrow is-critical' : 'gantt-dep-arrow'"
                :fill="dep.critical ? cfg.criticalColor : '#b1b8c4'"
              />
            </g>

            <!-- 任务条（可拖拽调整日期；两端可调整工期） -->
            <g
              v-for="row in renderRows"
              :key="`bar-${row.task.id}`"
              class="gantt-bar"
              :class="{
                'is-draggable': canDrag(row.task),
                'is-dragging': dragTaskId === row.task.id,
              }"
              @mousedown.stop="startBarDrag($event, row, 'move')"
              @click="select(row.task.id)"
            >
              <title>{{ barTitle(row.task) }}</title>
              <template v-if="row.geom">
                <!-- 汇总任务：括号形 -->
                <path
                  v-if="row.task.taskType === 'summary'"
                  :d="summaryPath(row, displayGeom(row))"
                  fill="none"
                  :stroke="barColor(row.task)"
                  :stroke-width="isSelected(row.task) ? 2.5 : 2"
                  class="gantt-summary-bar"
                />

                <!-- 里程碑：菱形 -->
                <polygon
                  v-else-if="row.task.taskType === 'milestone' && cfg.showMilestones"
                  :points="diamondPoints(row, displayGeom(row))"
                  :fill="barColor(row.task)"
                  :stroke="barStroke(row.task)"
                  :stroke-width="isSelected(row.task) ? 2 : 1"
                  class="gantt-milestone-bar"
                />

                <!-- 普通任务：矩形 + 进度内层条 -->
                <template v-else>
                  <rect
                    :x="displayGeom(row).x"
                    :y="barY(row)"
                    :width="displayGeom(row).width"
                    :height="barHeight"
                    rx="3"
                    ry="3"
                    :fill="barColor(row.task)"
                    :fill-opacity="0.26"
                    :stroke="barStroke(row.task)"
                    :stroke-width="isSelected(row.task) ? 2 : 1"
                  />
                  <rect
                    v-if="cfg.showProgress && (row.task.progress || 0) > 0"
                    :x="displayGeom(row).x"
                    :y="barY(row) + 2"
                    :width="
                      Math.max(0, (displayGeom(row).width * (row.task.progress || 0)) / 100)
                    "
                    :height="Math.max(2, barHeight - 4)"
                    rx="2"
                    ry="2"
                    :fill="barColor(row.task)"
                  />
                </template>

                <text
                  v-if="cfg.labelFields.length"
                  class="gantt-bar-label"
                  :x="displayGeom(row).x + displayGeom(row).width + 6"
                  :y="row.y + rowHeight / 2 + 4"
                >
                  {{ barLabel(row.task) }}
                </text>

                <!-- 左右拖拽把手（里程碑仅支持整体移动） -->
                <template v-if="canDrag(row.task) && row.task.taskType !== 'milestone'">
                  <rect
                    class="gantt-drag-handle is-start"
                    :x="displayGeom(row).x - 3"
                    :y="barY(row)"
                    width="6"
                    :height="barHeight"
                    @mousedown.stop="startBarDrag($event, row, 'start')"
                  />
                  <rect
                    class="gantt-drag-handle is-end"
                    :x="displayGeom(row).x + displayGeom(row).width - 3"
                    :y="barY(row)"
                    width="6"
                    :height="barHeight"
                    @mousedown.stop="startBarDrag($event, row, 'end')"
                  />
                </template>
              </template>
            </g>
          </svg>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type {
  PlanDependency,
  PlanGanttDateChangePayload,
  PlanGanttExportOptions,
  PlanGanttExportResult,
  PlanGanttSettings,
  PlanTask,
} from '../../types';
import { normalizeCalendar } from '../../utils/planSchedule';
import {
  ASSIGNEE_PALETTE,
  DEFAULT_PRIORITY_COLORS,
  DEFAULT_PROGRESS_COLORS,
  GANTT_ZOOM_OPTIONS,
  normalizeGanttSettings,
  priorityLabel,
  progressColorKey,
} from '../../utils/planGantt';

const HEADER_HEIGHT = 34;
const DAY_MS = 24 * 60 * 60 * 1000;
const OVERSCAN_ROWS = 6;

interface Props {
  /** 与 WbsTable 共用的可见行（扁平先序） */
  rows: PlanTask[];
  dependencies?: PlanDependency[];
  selectedId?: number | null;
  calendar?: Record<string, unknown> | null;
  settings?: Partial<PlanGanttSettings>;
  /** 关键任务 ID（hasCycle 时由父级传空数组） */
  criticalTaskIds?: number[];
  /** 关键依赖 ID（hasCycle 时由父级传空数组） */
  criticalDependencyIds?: number[];
  /** 是否允许拖拽调整日期（只读用户禁用） */
  editable?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  dependencies: () => [],
  selectedId: null,
  calendar: null,
  settings: () => ({}),
  criticalTaskIds: () => [],
  criticalDependencyIds: () => [],
  editable: true,
});

const emit = defineEmits<{
  (e: 'select', taskId: number): void;
  (e: 'scroll', scrollTop: number): void;
  (e: 'update-dates', payload: PlanGanttDateChangePayload): void;
}>();

const cfg = computed<PlanGanttSettings>(() => normalizeGanttSettings(props.settings));
const rowHeight = computed(() => Math.max(16, Math.round(Number(cfg.value.rowHeight) || 34)));
const dayWidth = computed(() => {
  if (cfg.value.zoom === 'week') return 12;
  if (cfg.value.zoom === 'month') return 4;
  return 34;
});

const criticalTaskSet = computed(() => new Set(props.criticalTaskIds));
const criticalDepSet = computed(() => new Set(props.criticalDependencyIds));
const holidays = computed(() => new Set(normalizeCalendar(props.calendar).holidays));

// ==================== 日期工具（UTC，避免时区/DST 偏移） ====================
function pad(value: number) {
  return String(value).padStart(2, '0');
}

function parseISODate(value: string): number {
  const [year, month, day] = value.split('-').map(Number);
  return Date.UTC(year, (month || 1) - 1, day || 1);
}

function formatISODate(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function todayMs(): number {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

function isWeekendMs(ms: number) {
  const day = new Date(ms).getUTCDay();
  return day === 0 || day === 6;
}

function startOfWeekMs(ms: number) {
  const day = new Date(ms).getUTCDay();
  const delta = day === 0 ? -6 : 1 - day;
  return ms + delta * DAY_MS;
}

function startOfMonthMs(ms: number) {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

// ==================== 时间轴范围与表头 ====================
interface RangeInfo {
  start: number;
  dayCount: number;
}

const range = computed<RangeInfo>(() => {
  const dates: number[] = [];
  for (const row of props.rows) {
    if (row.startDate) dates.push(parseISODate(row.startDate));
    if (row.endDate) dates.push(parseISODate(row.endDate));
  }
  if (!dates.length) dates.push(todayMs());
  let min = Math.min(...dates);
  let max = Math.max(...dates);
  const padDays = cfg.value.zoom === 'day' ? 3 : cfg.value.zoom === 'week' ? 10 : 40;
  let start = min - padDays * DAY_MS;
  let end = max + padDays * DAY_MS;
  if (cfg.value.zoom === 'week') start = startOfWeekMs(start);
  if (cfg.value.zoom === 'month') {
    start = startOfMonthMs(start);
    end = startOfMonthMs(end) + 32 * DAY_MS;
  }
  // 防御异常日期区间，避免生成超大画布
  const dayCount = Math.min(20000, Math.max(1, Math.round((end - start) / DAY_MS) + 1));
  return { start, dayCount };
});

const timelineWidth = computed(() => range.value.dayCount * dayWidth.value);

function dayOffset(ms: number) {
  return Math.floor((ms - range.value.start) / DAY_MS);
}

interface HeadTick {
  key: string;
  x: number;
  width: number;
  label: string;
  weekend?: boolean;
}

const topGroups = computed<HeadTick[]>(() => {
  const { start, dayCount } = range.value;
  const groups: HeadTick[] = [];
  let index = 0;
  while (index < dayCount) {
    const ms = start + index * DAY_MS;
    const date = new Date(ms);
    let days: number;
    let label: string;
    if (cfg.value.zoom === 'month') {
      const nextYear = Date.UTC(date.getUTCFullYear() + 1, 0, 1);
      days = Math.min(dayCount - index, Math.round((nextYear - ms) / DAY_MS));
      label = `${date.getUTCFullYear()}年`;
    } else {
      const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
      days = Math.min(dayCount - index, Math.round((nextMonth - ms) / DAY_MS));
      label = `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月`;
    }
    groups.push({
      key: `g-${index}`,
      x: index * dayWidth.value,
      width: Math.max(1, days) * dayWidth.value,
      label,
    });
    index += Math.max(1, days);
  }
  return groups;
});

const bottomTicks = computed<HeadTick[]>(() => {
  const { start, dayCount } = range.value;
  const ticks: HeadTick[] = [];
  if (cfg.value.zoom === 'day') {
    for (let index = 0; index < dayCount; index += 1) {
      const ms = start + index * DAY_MS;
      const date = new Date(ms);
      ticks.push({
        key: `d-${index}`,
        x: index * dayWidth.value,
        width: dayWidth.value,
        label: `${date.getUTCMonth() + 1}-${date.getUTCDate()}`,
        weekend: isWeekendMs(ms),
      });
    }
  } else if (cfg.value.zoom === 'week') {
    for (let index = 0; index < dayCount; index += 7) {
      const ms = start + index * DAY_MS;
      const date = new Date(ms);
      ticks.push({
        key: `w-${index}`,
        x: index * dayWidth.value,
        width: Math.min(7, dayCount - index) * dayWidth.value,
        label: `${date.getUTCMonth() + 1}-${date.getUTCDate()}`,
      });
    }
  } else {
    let index = 0;
    while (index < dayCount) {
      const ms = start + index * DAY_MS;
      const date = new Date(ms);
      const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
      const days = Math.max(1, Math.min(dayCount - index, Math.round((nextMonth - ms) / DAY_MS)));
      ticks.push({
        key: `m-${index}`,
        x: index * dayWidth.value,
        width: days * dayWidth.value,
        label: `${date.getUTCMonth() + 1}月`,
      });
      index += days;
    }
  }
  return ticks;
});

/** 今日线位置（不在范围内返回 null） */
const todayX = computed<number | null>(() => {
  const offset = dayOffset(todayMs());
  if (offset < 0 || offset >= range.value.dayCount) return null;
  return offset * dayWidth.value + dayWidth.value / 2;
});

/** 周末 / 节假日列底色 */
const backgroundColumns = computed(() => {
  const { start, dayCount } = range.value;
  const list: { key: string; x: number; width: number; holiday: boolean; label: string }[] = [];
  for (let index = 0; index < dayCount; index += 1) {
    const ms = start + index * DAY_MS;
    const iso = formatISODate(ms);
    const holiday = holidays.value.has(iso);
    const weekend = isWeekendMs(ms);
    if (!holiday && !(weekend && cfg.value.showWeekend)) continue;
    list.push({
      key: `col-${index}`,
      x: index * dayWidth.value,
      width: dayWidth.value,
      holiday,
      label: holiday ? `${iso} 节假日` : `${iso} 周末`,
    });
  }
  return list;
});

// ==================== 任务条几何 ====================
interface BarGeom {
  x: number;
  width: number;
}

const geometryMap = computed(() => {
  const map = new Map<number, BarGeom>();
  for (const row of props.rows) {
    const geom = calcBarGeom(row);
    if (geom) map.set(row.id, geom);
  }
  return map;
});

const indexMap = computed(() => {
  const map = new Map<number, number>();
  props.rows.forEach((task, index) => map.set(task.id, index));
  return map;
});

function calcBarGeom(task: PlanTask): BarGeom | null {
  const startISO = task.startDate || task.endDate;
  if (!startISO) return null;
  const startMs = parseISODate(startISO);
  const startIndex = dayOffset(startMs);
  const endISO = task.endDate || startISO;
  const endIndex = Math.max(startIndex, dayOffset(parseISODate(endISO)));
  const unit = dayWidth.value;

  if (task.taskType === 'milestone') {
    return { x: startIndex * unit + unit / 2, width: 0 };
  }
  const width = Math.max(unit * 0.6, (endIndex - startIndex + 1) * unit - 2);
  return { x: startIndex * unit + 1, width };
}

const barHeight = computed(() => Math.max(8, Math.min(18, Math.round(rowHeight.value * 0.42))));

function barY(row: RenderRow) {
  return row.y + (rowHeight.value - barHeight.value) / 2;
}

function isSelected(task: PlanTask) {
  return task.id === props.selectedId;
}

function isOverdue(task: PlanTask) {
  if (!task.endDate || task.taskType === 'summary' || task.taskType === 'milestone') return false;
  if ((task.progress || 0) >= 100) return false;
  return parseISODate(task.endDate) < todayMs();
}

function barColor(task: PlanTask) {
  const colors = cfg.value.barColors;
  if (criticalTaskSet.value.has(task.id)) return cfg.value.criticalColor;
  if (task.taskType === 'summary') return colors.summary || '#303133';
  if (task.taskType === 'milestone') return colors.milestone || '#E6A23C';
  if (isOverdue(task)) return colors.overdue || '#F56C6C';

  if (cfg.value.barColorBy === 'priority') {
    const key = `priority-${task.priority || 'none'}`;
    return colors[key] || DEFAULT_PRIORITY_COLORS[key] || colors.task || '#409EFF';
  }
  if (cfg.value.barColorBy === 'progress') {
    const key = progressColorKey(task.progress);
    return colors[key] || DEFAULT_PROGRESS_COLORS[key] || colors.task || '#409EFF';
  }
  if (cfg.value.barColorBy === 'assignee') {
    const userId = task.assignees[0]?.userId;
    if (typeof userId === 'number') {
      return ASSIGNEE_PALETTE[Math.abs(userId) % ASSIGNEE_PALETTE.length];
    }
    return '#C0C4CC';
  }
  return colors.task || '#409EFF';
}

function barStroke(task: PlanTask) {
  if (isSelected(task)) return '#409EFF';
  if (criticalTaskSet.value.has(task.id)) return cfg.value.criticalColor;
  return barColor(task);
}

function summaryPath(row: RenderRow, geom: BarGeom) {
  const top = row.y + rowHeight.value * 0.32;
  const leg = Math.max(5, Math.min(9, rowHeight.value * 0.24));
  const { x, width } = geom;
  return `M ${x} ${top} H ${x + width} M ${x} ${top} V ${top + leg} M ${x + width} ${top} V ${top + leg}`;
}

function diamondPoints(row: RenderRow, geom: BarGeom) {
  const centerX = geom.x;
  const centerY = row.y + rowHeight.value / 2;
  const radius = Math.max(5, Math.min(9, rowHeight.value * 0.26));
  return `${centerX},${centerY - radius} ${centerX + radius},${centerY} ${centerX},${centerY + radius} ${centerX - radius},${centerY}`;
}

function barLabel(task: PlanTask) {
  const fields = cfg.value.labelFields || [];
  const parts: string[] = [];
  if (fields.includes('name')) parts.push(task.name);
  if (fields.includes('progress')) parts.push(`${task.progress || 0}%`);
  if (fields.includes('startDate') && task.startDate) parts.push(task.startDate);
  if (fields.includes('endDate') && task.endDate) parts.push(task.endDate);
  if (fields.includes('duration')) parts.push(`${task.durationDays ?? 0}天`);
  if (fields.includes('priority')) parts.push(priorityLabel(task.priority));
  if (fields.includes('assignees') && task.assignees.length) {
    parts.push(task.assignees[0].displayName || task.assignees[0].username);
  }
  return parts.join(' · ');
}

// ==================== 拖拽调整日期 ====================
type DragMode = 'move' | 'start' | 'end';

interface DragState {
  taskId: number;
  mode: DragMode;
  startX: number;
  deltaDays: number;
  startMs: number;
  endMs: number;
}

const dragState = ref<DragState | null>(null);
const dragTaskId = computed(() => dragState.value?.taskId ?? null);

function canDrag(task: PlanTask) {
  if (!props.editable) return false;
  if (task.taskType === 'summary') return false;
  return Boolean(task.startDate || task.endDate);
}

function barTitle(task: PlanTask) {
  if (task.taskType === 'summary') return `${task.name}（汇总任务日期由子任务推导）`;
  if (!canDrag(task)) return task.name;
  if (task.scheduleMode === 'auto') {
    return `${task.name}（自动排期：拖动后若前置任务变化将按依赖重排）`;
  }
  return `${task.name}（拖动任务条调整日期，拖动两端调整工期）`;
}

/** 拖拽过程中用于渲染的条形几何（不改变 props 数据） */
function displayGeom(row: RenderRow): BarGeom {
  const geom = row.geom || { x: 0, width: 0 };
  const drag = dragState.value;
  if (!drag || drag.taskId !== row.task.id) return geom;
  const unit = dayWidth.value;
  if (drag.mode === 'move') {
    return { x: geom.x + drag.deltaDays * unit, width: geom.width };
  }
  const daySpan = Math.round((drag.endMs - drag.startMs) / DAY_MS);
  if (drag.mode === 'start') {
    const delta = Math.min(drag.deltaDays, daySpan);
    return {
      x: geom.x + delta * unit,
      width: Math.max(unit * 0.6, geom.width - delta * unit),
    };
  }
  const minDelta = -daySpan;
  const delta = Math.max(drag.deltaDays, minDelta);
  return {
    x: geom.x,
    width: Math.max(unit * 0.6, geom.width + delta * unit),
  };
}

function onDragMove(event: MouseEvent) {
  const drag = dragState.value;
  if (!drag) return;
  const unit = dayWidth.value;
  let deltaDays = Math.round((event.clientX - drag.startX) / unit);
  const daySpan = Math.round((drag.endMs - drag.startMs) / DAY_MS);
  if (drag.mode === 'start') deltaDays = Math.min(deltaDays, daySpan);
  if (drag.mode === 'end') deltaDays = Math.max(deltaDays, -daySpan);
  drag.deltaDays = deltaDays;
}

function onDragEnd() {
  const drag = dragState.value;
  dragState.value = null;
  window.removeEventListener('mousemove', onDragMove);
  window.removeEventListener('mouseup', onDragEnd);
  if (!drag || drag.deltaDays === 0) return;

  const task = props.rows.find((item) => item.id === drag.taskId);
  if (!task) return;
  let startMs = drag.startMs;
  let endMs = drag.endMs;
  const shift = drag.deltaDays * DAY_MS;
  if (drag.mode === 'move') {
    startMs += shift;
    endMs += shift;
  } else if (drag.mode === 'start') {
    startMs = Math.min(startMs + shift, endMs);
  } else {
    endMs = Math.max(endMs + shift, startMs);
  }

  const startDate = formatISODate(startMs);
  const endDate = formatISODate(endMs);
  const durationDays =
    task.taskType === 'milestone' ? 0 : countWorkdaysInclusive(startMs, endMs);

  emit('update-dates', {
    taskId: task.id,
    startDate,
    endDate,
    durationDays,
    scheduleMode: task.scheduleMode,
    taskType: task.taskType,
  });
}

function startBarDrag(event: MouseEvent, row: RenderRow, mode: DragMode) {
  if (!canDrag(row.task) || event.button !== 0) return;
  event.preventDefault();
  const startISO = row.task.startDate || row.task.endDate;
  if (!startISO) return;
  const endISO = row.task.endDate || startISO;
  select(row.task.id);
  dragState.value = {
    taskId: row.task.id,
    mode,
    startX: event.clientX,
    deltaDays: 0,
    startMs: parseISODate(startISO),
    endMs: parseISODate(endISO),
  };
  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('mouseup', onDragEnd);
}

/** 含首尾的工作日数量（与后端工期口径一致） */
function countWorkdaysInclusive(startMs: number, endMs: number) {
  const calendar = normalizeCalendar(props.calendar);
  let count = 0;
  for (let cursor = startMs; cursor <= endMs; cursor += DAY_MS) {
    const weekday = new Date(cursor).getUTCDay();
    const isoWeekday = weekday === 0 ? 7 : weekday;
    if (!calendar.workdays.includes(isoWeekday)) continue;
    if (calendar.holidays.includes(formatISODate(cursor))) continue;
    count += 1;
  }
  return count;
}

// ==================== 视口与虚拟化 ====================
const scrollEl = ref<HTMLElement | null>(null);
const viewTop = ref(0);
const viewLeft = ref(0);
const viewHeight = ref(600);
const viewWidth = ref(800);
let suppressScroll = false;
let scrollRaf = 0;
let resizeObserver: ResizeObserver | null = null;

function updateViewport() {
  const el = scrollEl.value;
  if (!el) return;
  viewTop.value = el.scrollTop;
  viewLeft.value = el.scrollLeft;
  viewHeight.value = el.clientHeight;
  viewWidth.value = el.clientWidth;
}

interface RenderRow {
  task: PlanTask;
  index: number;
  y: number;
  geom: BarGeom | null;
}

const renderRows = computed<RenderRow[]>(() => {
  const height = rowHeight.value;
  const rowViewTop = Math.max(0, viewTop.value - HEADER_HEIGHT);
  const start = Math.max(0, Math.floor(rowViewTop / height) - OVERSCAN_ROWS);
  const end = Math.min(
    props.rows.length,
    Math.ceil((rowViewTop + viewHeight.value) / height) + OVERSCAN_ROWS
  );
  const list: RenderRow[] = [];
  for (let index = start; index < end; index += 1) {
    const task = props.rows[index];
    list.push({
      task,
      index,
      y: index * height,
      geom: geometryMap.value.get(task.id) || null,
    });
  }
  return list;
});

interface RenderDependency {
  id: number;
  path: string;
  arrow: string;
  critical: boolean;
}

const renderDependencies = computed<RenderDependency[]>(() => {
  if (!cfg.value.showDependencies) return [];
  const height = rowHeight.value;
  const rowViewTop = Math.max(0, viewTop.value - HEADER_HEIGHT);
  const list: RenderDependency[] = [];
  for (const dep of props.dependencies) {
    const predIndex = indexMap.value.get(dep.predecessorId);
    const succIndex = indexMap.value.get(dep.successorId);
    if (predIndex === undefined || succIndex === undefined) continue;
    const predGeom = geometryMap.value.get(dep.predecessorId);
    const succGeom = geometryMap.value.get(dep.successorId);
    if (!predGeom || !succGeom) continue;

    const predSide = dep.depType === 'FS' || dep.depType === 'FF' ? 'end' : 'start';
    const succSide = dep.depType === 'FS' || dep.depType === 'SS' ? 'start' : 'end';
    const x1 = predSide === 'end' ? predGeom.x + predGeom.width : predGeom.x;
    const x2 = succSide === 'end' ? succGeom.x + succGeom.width : succGeom.x;
    const y1 = predIndex * height + height / 2;
    const y2 = succIndex * height + height / 2;

    // 视口裁剪：纵向与横向都不相交则跳过
    if (Math.max(y1, y2) < rowViewTop - 40) continue;
    if (Math.min(y1, y2) > rowViewTop + viewHeight.value + 40) continue;
    if (Math.max(x1, x2) < viewLeft.value - 80) continue;
    if (Math.min(x1, x2) > viewLeft.value + viewWidth.value + 80) continue;

    const midX = x2 > x1 + 24 ? Math.min(x1 + 14, (x1 + x2) / 2) : Math.max(x1, x2) + 18;
    const path = `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`;
    const arrow =
      succSide === 'start'
        ? `${x2},${y2} ${x2 - 6},${y2 - 3.5} ${x2 - 6},${y2 + 3.5}`
        : `${x2},${y2} ${x2 + 6},${y2 - 3.5} ${x2 + 6},${y2 + 3.5}`;
    list.push({
      id: dep.id,
      path,
      arrow,
      critical: criticalDepSet.value.has(dep.id),
    });
  }
  return list;
});

// ==================== 交互与滚动同步 ====================
function select(taskId: number) {
  emit('select', taskId);
}

function onScroll() {
  if (suppressScroll) return;
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    updateViewport();
    emit('scroll', scrollEl.value?.scrollTop ?? 0);
  });
}

/** 由父级（表格滚动）调用，内部标记避免回传形成死循环 */
function setScrollTop(top: number) {
  const el = scrollEl.value;
  if (!el) return;
  const max = Math.max(0, el.scrollHeight - el.clientHeight);
  const next = Math.min(Math.max(0, top), max);
  if (Math.abs(el.scrollTop - next) < 0.5) return;
  suppressScroll = true;
  el.scrollTop = next;
  requestAnimationFrame(() => {
    suppressScroll = false;
    updateViewport();
  });
}

/** 滚动到指定任务（垂直居中，并横向露出任务条） */
function scrollToTask(taskId: number) {
  const el = scrollEl.value;
  if (!el) return;
  const index = indexMap.value.get(taskId);
  if (index === undefined) return;
  const target =
    index * rowHeight.value + HEADER_HEIGHT - el.clientHeight / 2 + rowHeight.value / 2;
  setScrollTop(target);

  const geom = geometryMap.value.get(taskId);
  if (geom) {
    const visibleLeft = el.scrollLeft;
    const visibleRight = el.scrollLeft + el.clientWidth;
    if (geom.x < visibleLeft + 24 || geom.x > visibleRight - 80) {
      el.scrollLeft = Math.max(0, geom.x - 80);
    }
  }
}

// ==================== PNG 导出（完全离线：SVG → Image → Canvas） ====================
interface ExportGroup {
  x: number;
  width: number;
  label: string;
}

interface ExportTick {
  x: number;
  width: number;
  label: string;
  weekend?: boolean;
}

interface ExportModel {
  svg: string;
  width: number;
  height: number;
}

function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&apos;';
    }
  });
}

function exportTopGroups(startIndex: number, endIndex: number, unit: number) {
  const groups: ExportGroup[] = [];
  let index = startIndex;
  while (index < endIndex) {
    const ms = range.value.start + index * DAY_MS;
    const date = new Date(ms);
    let days: number;
    let label: string;
    if (cfg.value.zoom === 'month') {
      const nextYear = Date.UTC(date.getUTCFullYear() + 1, 0, 1);
      days = Math.round((nextYear - ms) / DAY_MS);
      label = `${date.getUTCFullYear()}年`;
    } else {
      const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
      days = Math.round((nextMonth - ms) / DAY_MS);
      label = `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月`;
    }
    const clipped = Math.max(1, Math.min(endIndex - index, days));
    groups.push({ x: (index - startIndex) * unit, width: clipped * unit, label });
    index += clipped;
  }
  return groups;
}

function exportBottomTicks(startIndex: number, endIndex: number, unit: number) {
  const ticks: ExportTick[] = [];
  if (cfg.value.zoom === 'day') {
    for (let index = startIndex; index < endIndex; index += 1) {
      const ms = range.value.start + index * DAY_MS;
      const date = new Date(ms);
      ticks.push({
        x: (index - startIndex) * unit,
        width: unit,
        label: `${date.getUTCMonth() + 1}-${date.getUTCDate()}`,
        weekend: isWeekendMs(ms),
      });
    }
    return ticks;
  }
  if (cfg.value.zoom === 'week') {
    for (let index = startIndex; index < endIndex; index += 7) {
      const ms = range.value.start + index * DAY_MS;
      const date = new Date(ms);
      ticks.push({
        x: (index - startIndex) * unit,
        width: Math.min(7, endIndex - index) * unit,
        label: `${date.getUTCMonth() + 1}-${date.getUTCDate()}`,
      });
    }
    return ticks;
  }
  let index = startIndex;
  while (index < endIndex) {
    const ms = range.value.start + index * DAY_MS;
    const date = new Date(ms);
    const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const days = Math.max(1, Math.min(endIndex - index, Math.round((nextMonth - ms) / DAY_MS)));
    ticks.push({
      x: (index - startIndex) * unit,
      width: days * unit,
      label: `${date.getUTCMonth() + 1}月`,
    });
    index += days;
  }
  return ticks;
}

function exportStamp() {
  const now = new Date();
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function buildExportSvg(options: PlanGanttExportOptions): ExportModel {
  const unit = dayWidth.value;
  const rowH = rowHeight.value;
  const totalDays = range.value.dayCount;

  let startIndex = 0;
  let endIndex = totalDays;
  let rowStart = 0;
  let rowEnd = props.rows.length;
  if (options.scope === 'view') {
    const el = scrollEl.value;
    const left = el ? el.scrollLeft : viewLeft.value;
    const visibleWidth = el ? el.clientWidth : viewWidth.value;
    startIndex = Math.max(0, Math.floor(left / unit));
    endIndex = Math.min(totalDays, Math.ceil((left + visibleWidth) / unit));
    if (endIndex <= startIndex) endIndex = Math.min(totalDays, startIndex + 1);

    const top = Math.max(0, (el ? el.scrollTop : viewTop.value) - HEADER_HEIGHT);
    const visibleHeight = el ? el.clientHeight : viewHeight.value;
    rowStart = Math.max(0, Math.floor(top / rowH));
    rowEnd = Math.min(props.rows.length, Math.ceil((top + visibleHeight) / rowH));
    if (rowEnd <= rowStart) rowEnd = Math.min(props.rows.length, rowStart + 1);
  }

  const dayCount = Math.max(1, endIndex - startIndex);
  const exportRows = props.rows.slice(rowStart, rowEnd);
  const timelineWidth = dayCount * unit;
  const rowsHeight = Math.max(1, exportRows.length * rowH);
  const x0 = startIndex * unit;
  const pagePad = 16;
  const titleHeight = 54;
  const legendHeight = 34;
  const pageWidth = Math.max(640, timelineWidth + pagePad * 2);
  const pageHeight =
    pagePad + titleHeight + HEADER_HEIGHT + rowsHeight + legendHeight + pagePad;

  const localIndex = new Map<number, number>();
  exportRows.forEach((task, index) => localIndex.set(task.id, index));

  const mobileTicks = exportBottomTicks(startIndex, endIndex, unit);
  const topGroups = exportTopGroups(startIndex, endIndex, unit);
  const barH = Math.max(8, Math.min(18, Math.round(rowH * 0.42)));

  const header: string[] = [];
  header.push(
    `<rect x="0" y="0" width="${timelineWidth}" height="${HEADER_HEIGHT}" fill="#f5f7fa"/>`
  );
  for (const group of topGroups) {
    header.push(
      `<rect x="${group.x}" y="0" width="${group.width}" height="${
        HEADER_HEIGHT / 2
      }" fill="none" stroke="#e4e7ed"/>`
    );
    header.push(
      `<text x="${group.x + 6}" y="12" font-size="11" font-weight="600" fill="#303133">${escapeXml(
        group.label
      )}</text>`
    );
  }
  for (const tick of mobileTicks) {
    header.push(
      `<rect x="${tick.x}" y="${HEADER_HEIGHT / 2}" width="${tick.width}" height="${
        HEADER_HEIGHT / 2
      }" fill="${tick.weekend ? '#eef0f3' : '#f5f7fa'}" stroke="#e4e7ed"/>`
    );
    header.push(
      `<text x="${tick.x + tick.width / 2}" y="${
        HEADER_HEIGHT - 6
      }" font-size="11" text-anchor="middle" fill="#606266">${escapeXml(tick.label)}</text>`
    );
  }

  const background: string[] = [];
  for (let index = startIndex; index < endIndex; index += 1) {
    const ms = range.value.start + index * DAY_MS;
    const iso = formatISODate(ms);
    const holiday = holidays.value.has(iso);
    const weekend = isWeekendMs(ms);
    if (!holiday && !(weekend && cfg.value.showWeekend)) continue;
    background.push(
      `<rect x="${(index - startIndex) * unit}" y="0" width="${unit}" height="${rowsHeight}" fill="${
        holiday ? '#E6A23C' : '#909399'
      }" fill-opacity="${holiday ? 0.12 : 0.08}"/>`
    );
  }

  const rowMarkup: string[] = [];
  exportRows.forEach((task, index) => {
    const y = index * rowH;
    if (task.id === props.selectedId) {
      rowMarkup.push(
        `<rect x="0" y="${y}" width="${timelineWidth}" height="${rowH}" fill="#ecf5ff"/>`
      );
    }
    rowMarkup.push(
      `<line x1="0" y1="${y + rowH}" x2="${timelineWidth}" y2="${
        y + rowH
      }" stroke="#ebeef5" stroke-width="1"/>`
    );
  });

  const grid = mobileTicks
    .map(
      (tick) =>
        `<line x1="${tick.x}" y1="0" x2="${tick.x}" y2="${rowsHeight}" stroke="#ebeef5" stroke-width="1"/>`
    )
    .join('');

  let todayMarkup = '';
  if (cfg.value.showTodayLine) {
    const offset = dayOffset(todayMs());
    if (offset >= startIndex && offset < endIndex) {
      const x = (offset - startIndex) * unit + unit / 2;
      todayMarkup = `<line x1="${x}" y1="0" x2="${x}" y2="${rowsHeight}" stroke="#F56C6C" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.9"/>`;
    }
  }

  const dependencyMarkup: string[] = [];
  if (cfg.value.showDependencies) {
    for (const dep of props.dependencies) {
      const predIndex = localIndex.get(dep.predecessorId);
      const succIndex = localIndex.get(dep.successorId);
      if (predIndex === undefined || succIndex === undefined) continue;
      const predGeom = geometryMap.value.get(dep.predecessorId);
      const succGeom = geometryMap.value.get(dep.successorId);
      if (!predGeom || !succGeom) continue;

      const predSide = dep.depType === 'FS' || dep.depType === 'FF' ? 'end' : 'start';
      const succSide = dep.depType === 'FS' || dep.depType === 'SS' ? 'start' : 'end';
      const x1 = (predSide === 'end' ? predGeom.x + predGeom.width : predGeom.x) - x0;
      const x2 = (succSide === 'end' ? succGeom.x + succGeom.width : succGeom.x) - x0;
      const y1 = predIndex * rowH + rowH / 2;
      const y2 = succIndex * rowH + rowH / 2;
      const midX = x2 > x1 + 24 ? Math.min(x1 + 14, (x1 + x2) / 2) : Math.max(x1, x2) + 18;
      const color = criticalDepSet.value.has(dep.id) ? cfg.value.criticalColor : '#b1b8c4';
      const arrow =
        succSide === 'start'
          ? `${x2},${y2} ${x2 - 6},${y2 - 3.5} ${x2 - 6},${y2 + 3.5}`
          : `${x2},${y2} ${x2 + 6},${y2 - 3.5} ${x2 + 6},${y2 + 3.5}`;
      dependencyMarkup.push(
        `<path d="M ${x1} ${y1} H ${midX} V ${y2} H ${x2}" fill="none" stroke="${color}" stroke-width="1.2" opacity="0.8"/>`
      );
      dependencyMarkup.push(`<polygon points="${arrow}" fill="${color}" opacity="0.9"/>`);
    }
  }

  const barMarkup: string[] = [];
  exportRows.forEach((task, index) => {
    const geom = geometryMap.value.get(task.id);
    if (!geom) return;
    const x = geom.x - x0;
    const y = index * rowH;
    const color = barColor(task);
    const stroke = criticalTaskSet.value.has(task.id) ? cfg.value.criticalColor : color;

    if (task.taskType === 'summary') {
      const top = y + rowH * 0.32;
      const leg = Math.max(5, Math.min(9, rowH * 0.24));
      barMarkup.push(
        `<path d="M ${x} ${top} H ${x + geom.width} M ${x} ${top} V ${top + leg} M ${
          x + geom.width
        } ${top} V ${top + leg}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round"/>`
      );
    } else if (task.taskType === 'milestone') {
      if (!cfg.value.showMilestones) return;
      const centerY = y + rowH / 2;
      const radius = Math.max(5, Math.min(9, rowH * 0.26));
      barMarkup.push(
        `<polygon points="${x},${centerY - radius} ${x + radius},${centerY} ${x},${
          centerY + radius
        } ${x - radius},${centerY}" fill="${color}" stroke="${stroke}" stroke-width="1"/>`
      );
    } else {
      const barY = y + (rowH - barH) / 2;
      barMarkup.push(
        `<rect x="${x}" y="${barY}" width="${geom.width}" height="${barH}" rx="3" fill="${color}" fill-opacity="0.26" stroke="${stroke}" stroke-width="1"/>`
      );
      if (cfg.value.showProgress && (task.progress || 0) > 0) {
        barMarkup.push(
          `<rect x="${x}" y="${barY + 2}" width="${Math.max(
            0,
            (geom.width * (task.progress || 0)) / 100
          )}" height="${Math.max(2, barH - 4)}" rx="2" fill="${color}"/>`
        );
      }
    }

    if (cfg.value.labelFields.length) {
      barMarkup.push(
        `<text x="${x + geom.width + 6}" y="${y + rowH / 2 + 4}" font-size="11" fill="#606266">${escapeXml(
          barLabel(task)
        )}</text>`
      );
    }
  });

  const legendItems = [
    { label: '任务', color: cfg.value.barColors.task || '#409EFF' },
    { label: '汇总', color: cfg.value.barColors.summary || '#303133' },
    { label: '里程碑', color: cfg.value.barColors.milestone || '#E6A23C' },
    { label: '关键路径', color: cfg.value.criticalColor },
    { label: '超期', color: cfg.value.barColors.overdue || '#F56C6C' },
  ];
  const legend: string[] = [];
  let legendX = pagePad;
  const legendY = pagePad + titleHeight + HEADER_HEIGHT + rowsHeight + 10;
  for (const item of legendItems) {
    legend.push(
      `<rect x="${legendX}" y="${legendY}" width="12" height="12" rx="2" fill="${item.color}"/>`
    );
    legend.push(
      `<text x="${legendX + 18}" y="${legendY + 10}" font-size="11" fill="#606266">${escapeXml(
        item.label
      )}</text>`
    );
    legendX += 104;
  }

  const zoomLabel = GANTT_ZOOM_OPTIONS.find((item) => item.value === cfg.value.zoom)?.label || '日';
  const scopeLabel = options.scope === 'view' ? '当前视图' : '完整时间轴';
  const exportedAt = new Date();
  const timeText = `${exportedAt.getFullYear()}-${pad(exportedAt.getMonth() + 1)}-${pad(
    exportedAt.getDate()
  )} ${pad(exportedAt.getHours())}:${pad(exportedAt.getMinutes())}`;
  const subtitle = `导出时间：${timeText} · ${scopeLabel} · ${zoomLabel}缩放 · ${options.scale}x · 共 ${
    props.rows.length
  } 个任务`;

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${pageWidth}" height="${pageHeight}" viewBox="0 0 ${pageWidth} ${pageHeight}" font-family="'Microsoft YaHei','PingFang SC',Arial,sans-serif">
  <rect x="0" y="0" width="${pageWidth}" height="${pageHeight}" fill="#ffffff"/>
  <text x="${pagePad}" y="${pagePad + 20}" font-size="17" font-weight="600" fill="#303133">${escapeXml(
    options.title
  )}</text>
  <text x="${pagePad}" y="${pagePad + 40}" font-size="11" fill="#909399">${escapeXml(subtitle)}</text>
  <g transform="translate(${pagePad},${pagePad + titleHeight})">
    <clipPath id="gantt-export-clip"><rect x="0" y="0" width="${timelineWidth}" height="${rowsHeight}"/></clipPath>
    ${header.join('')}
    <g transform="translate(0,${HEADER_HEIGHT})">
      ${background.join('')}
      ${rowMarkup.join('')}
      ${grid}
      ${todayMarkup}
      <g clip-path="url(#gantt-export-clip)">
        ${dependencyMarkup.join('')}
        ${barMarkup.join('')}
      </g>
    </g>
  </g>
  <g>${legend.join('')}</g>
</svg>`;

  return { svg, width: pageWidth, height: pageHeight };
}

function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('SVG 转图片失败'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG 编码失败'));
    }, 'image/png');
  });
}

function sanitizeFileName(value: string) {
  return value.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) || 'gantt';
}

/** 导出 PNG：完全离线，不调用任何在线服务 */
async function exportPng(options: PlanGanttExportOptions): Promise<PlanGanttExportResult> {
  if (!props.rows.length) throw new Error('暂无可见任务，无法导出');
  const model = buildExportSvg(options);
  const image = await loadSvgImage(model.svg);

  // 浏览器画布尺寸有限，超大计划自动降低有效倍率
  const maxSide = 16000;
  const scale = Math.max(0.2, Math.min(options.scale, maxSide / model.width, maxSide / model.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(model.width * scale));
  canvas.height = Math.max(1, Math.round(model.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建导出画布');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, model.width, model.height);
  ctx.drawImage(image, 0, 0, model.width, model.height);

  const blob = await canvasToBlob(canvas);
  const scopeLabel = options.scope === 'view' ? '当前视图' : '完整时间轴';
  const fileName = `甘特图_${sanitizeFileName(options.title)}_${scopeLabel}_${
    options.scale
  }x_${exportStamp()}.png`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { width: canvas.width, height: canvas.height, scale };
}

defineExpose({ scrollToTask, setScrollTop, exportPng });

watch(
  () => [props.rows.length, rowHeight.value, cfg.value.zoom] as const,
  async () => {
    await nextTick();
    const el = scrollEl.value;
    if (el) {
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      if (el.scrollTop > max) el.scrollTop = max;
    }
    updateViewport();
  }
);

onMounted(() => {
  updateViewport();
  if (typeof ResizeObserver !== 'undefined' && scrollEl.value) {
    resizeObserver = new ResizeObserver(() => updateViewport());
    resizeObserver.observe(scrollEl.value);
  }
});

onUnmounted(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (scrollRaf) cancelAnimationFrame(scrollRaf);
  window.removeEventListener('mousemove', onDragMove);
  window.removeEventListener('mouseup', onDragEnd);
});
</script>

<style scoped>
.gantt-chart {
  width: 100%;
  min-width: 0;
}

.gantt-empty {
  height: var(--plan-grid-height, calc(100vh - 380px));
  min-height: 300px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-placeholder);
  font-size: 13px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  background: var(--bg-card);
}

.gantt-scroll {
  position: relative;
  overflow: auto;
  height: var(--plan-grid-height, calc(100vh - 380px));
  min-height: 300px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  background: var(--bg-card);
}

.gantt-inner {
  position: relative;
  min-width: 100%;
}

/* 时间轴表头 */
.gantt-head {
  position: sticky;
  top: 0;
  z-index: 3;
  background: var(--fill-light);
  border-bottom: 1px solid var(--border-color);
}

.gantt-head-row {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 50%;
}

.gantt-head-bottom {
  top: 50%;
  border-top: 1px solid var(--border-lighter);
}

.gantt-head-cell {
  position: absolute;
  top: 0;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 4px;
  font-size: 11px;
  line-height: 1;
  color: var(--text-regular);
  border-right: 1px solid var(--border-lighter);
  overflow: hidden;
  white-space: nowrap;
  box-sizing: border-box;
}

.gantt-head-cell.is-period {
  justify-content: flex-start;
  padding-left: 6px;
  font-weight: 600;
  color: var(--text-primary);
  border-right-color: var(--border-light);
}

.gantt-head-cell.is-weekend {
  background: rgba(144, 147, 153, 0.08);
}

/* 行区域 */
.gantt-rows {
  position: relative;
}

.gantt-svg {
  display: block;
  font-family: inherit;
  user-select: none;
}

.gantt-weekend-col {
  fill: rgba(144, 147, 153, 0.08);
}

.gantt-holiday-col {
  fill: rgba(230, 162, 60, 0.12);
}

.gantt-row-bg {
  fill: transparent;
  cursor: pointer;
}

.gantt-row-bg:hover {
  fill: #f5f9ff;
}

.gantt-row-bg.is-selected {
  fill: #ecf5ff;
}

.gantt-row-line {
  stroke: var(--border-lighter);
  stroke-width: 1;
  shape-rendering: crispEdges;
}

.gantt-grid-line {
  stroke: var(--border-lighter);
  stroke-width: 1;
  shape-rendering: crispEdges;
}

.gantt-today-line {
  stroke: var(--danger-color);
  stroke-width: 1.5;
  stroke-dasharray: 4 3;
  opacity: 0.9;
}

/* 依赖线 */
.gantt-dep-line {
  fill: none;
  stroke-width: 1.2;
  opacity: 0.75;
}

.gantt-dep-line.is-critical {
  stroke-width: 1.8;
  opacity: 1;
}

.gantt-dep-arrow {
  opacity: 0.85;
}

.gantt-dep-arrow.is-critical {
  opacity: 1;
}

/* 任务条 */
.gantt-bar {
  cursor: pointer;
}

.gantt-bar.is-draggable {
  cursor: grab;
}

.gantt-bar.is-dragging {
  cursor: grabbing;
}

.gantt-drag-handle {
  fill: transparent;
  cursor: ew-resize;
}

.gantt-drag-handle:hover {
  fill: rgba(64, 158, 255, 0.35);
}

.gantt-summary-bar {
  stroke-linecap: round;
  stroke-linejoin: round;
}

.gantt-milestone-bar {
  stroke-linejoin: round;
}

.gantt-bar-label {
  font-size: 11px;
  fill: var(--text-secondary);
  pointer-events: none;
}
</style>
