/**
 * 计划依赖与工作日历的前端辅助逻辑
 * 与 server/src/services/planSchedule.service.ts 的日期口径保持一致：
 * 日期为天级 YYYY-MM-DD，workdays 1=周一 ... 7=周日，holidays 命中工作日也跳过。
 */
import type { PlanCalendar, PlanDependency, PlanScheduleWarning, PlanTask } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WORKDAYS = [1, 2, 3, 4, 5];

export const DEP_TYPE_OPTIONS = [
  { value: 'FS', label: 'FS 完成-开始' },
  { value: 'SS', label: 'SS 开始-开始' },
  { value: 'FF', label: 'FF 完成-完成' },
  { value: 'SF', label: 'SF 开始-完成' },
];

export type DependencyDirection = 'predecessor' | 'successor';

/** 依赖写操作（前端按顺序调用接口，任一失败整体回滚刷新） */
export type DependencyOperation =
  | {
      kind: 'create';
      predecessorId: number;
      successorId: number;
      depType: string;
      lagDays: number;
    }
  | { kind: 'update'; dependencyId: number; depType: string; lagDays: number }
  | { kind: 'delete'; dependencyId: number };

export const WEEKDAY_OPTIONS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' },
];

export function depTypeLabel(type: string | null | undefined) {
  const option = DEP_TYPE_OPTIONS.find((item) => item.value === type);
  return option ? option.label.split(' ')[0] : type || 'FS';
}

/** 延隔展示：正数带 +，0 显示 +0 */
export function formatLag(lagDays: number | null | undefined) {
  const lag = Math.trunc(Number(lagDays) || 0);
  return `${lag >= 0 ? '+' : ''}${lag}`;
}

/** 归一化工作日历（非法值回退周一至周五，节假日去重排序） */
export function normalizeCalendar(input?: Partial<PlanCalendar> | Record<string, unknown> | null): PlanCalendar {
  const rawWorkdays = Array.isArray(input?.workdays) ? input!.workdays : DEFAULT_WORKDAYS;
  const workdays = [
    ...new Set(
      rawWorkdays.filter(
        (day): day is number =>
          typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 7
      )
    ),
  ].sort((a, b) => a - b);
  const rawHolidays = Array.isArray(input?.holidays) ? input!.holidays : [];
  const holidays = [
    ...new Set(
      rawHolidays.filter(
        (day): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
      )
    ),
  ].sort();
  return {
    workdays: workdays.length ? workdays : [...DEFAULT_WORKDAYS],
    holidays,
  };
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function parseISODate(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, (month || 1) - 1, day || 1);
}

function formatISODate(ms: number) {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function isoWeekday(ms: number) {
  const day = new Date(ms).getUTCDay();
  return day === 0 ? 7 : day;
}

function isWorkdayMs(ms: number, calendar: PlanCalendar) {
  return (
    calendar.workdays.includes(isoWeekday(ms)) &&
    !calendar.holidays.includes(formatISODate(ms))
  );
}

function nextWorkdayMs(ms: number, calendar: PlanCalendar) {
  let cursor = ms;
  while (!isWorkdayMs(cursor, calendar)) cursor += DAY_MS;
  return cursor;
}

/** 从指定日期起按工作日偏移（0 表示对齐到下一个工作日） */
export function addWorkdays(date: string, days: number, calendar: PlanCalendar) {
  let cursor = parseISODate(date);
  if (days === 0) return formatISODate(nextWorkdayMs(cursor, calendar));
  const step = days > 0 ? DAY_MS : -DAY_MS;
  let remaining = Math.abs(Math.trunc(days));
  while (remaining > 0) {
    cursor += step;
    if (isWorkdayMs(cursor, calendar)) remaining -= 1;
  }
  return formatISODate(cursor);
}

/**
 * 计算手动任务的依赖冲突（与后端 manual_dependency_conflict 判定一致）。
 * 自动任务由服务端排期改写日期，不在此处告警。
 */
export function computeManualWarnings(
  tasks: PlanTask[],
  dependencies: PlanDependency[],
  calendarInput?: Partial<PlanCalendar> | Record<string, unknown> | null
): PlanScheduleWarning[] {
  const calendar = normalizeCalendar(calendarInput);
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const incoming = new Map<number, PlanDependency[]>();
  for (const dep of dependencies) {
    if (!taskMap.has(dep.predecessorId) || !taskMap.has(dep.successorId)) continue;
    const bucket = incoming.get(dep.successorId);
    if (bucket) bucket.push(dep);
    else incoming.set(dep.successorId, [dep]);
  }

  const warnings: PlanScheduleWarning[] = [];
  for (const task of tasks) {
    if (task.scheduleMode !== 'manual') continue;
    const deps = incoming.get(task.id);
    if (!deps || !deps.length) continue;
    for (const dep of deps) {
      const predecessor = taskMap.get(dep.predecessorId);
      if (!predecessor) continue;
      if (!predecessor.startDate || !predecessor.endDate) continue;
      if (!task.startDate || !task.endDate) continue;

      const lag = Math.trunc(Number(dep.lagDays) || 0);
      let required = '';
      let actual = '';
      let label = '';
      switch (dep.depType) {
        case 'FS':
          required = addWorkdays(predecessor.endDate, 1 + lag, calendar);
          actual = task.startDate;
          label = '开始';
          break;
        case 'SS':
          required = addWorkdays(predecessor.startDate, lag, calendar);
          actual = task.startDate;
          label = '开始';
          break;
        case 'FF':
          required = addWorkdays(predecessor.endDate, lag, calendar);
          actual = task.endDate;
          label = '结束';
          break;
        case 'SF':
          required = addWorkdays(predecessor.startDate, lag, calendar);
          actual = task.endDate;
          label = '结束';
          break;
        default:
          break;
      }
      if (required && actual && actual < required) {
        warnings.push({
          code: 'manual_dependency_conflict',
          message: `手动任务${label}日期 ${actual} 早于依赖 ${dep.depType}${formatLag(lag)} 要求的最早${label}日期 ${required}`,
          taskId: task.id,
          dependencyId: dep.id,
        });
      }
    }
  }
  return warnings;
}
