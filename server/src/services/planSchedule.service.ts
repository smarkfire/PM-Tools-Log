/**
 * 项目计划自动排期引擎（纯函数，无数据库依赖）
 *
 * 日期约定：
 * - 天级粒度，统一 YYYY-MM-DD；
 * - 工期「含首尾」：duration=1 表示开始当天结束，duration=5 表示从开始日起连续 5 个工作日；
 * - 工作日历默认周一至周五（workdays=[1..5]，1=周一），holidays 中的日期即使为工作日也跳过；
 * - lagDays 按工作日计（正整数顺延、负整数前移），与 FS 的「前序结束后 1 个工作日」同一口径。
 *
 * 依赖日期约束（前向推算）：
 * - FS：后序开始 >= 前序结束 + 1 个工作日 + lag；
 * - SS：后序开始 >= 前序开始 + lag；
 * - FF：后序结束 >= 前序结束 + lag；
 * - SF：后序结束 >= 前序开始 + lag。
 * 同时存在开始/结束约束时取满足全部约束的最早可行开始，再按工期推结束。
 */
import { PlanDependencyRow, PlanTaskRow } from '../types';

/** 工作日历配置 */
export interface PlanCalendarConfig {
  /** 工作日，1=周一 ... 7=周日 */
  workdays: number[];
  /** 节假日（YYYY-MM-DD），即使落在工作日也跳过 */
  holidays: string[];
}

/** 排期告警 */
export interface PlanScheduleWarning {
  code: 'manual_dependency_conflict' | 'predecessor_missing_dates' | 'dependency_cycle';
  message: string;
  taskId?: number;
  dependencyId?: number;
}

/** 自动排期选项 */
export interface PlanScheduleOptions {
  /**
   * 本次操作直接修改的任务：作为日期锚点，不回写其日期，仅按依赖顺推后序任务。
   * 用于表格/甘特直接改期：改动本身要保留，后序自动任务按依赖重排。
   */
  pinnedTaskIds?: number[];
}

