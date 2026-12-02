/**
 * 甘特图显示配置的默认值与归一化逻辑。
 * 与 server/src/controllers/plan.controller.ts 的 settings.gantt 校验口径保持一致，
 * 非法/缺失字段回退默认值，保证渲染与设置弹窗都能安全使用。
 */
import type { PlanGanttSettings, PlanGanttZoom } from '../types';

export const GANTT_ZOOM_OPTIONS: { value: PlanGanttZoom; label: string }[] = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
];

export const GANTT_BAR_COLOR_BY_OPTIONS = [
  { value: 'taskType', label: '任务类型' },
  { value: 'priority', label: '优先级' },
  { value: 'progress', label: '进度' },
  { value: 'assignee', label: '资源' },
];

export const GANTT_LABEL_FIELD_OPTIONS = [
  { value: 'name', label: '任务名' },
  { value: 'progress', label: '进度' },
  { value: 'assignees', label: '资源' },
  { value: 'startDate', label: '开始日期' },
  { value: 'endDate', label: '结束日期' },
  { value: 'duration', label: '工期' },
  { value: 'priority', label: '优先级' },
];

export const GANTT_LABEL_FIELDS = GANTT_LABEL_FIELD_OPTIONS.map((item) => item.value);

export const GANTT_BAR_COLOR_BYS = GANTT_BAR_COLOR_BY_OPTIONS.map((item) => item.value);

export const GANTT_ZOOMS = GANTT_ZOOM_OPTIONS.map((item) => item.value);

export const PRIORITY_OPTIONS = [
  { value: 'highest', label: '最高' },
  { value: 'high', label: '高' },
  { value: 'normal', label: '普通' },
  { value: 'low', label: '低' },
  { value: 'lowest', label: '最低' },
  { value: 'none', label: '无' },
];

export const PROGRESS_BUCKETS = [
  { key: 'progress-0', label: '0-25%' },
  { key: 'progress-1', label: '26-50%' },
  { key: 'progress-2', label: '51-75%' },
  { key: 'progress-3', label: '76-100%' },
];

export const GANTT_BASE_COLOR_FIELDS = [
  { key: 'task', label: '任务' },
  { key: 'summary', label: '汇总' },
  { key: 'milestone', label: '里程碑' },
  { key: 'overdue', label: '超期' },
];

/** 优先级配色（barColorBy=priority 时使用，可在设置中覆盖） */
export const DEFAULT_PRIORITY_COLORS: Record<string, string> = {
  'priority-highest': '#F56C6C',
  'priority-high': '#E6A23C',
  'priority-normal': '#409EFF',
  'priority-low': '#67C23A',
  'priority-lowest': '#909399',
  'priority-none': '#C0C4CC',
};

/** 进度区间配色（barColorBy=progress 时使用，可在设置中覆盖） */
export const DEFAULT_PROGRESS_COLORS: Record<string, string> = {
  'progress-0': '#C0C4CC',
  'progress-1': '#E6A23C',
  'progress-2': '#409EFF',
  'progress-3': '#67C23A',
};

/** 资源配色（barColorBy=assignee 时按成员自动取色） */
export const ASSIGNEE_PALETTE = [
  '#409EFF',
  '#67C23A',
  '#E6A23C',
  '#F56C6C',
  '#909399',
  '#9B59B6',
  '#00B8A9',
  '#D46B08',
];

export const DEFAULT_GANTT_SETTINGS: PlanGanttSettings = {
  show: true,
  zoom: 'day',
  rowHeight: 34,
  barColorBy: 'taskType',
  barColors: {
    task: '#409EFF',
    summary: '#303133',
    milestone: '#E6A23C',
    overdue: '#F56C6C',
  },
  labelFields: ['name'],
  showDependencies: true,
  showTodayLine: true,
  showWeekend: true,
  showProgress: true,
  showMilestones: true,
  dateFormat: 'MM-DD',
  criticalPath: true,
  criticalColor: '#F56C6C',
};

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const BOOLEAN_FIELDS: (keyof PlanGanttSettings)[] = [
  'show',
  'showDependencies',
  'showTodayLine',
  'showWeekend',
  'showProgress',
  'showMilestones',
  'criticalPath',
];

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

/** 归一化单个颜色配置对象（仅保留合法 #RGB/#RRGGBB） */
export function normalizeBarColors(input: unknown, base: Record<string, string> = {}) {
  const merged: Record<string, string> = { ...DEFAULT_GANTT_SETTINGS.barColors, ...base };
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (!key || key.length > 30) continue;
      if (isHexColor(value)) merged[key] = value;
    }
  }
  return merged;
}

/**
 * 将服务端/本地可能不完整的配置归一化为完整配置。
 * - 非法枚举/越界行高/非法颜色回退默认值；
 * - labelFields 去重并过滤非法项（允许空数组表示不显示标签）。
 */
export function normalizeGanttSettings(
  input?: Partial<PlanGanttSettings> | Record<string, unknown> | null
): PlanGanttSettings {
  const raw = (input || {}) as Record<string, unknown>;
  const settings: PlanGanttSettings = {
    ...DEFAULT_GANTT_SETTINGS,
    barColors: normalizeBarColors(raw.barColors, {
      ...DEFAULT_PRIORITY_COLORS,
      ...DEFAULT_PROGRESS_COLORS,
    }),
    labelFields: [...DEFAULT_GANTT_SETTINGS.labelFields],
  };

  for (const field of BOOLEAN_FIELDS) {
    if (typeof raw[field] === 'boolean') {
      (settings as unknown as Record<string, unknown>)[field] = raw[field];
    }
  }

  if (GANTT_ZOOMS.includes(raw.zoom as PlanGanttZoom)) {
    settings.zoom = raw.zoom as PlanGanttZoom;
  }
  if (GANTT_BAR_COLOR_BYS.includes(raw.barColorBy as string)) {
    settings.barColorBy = raw.barColorBy as string;
  }
  if (typeof raw.rowHeight === 'number' && Number.isInteger(raw.rowHeight)) {
    settings.rowHeight = Math.min(120, Math.max(16, raw.rowHeight));
  }
  if (typeof raw.dateFormat === 'string' && raw.dateFormat) {
    settings.dateFormat = raw.dateFormat.slice(0, 20);
  }
  if (isHexColor(raw.criticalColor)) settings.criticalColor = raw.criticalColor;
  if (Array.isArray(raw.labelFields)) {
    const seen = new Set<string>();
    settings.labelFields = [];
    for (const field of raw.labelFields) {
      if (typeof field !== 'string' || !GANTT_LABEL_FIELDS.includes(field)) continue;
      if (seen.has(field)) continue;
      seen.add(field);
      settings.labelFields.push(field);
      if (settings.labelFields.length >= 10) break;
    }
  } else if (raw.labelFields !== undefined) {
    settings.labelFields = [];
  }

  return settings;
}

export function priorityLabel(priority: string | null | undefined) {
  return (
    PRIORITY_OPTIONS.find((item) => item.value === priority)?.label || priority || '—'
  );
}

/** 进度 → 配色键（0-25/26-50/51-75/76-100） */
export function progressColorKey(progress: number | null | undefined) {
  const value = Math.max(0, Math.min(100, Number(progress) || 0));
  if (value <= 25) return 'progress-0';
  if (value <= 50) return 'progress-1';
  if (value <= 75) return 'progress-2';
  return 'progress-3';
}
