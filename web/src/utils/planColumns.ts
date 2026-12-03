/**
 * 项目计划列配置的默认定义
 * 后端未返回列配置（首次进入计划）时，前端使用以下内置列兜底。
 */
import type { PlanColumn } from '../types';

/** 内置列标识 → 默认标题 */
export const DEFAULT_COLUMN_LABELS: Record<string, string> = {
  wbs: 'WBS',
  name: '任务',
  type: '类型',
  startDate: '开始',
  endDate: '完成',
  durationDays: '工期',
  priority: '优先级',
  progress: '进度',
  predecessor: '前置任务',
  assignees: '资源',
  notes: '备注',
  deliverables: '交付物',
  links: '链接',
};

/** 内置列标识 → 默认宽度 */
export const DEFAULT_COLUMN_WIDTHS: Record<string, number> = {
  wbs: 70,
  name: 280,
  type: 90,
  startDate: 110,
  endDate: 110,
  durationDays: 80,
  priority: 90,
  progress: 110,
  predecessor: 110,
  assignees: 150,
  notes: 180,
  deliverables: 140,
  links: 120,
};

/** 内置列默认配置（顺序与宽度对齐参考图） */
export const DEFAULT_PLAN_COLUMNS: PlanColumn[] = [
  { columnKey: 'wbs', label: 'WBS', visible: true, width: 70, sortOrder: 0, isCustom: false, config: {} },
  { columnKey: 'name', label: '任务', visible: true, width: 280, sortOrder: 1, isCustom: false, config: {} },
  { columnKey: 'startDate', label: '开始', visible: true, width: 110, sortOrder: 2, isCustom: false, config: {} },
  { columnKey: 'endDate', label: '完成', visible: true, width: 110, sortOrder: 3, isCustom: false, config: {} },
  { columnKey: 'durationDays', label: '工期', visible: true, width: 80, sortOrder: 4, isCustom: false, config: {} },
  { columnKey: 'priority', label: '优先级', visible: true, width: 90, sortOrder: 5, isCustom: false, config: {} },
  { columnKey: 'progress', label: '进度', visible: true, width: 110, sortOrder: 6, isCustom: false, config: {} },
  { columnKey: 'predecessor', label: '前置任务', visible: true, width: 110, sortOrder: 7, isCustom: false, config: {} },
  { columnKey: 'assignees', label: '资源', visible: true, width: 150, sortOrder: 8, isCustom: false, config: {} },
  { columnKey: 'notes', label: '备注', visible: true, width: 180, sortOrder: 9, isCustom: false, config: {} },
];

/** 复制一份默认列配置，避免外部修改常量 */
export function cloneDefaultColumns(): PlanColumn[] {
  return DEFAULT_PLAN_COLUMNS.map((col) => ({ ...col, config: { ...col.config } }));
}

/** 复制一份接口返回的列配置（深拷贝 config） */
export function cloneColumns(columns: PlanColumn[]): PlanColumn[] {
  return columns.map((col) => ({ ...col, config: { ...(col.config || {}) } }));
}