/** 排期结果 */
export interface PlanScheduleResult {
  /** 排期后的任务行（未变更字段保持原值） */
  tasks: PlanTaskRow[];
  /** 日期/工期发生变化的任务 ID */
  changedTaskIds: number[];
  warnings: PlanScheduleWarning[];
  /** 根任务汇总出的计划开始/结束（无日期时为 null） */
  projectStartDate: string | null;
  projectEndDate: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

interface CalendarContext {
  workdays: Set<number>;
  holidays: Set<string>;
}

/** DATE 值转 YYYY-MM-DD（pg 默认按本地时区解析 DATE，不能用 toISOString 截断） */
export function toISODate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function parseISODate(value: string): number {
  const [y, m, d] = value.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatISODate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 归一化工作日历：非法 workdays 回退为周一至周五，holidays 去重排序 */
export function normalizeCalendar(input?: Record<string, any> | Partial<PlanCalendarConfig> | null): PlanCalendarConfig {
  const rawWorkdays = Array.isArray(input?.workdays) ? input!.workdays : [1, 2, 3, 4, 5];
  const workdays = [
    ...new Set(
      rawWorkdays.filter(
        (d: unknown): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 7
      )
    ),
  ].sort((a, b) => a - b);
  const rawHolidays = Array.isArray(input?.holidays) ? input!.holidays : [];
  const holidays = [
    ...new Set(
      rawHolidays.filter(
        (h: unknown): h is string => typeof h === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h)
      )
    ),
  ].sort();
  return { workdays: workdays.length > 0 ? workdays : [1, 2, 3, 4, 5], holidays };
}

function prepareCalendar(
  input?: Record<string, any> | Partial<PlanCalendarConfig> | null
): CalendarContext {
  const normalized = normalizeCalendar(input);
  return { workdays: new Set(normalized.workdays), holidays: new Set(normalized.holidays) };
}

function isoWeekday(ms: number): number {
  const dow = new Date(ms).getUTCDay();
  return dow === 0 ? 7 : dow;
}

function isWorkdayMs(ms: number, cal: CalendarContext): boolean {
  return cal.workdays.has(isoWeekday(ms)) && !cal.holidays.has(formatISODate(ms));
}

function nextWorkdayMs(ms: number, cal: CalendarContext): number {
  let cursor = ms;
  while (!isWorkdayMs(cursor, cal)) cursor += DAY_MS;
  return cursor;
}

function prevWorkdayMs(ms: number, cal: CalendarContext): number {
  let cursor = ms;
  while (!isWorkdayMs(cursor, cal)) cursor -= DAY_MS;
  return cursor;
}

function addWorkdaysMs(ms: number, days: number, cal: CalendarContext): number {
  if (days === 0) return nextWorkdayMs(ms, cal);
  const step = days > 0 ? DAY_MS : -DAY_MS;
  let remaining = Math.abs(Math.trunc(days));
  let cursor = ms;
  while (remaining > 0) {
    cursor += step;
    if (isWorkdayMs(cursor, cal)) remaining -= 1;
  }
  return cursor;
}

export function isWorkday(date: string, calendar?: Record<string, any> | PlanCalendarConfig | null): boolean {
  return isWorkdayMs(parseISODate(date), prepareCalendar(calendar));
}

/** 从指定日期起按工作日偏移（days 可正可负；0 表示对齐到下一个工作日） */
export function addWorkdays(
  date: string,
  days: number,
  calendar?: Record<string, any> | PlanCalendarConfig | null
): string {
  return formatISODate(addWorkdaysMs(parseISODate(date), days, prepareCalendar(calendar)));
}

/** 含首尾的工作日数量（start/end 均计入；end < start 返回 0） */
function countWorkdaysMs(start: string, end: string, cal: CalendarContext): number {
  let cursor = parseISODate(start);
  const endMs = parseISODate(end);
  if (cursor > endMs) return 0;
  let count = 0;
  while (cursor <= endMs) {
    if (isWorkdayMs(cursor, cal)) count += 1;
    cursor += DAY_MS;
  }
  return count;
}

export function countWorkdays(
  start: string,
  end: string,
  calendar?: Record<string, any> | PlanCalendarConfig | null
): number {
  return countWorkdaysMs(start, end, prepareCalendar(calendar));
}

/** 工期归一化为非负整数（里程碑为 0） */
export function normalizeDuration(value: number | string | null | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.round(n));
}

/** 由开始日期 + 工期推结束日期（含首尾，内部日历上下文版本） */
function endDateFromStartMs(start: string, duration: number, cal: CalendarContext): string {
  const dur = normalizeDuration(duration);
  const startMs = nextWorkdayMs(parseISODate(start), cal);
  if (dur <= 0) return formatISODate(startMs);
  return formatISODate(addWorkdaysMs(startMs, dur - 1, cal));
}

/** 由结束日期 + 工期推开始日期（含首尾，内部日历上下文版本） */
function startDateFromEndMs(end: string, duration: number, cal: CalendarContext): string {
  const dur = normalizeDuration(duration);
  const endMs = prevWorkdayMs(parseISODate(end), cal);
  if (dur <= 0) return formatISODate(endMs);
  return formatISODate(addWorkdaysMs(endMs, -(dur - 1), cal));
}

/** 由开始日期 + 工期推结束日期（含首尾） */
export function endDateFromStart(
  start: string,
  duration: number,
  calendar?: Record<string, any> | PlanCalendarConfig | null
): string {
  return endDateFromStartMs(start, duration, prepareCalendar(calendar));
}

/** 由结束日期 + 工期推开始日期（含首尾） */
export function startDateFromEnd(
  end: string,
  duration: number,
  calendar?: Record<string, any> | PlanCalendarConfig | null
): string {
  return startDateFromEndMs(end, duration, prepareCalendar(calendar));
}

function maxDate(values: string[]): string | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => (a >= b ? a : b));
}

function minDate(values: string[]): string | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => (a <= b ? a : b));
}

interface ScheduleNode {
  row: PlanTaskRow;
  id: number;
  parentId: number | null;
  start: string | null;
  end: string | null;
  duration: number;
  isSummary: boolean;
  isMilestone: boolean;
  manual: boolean;
  /** 本次操作直接修改的任务，日期保持不变 */
  pinned: boolean;
}

/** 获取排期依赖（仅考虑计划内任务） */
function buildIncoming(
  deps: PlanDependencyRow[],
  ids: Set<number>
): Map<number, PlanDependencyRow[]> {
  const incoming = new Map<number, PlanDependencyRow[]>();
  for (const dep of deps) {
    if (!ids.has(dep.predecessor_id) || !ids.has(dep.successor_id)) continue;
    const list = incoming.get(dep.successor_id);
    if (list) list.push(dep);
    else incoming.set(dep.successor_id, [dep]);
  }
  return incoming;
}

/** Kahn 拓扑排序；存在环时返回已完成部分与 cycle 标记 */
function topoSort(
  nodes: Map<number, ScheduleNode>,
  deps: PlanDependencyRow[]
): { order: number[]; hasCycle: boolean } {
  const indegree = new Map<number, number>();
  const adjacency = new Map<number, number[]>();
  for (const id of nodes.keys()) {
    indegree.set(id, 0);
    adjacency.set(id, []);
  }
  for (const dep of deps) {
    if (!nodes.has(dep.predecessor_id) || !nodes.has(dep.successor_id)) continue;
    if (dep.predecessor_id === dep.successor_id) continue;
    adjacency.get(dep.predecessor_id)!.push(dep.successor_id);
    indegree.set(dep.successor_id, (indegree.get(dep.successor_id) || 0) + 1);
  }

  const queue = [...nodes.keys()]
    .filter((id) => (indegree.get(id) || 0) === 0)
    .sort((a, b) => a - b);
  const order: number[] = [];
  while (queue.length > 0) {
    const id = queue.shift() as number;
    order.push(id);
    for (const next of adjacency.get(id) || []) {
      const value = (indegree.get(next) || 0) - 1;
      indegree.set(next, value);
      if (value === 0) queue.push(next);
    }
  }
  return { order, hasCycle: order.length !== nodes.size };
}

function validateManualDependencies(
  node: ScheduleNode,
  depsIn: PlanDependencyRow[],
  byId: Map<number, ScheduleNode>,
  cal: CalendarContext,
  warnings: PlanScheduleWarning[]
): void {
  for (const dep of depsIn) {
    const pred = byId.get(dep.predecessor_id);
    if (!pred || !pred.start || !pred.end) {
      warnings.push({
        code: 'predecessor_missing_dates',
        message: '前置任务缺少开始或结束日期，无法校验手动任务',
        taskId: node.id,
        dependencyId: dep.id,
      });
      continue;
    }
    if (!node.start || !node.end) {
      warnings.push({
        code: 'predecessor_missing_dates',
        message: '任务缺少开始或结束日期，无法校验依赖冲突',
        taskId: node.id,
        dependencyId: dep.id,
      });
      continue;
    }

    const lag = Math.trunc(Number(dep.lag_days) || 0);
    let required: string | null = null;
    let actual: string | null = null;
    let label = '';
    switch (dep.dep_type) {
      case 'FS':
        required = formatISODate(addWorkdaysMs(parseISODate(pred.end), 1 + lag, cal));
        actual = node.start;
        label = '开始';
        break;
      case 'SS':
        required = formatISODate(addWorkdaysMs(parseISODate(pred.start), lag, cal));
        actual = node.start;
        label = '开始';
        break;
      case 'FF':
        required = formatISODate(addWorkdaysMs(parseISODate(pred.end), lag, cal));
        actual = node.end;
        label = '结束';
        break;
      case 'SF':
        required = formatISODate(addWorkdaysMs(parseISODate(pred.start), lag, cal));
        actual = node.end;
        label = '结束';
        break;
    }
    if (required && actual && actual < required) {
      warnings.push({
        code: 'manual_dependency_conflict',
        message: `手动任务${label}日期 ${actual} 早于依赖 ${dep.dep_type}${lag >= 0 ? '+' : ''}${lag} 要求的最早${label}日期 ${required}`,
        taskId: node.id,
        dependencyId: dep.id,
      });
    }
  }
}

function forwardPass(
  nodes: Map<number, ScheduleNode>,
  order: number[],
  incoming: Map<number, PlanDependencyRow[]>,
  cal: CalendarContext,
  warnings: PlanScheduleWarning[],
  collectWarnings: boolean
): void {
  for (const id of order) {
    const node = nodes.get(id);
    if (!node || node.isSummary) continue;
    const depsIn = incoming.get(id) || [];

    if (depsIn.length === 0) {
      // 无前置：以现有日期为约束，仅补齐缺失的另一端
      if (node.start && !node.end) {
        node.end = endDateFromStartMs(node.start, node.duration, cal);
      } else if (!node.start && node.end) {
        node.start = startDateFromEndMs(node.end, node.duration, cal);
      }
      continue;
    }

    if (node.manual) {
      if (collectWarnings) validateManualDependencies(node, depsIn, nodes, cal, warnings);
      continue;
    }

    // 本次直接改期的任务作为锚点：保留其日期，后序任务按依赖重排
    if (node.pinned) continue;

    const startCandidates: string[] = [];
    const endCandidates: string[] = [];
    let missingCount = 0;
    const missingDepIds: number[] = [];

    for (const dep of depsIn) {
      const pred = nodes.get(dep.predecessor_id);
      if (!pred || !pred.start || !pred.end) {
        missingCount += 1;
        missingDepIds.push(dep.id);
        continue;
      }
      const lag = Math.trunc(Number(dep.lag_days) || 0);
      switch (dep.dep_type) {
        case 'FS':
          startCandidates.push(formatISODate(addWorkdaysMs(parseISODate(pred.end), 1 + lag, cal)));
          break;
        case 'SS':
          startCandidates.push(formatISODate(addWorkdaysMs(parseISODate(pred.start), lag, cal)));
          break;
        case 'FF':
          endCandidates.push(formatISODate(addWorkdaysMs(parseISODate(pred.end), lag, cal)));
          break;
        case 'SF':
          endCandidates.push(formatISODate(addWorkdaysMs(parseISODate(pred.start), lag, cal)));
          break;
      }
    }

    if (collectWarnings && missingCount > 0) {
      for (const depId of missingDepIds) {
        warnings.push({
          code: 'predecessor_missing_dates',
          message: '前置任务缺少开始或结束日期，已跳过该依赖的日期推算',
          taskId: node.id,
          dependencyId: depId,
        });
      }
    }

    if (startCandidates.length === 0 && endCandidates.length === 0) continue;

    const duration = node.isMilestone ? 0 : node.duration > 0 ? node.duration : 1;
    let start = maxDate(startCandidates);
    let end = maxDate(endCandidates);
    if (start) start = formatISODate(nextWorkdayMs(parseISODate(start), cal));
    if (end) end = formatISODate(nextWorkdayMs(parseISODate(end), cal));

    if (start && end) {
      // 同时满足开始/结束下界的最早可行开始
      const startByEnd = startDateFromEndMs(end, duration, cal);
      if (startByEnd > start) start = formatISODate(nextWorkdayMs(parseISODate(startByEnd), cal));
      end = endDateFromStartMs(start, duration, cal);
    } else if (start) {
      end = endDateFromStartMs(start, duration, cal);
    } else if (end) {
      start = startDateFromEndMs(end, duration, cal);
    }

    if (start && end) {
      node.start = start;
      node.end = end;
      node.duration = duration;
    }
  }
}

function rollupSummaries(nodes: Map<number, ScheduleNode>, children: Map<number, number[]>, cal: CalendarContext): void {
  const visit = (id: number): void => {
    const node = nodes.get(id);
    if (!node) return;
    const childIds = children.get(id) || [];
    for (const childId of childIds) visit(childId);
    if (!node.isSummary || childIds.length === 0) return;

    const starts: string[] = [];
    const ends: string[] = [];
    for (const childId of childIds) {
      const child = nodes.get(childId);
      if (child?.start) starts.push(child.start);
      if (child?.end) ends.push(child.end);
    }
    const start = minDate(starts);
    const end = maxDate(ends);
    if (!start || !end) return;
    node.start = start;
    node.end = end;
    node.duration = countWorkdaysMs(start, end, cal);
  };

  for (const node of nodes.values()) {
    if (node.parentId === null || !nodes.has(node.parentId)) visit(node.id);
  }
}

/**
 * 构建排期节点与父子关系
 * - 汇总任务（task_type=summary 或有子任务）标记 isSummary；
 * - 里程碑工期强制为 0。
 */
function buildScheduleNodes(taskRows: PlanTaskRow[]): {
  nodes: Map<number, ScheduleNode>;
  children: Map<number, number[]>;
} {
  const nodes = new Map<number, ScheduleNode>();
  const children = new Map<number, number[]>();
  const ids = new Set<number>(taskRows.map((row) => row.id));

  for (const row of taskRows) {
    const parentId = row.parent_id !== null && ids.has(row.parent_id) ? row.parent_id : null;
    const node: ScheduleNode = {
      row,
      id: row.id,
      parentId,
      start: toISODate(row.start_date),
      end: toISODate(row.end_date),
      duration: normalizeDuration(row.duration_days),
      isSummary: false,
      isMilestone: row.task_type === 'milestone',
      manual: row.schedule_mode === 'manual',
      pinned: false,
    };
    nodes.set(row.id, node);
    if (parentId !== null) {
      const list = children.get(parentId);
      if (list) list.push(row.id);
      else children.set(parentId, [row.id]);
    }
  }

  // 有子任务的任务一律视为汇总任务；显式 summary 也按汇总处理
  for (const node of nodes.values()) {
    const hasChildren = (children.get(node.id) || []).length > 0;
    node.isSummary = node.row.task_type === 'summary' || hasChildren;
    if (node.isMilestone) node.duration = 0;
  }

  return { nodes, children };
}

/**
 * 对整棵计划任务树执行一次自动排期
 * - 自动任务按拓扑序前向推算；
 * - 手动任务日期保持不变，只校验收敛为 warnings；
 * - 汇总任务（task_type=summary 或有子任务）日期由子任务最早开始/最晚结束推导；
 * - 根任务日期汇总为项目开始/结束。
 */
export function schedulePlan(
  taskRows: PlanTaskRow[],
  dependencies: PlanDependencyRow[],
  calendar?: Record<string, any> | PlanCalendarConfig | null,
  options?: PlanScheduleOptions
): PlanScheduleResult {
  const cal = prepareCalendar(calendar);
  const { nodes, children } = buildScheduleNodes(taskRows);

  const pinnedIds = new Set<number>(options?.pinnedTaskIds || []);
  for (const id of pinnedIds) {
    const node = nodes.get(id);
    if (node && !node.isSummary && !node.manual) {
      // 缺少任一端日期时无法作为锚点，仍走正常推算
      node.pinned = !!(node.start && node.end);
    }
  }

  const ids = new Set<number>(taskRows.map((row) => row.id));

  const incoming = buildIncoming(dependencies, ids);
  const { order, hasCycle } = topoSort(nodes, dependencies);
  const warnings: PlanScheduleWarning[] = [];
  if (hasCycle) {
    warnings.push({
      code: 'dependency_cycle',
      message: '依赖关系存在环，环上任务未参与本次自动排期',
    });
  }

  // 两轮：第一轮用现有汇总日期推算，汇总后再用最新汇总日期推算一次
  for (let pass = 0; pass < 2; pass += 1) {
    const collect = pass === 1;
    forwardPass(nodes, order, incoming, cal, warnings, collect);
    rollupSummaries(nodes, children, cal);
  }

  const tasks: PlanTaskRow[] = [];
  const changedTaskIds: number[] = [];
  for (const row of taskRows) {
    const node = nodes.get(row.id)!;
    const beforeStart = toISODate(row.start_date);
    const beforeEnd = toISODate(row.end_date);
    const beforeDuration = normalizeDuration(row.duration_days);
    if (beforeStart !== node.start || beforeEnd !== node.end || beforeDuration !== node.duration) {
      changedTaskIds.push(row.id);
    }
    tasks.push({
      ...row,
      start_date: node.start,
      end_date: node.end,
      duration_days: node.duration,
    });
  }

  const rootStarts: string[] = [];
  const rootEnds: string[] = [];
  for (const node of nodes.values()) {
    if (node.parentId !== null) continue;
    if (node.start) rootStarts.push(node.start);
    if (node.end) rootEnds.push(node.end);
  }

  return {
    tasks,
    changedTaskIds,
    warnings,
    projectStartDate: minDate(rootStarts),
    projectEndDate: maxDate(rootEnds),
  };
}

/** 关键路径计算结果 */
export interface CriticalPathResult {
  /** 关键任务 ID（总时差为 0） */
  criticalTaskIds: number[];
  /** 关键依赖 ID（两端均为关键任务且该依赖为紧约束） */
  criticalDependencyIds: number[];
  /** 项目总工期（工作日天数，含首尾） */
  projectDuration: number;
  /** 依赖图是否存在环（有环时不返回关键路径） */
  hasCycle: boolean;
}

/**
 * CPM 关键路径计算（与自动排期共用同一套工期/依赖/日历口径）
 *
 * - 汇总任务不直接参与，只计算叶子任务；里程碑工期 0，作为节点参与；
 * - 前向：按依赖类型 FS/SS/FF/SF + lag 推算最早开始 ES / 最早结束 EF；
 * - 后向：以项目最晚结束（所有节点 EF 最大值）为基准推算 LS/LF；
 * - 总时差为 0（LS <= ES）的任务为关键任务；
 * - 关键边：两端均为关键任务，且该依赖在前向推算中为紧约束；
 * - 依赖成环时返回 hasCycle=true，关键路径为空。
 */
export function computeCriticalPath(
  taskRows: PlanTaskRow[],
  dependencies: PlanDependencyRow[],
  calendar?: Record<string, any> | PlanCalendarConfig | null
): CriticalPathResult {
  const cal = prepareCalendar(calendar);
  const { nodes } = buildScheduleNodes(taskRows);

  // 先在最全的图上做环检测（含汇总任务），有环直接返回
  const { hasCycle } = topoSort(nodes, dependencies);
  if (hasCycle) {
    return { criticalTaskIds: [], criticalDependencyIds: [], projectDuration: 0, hasCycle: true };
  }

  // 汇总任务不直接参与 CPM
  const participating = new Map<number, ScheduleNode>();
  for (const [id, node] of nodes) {
    if (!node.isSummary) participating.set(id, node);
  }
  const participatingIds = new Set(participating.keys());
  if (participating.size === 0) {
    return { criticalTaskIds: [], criticalDependencyIds: [], projectDuration: 0, hasCycle: false };
  }

  // 仅保留两端都参与 CPM 的依赖（含汇总任务的依赖不参与）
  const cpmDeps = dependencies.filter(
    (dep) =>
      dep.predecessor_id !== dep.successor_id &&
      participatingIds.has(dep.predecessor_id) &&
      participatingIds.has(dep.successor_id)
  );

  const { order } = topoSort(participating, cpmDeps);
  if (order.length !== participating.size) {
    return { criticalTaskIds: [], criticalDependencyIds: [], projectDuration: 0, hasCycle: true };
  }

  const fallbackStart =
    minDate(
      [...participating.values()]
        .map((node) => node.start)
        .filter((value): value is string => !!value)
    ) || new Date().toISOString().slice(0, 10);

  const es = new Map<number, string>();
  const ef = new Map<number, string>();
  const incoming = buildIncoming(cpmDeps, participatingIds);

  // 前向：最早开始 / 最早结束
  for (const id of order) {
    const node = participating.get(id)!;
    const duration = node.isMilestone ? 0 : node.duration > 0 ? node.duration : 1;

    // 手动任务日期固定，直接作为前向约束
    if (node.manual && node.start && node.end) {
      es.set(id, formatISODate(nextWorkdayMs(parseISODate(node.start), cal)));
      ef.set(id, formatISODate(nextWorkdayMs(parseISODate(node.end), cal)));
      continue;
    }

    const startCandidates: string[] = [];
    const endCandidates: string[] = [];
    for (const dep of incoming.get(id) || []) {
      const predEs = es.get(dep.predecessor_id);
      const predEf = ef.get(dep.predecessor_id);
      if (!predEs || !predEf) continue;
      const lag = Math.trunc(Number(dep.lag_days) || 0);
      switch (dep.dep_type) {
        case 'FS':
          startCandidates.push(formatISODate(addWorkdaysMs(parseISODate(predEf), 1 + lag, cal)));
          break;
        case 'SS':
          startCandidates.push(formatISODate(addWorkdaysMs(parseISODate(predEs), lag, cal)));
          break;
        case 'FF':
          endCandidates.push(formatISODate(addWorkdaysMs(parseISODate(predEf), lag, cal)));
          break;
        case 'SF':
          endCandidates.push(formatISODate(addWorkdaysMs(parseISODate(predEs), lag, cal)));
          break;
      }
    }

    let start: string | null = null;
    let end: string | null = null;
    if (startCandidates.length === 0 && endCandidates.length === 0) {
      // 无依赖：以现有日期为锚点，仅补齐缺失的另一端；都缺失时取全局最早开始
      if (node.start) {
        start = formatISODate(nextWorkdayMs(parseISODate(node.start), cal));
        end = endDateFromStartMs(start, duration, cal);
      } else if (node.end) {
        end = formatISODate(nextWorkdayMs(parseISODate(node.end), cal));
        start = startDateFromEndMs(end, duration, cal);
      } else {
        start = formatISODate(nextWorkdayMs(parseISODate(fallbackStart), cal));
        end = endDateFromStartMs(start, duration, cal);
      }
    } else {
      start = maxDate(startCandidates);
      end = maxDate(endCandidates);
      if (start) start = formatISODate(nextWorkdayMs(parseISODate(start), cal));
      if (end) end = formatISODate(nextWorkdayMs(parseISODate(end), cal));
      if (start && end) {
        // 同时满足开始/结束下界的最早可行开始
        const startByEnd = startDateFromEndMs(end, duration, cal);
        if (startByEnd > start) start = formatISODate(nextWorkdayMs(parseISODate(startByEnd), cal));
        end = endDateFromStartMs(start, duration, cal);
      } else if (start) {
        end = endDateFromStartMs(start, duration, cal);
      } else if (end) {
        start = startDateFromEndMs(end, duration, cal);
      }
    }

    if (start && end) {
      es.set(id, start);
      ef.set(id, end);
    }
  }

  const esValues = [...es.values()];
  const efValues = [...ef.values()];
  if (esValues.length === 0 || efValues.length === 0) {
    return { criticalTaskIds: [], criticalDependencyIds: [], projectDuration: 0, hasCycle: false };
  }
  const projectStart = minDate(esValues)!;
  const projectEnd = maxDate(efValues)!;
  const projectDuration = countWorkdaysMs(projectStart, projectEnd, cal);

  const outgoing = new Map<number, PlanDependencyRow[]>();
  for (const dep of cpmDeps) {
    const list = outgoing.get(dep.predecessor_id);
    if (list) list.push(dep);
    else outgoing.set(dep.predecessor_id, [dep]);
  }

  const ls = new Map<number, string>();
  const lf = new Map<number, string>();

  // 后向：最晚开始 / 最晚结束
  for (const id of [...order].reverse()) {
    const node = participating.get(id)!;
    const duration = node.isMilestone ? 0 : node.duration > 0 ? node.duration : 1;
    const startCandidates: string[] = [];
    const endCandidates: string[] = [];

    for (const dep of outgoing.get(id) || []) {
      const succLs = ls.get(dep.successor_id);
      const succLf = lf.get(dep.successor_id);
      if (!succLs || !succLf) continue;
      const lag = Math.trunc(Number(dep.lag_days) || 0);
      switch (dep.dep_type) {
        case 'FS':
          endCandidates.push(formatISODate(addWorkdaysMs(parseISODate(succLs), -1 - lag, cal)));
          break;
        case 'SS':
          startCandidates.push(formatISODate(addWorkdaysMs(parseISODate(succLs), -lag, cal)));
          break;
        case 'FF':
          endCandidates.push(formatISODate(addWorkdaysMs(parseISODate(succLf), -lag, cal)));
          break;
        case 'SF':
          startCandidates.push(formatISODate(addWorkdaysMs(parseISODate(succLf), -lag, cal)));
          break;
      }
    }

    let latestFinish = minDate([projectEnd, ...endCandidates])!;
    let latestStart = startDateFromEndMs(latestFinish, duration, cal);
    const startBound = minDate(startCandidates);
    if (startBound && startBound < latestStart) {
      latestStart = startBound;
      latestFinish = endDateFromStartMs(latestStart, duration, cal);
    }
    ls.set(id, latestStart);
    lf.set(id, latestFinish);
  }

  // 总时差为 0（LS <= ES）的任务为关键任务
  const criticalTaskIds: number[] = [];
  for (const id of participating.keys()) {
    const earliestStart = es.get(id);
    const latestStart = ls.get(id);
    if (!earliestStart || !latestStart) continue;
    if (latestStart <= earliestStart) criticalTaskIds.push(id);
  }
  criticalTaskIds.sort((a, b) => a - b);
  const criticalSet = new Set(criticalTaskIds);

  // 关键边：两端关键 + 前向紧约束
  const criticalDependencyIds: number[] = [];
  for (const dep of cpmDeps) {
    if (!criticalSet.has(dep.predecessor_id) || !criticalSet.has(dep.successor_id)) continue;
    const predEs = es.get(dep.predecessor_id)!;
    const predEf = ef.get(dep.predecessor_id)!;
    const succEs = es.get(dep.successor_id)!;
    const succEf = ef.get(dep.successor_id)!;
    const lag = Math.trunc(Number(dep.lag_days) || 0);
    let required: string;
    let actual: string;
    switch (dep.dep_type) {
      case 'FS':
        required = formatISODate(addWorkdaysMs(parseISODate(predEf), 1 + lag, cal));
        actual = succEs;
        break;
      case 'SS':
        required = formatISODate(addWorkdaysMs(parseISODate(predEs), lag, cal));
        actual = succEs;
        break;
      case 'FF':
        required = formatISODate(addWorkdaysMs(parseISODate(predEf), lag, cal));
        actual = succEf;
        break;
      case 'SF':
        required = formatISODate(addWorkdaysMs(parseISODate(predEs), lag, cal));
        actual = succEf;
        break;
    }
    if (required === actual) criticalDependencyIds.push(dep.id);
  }
  criticalDependencyIds.sort((a, b) => a - b);

  return { criticalTaskIds, criticalDependencyIds, projectDuration, hasCycle: false };
}
