/**
 * 类型定义
 */

/** 全局角色（admin 为系统管理员，与项目总监同等系统权限） */
export type GlobalRole = 'director' | 'admin' | 'manager' | 'leader' | 'member';

/** 项目内角色 */
export type ProjectRole = 'manager' | 'leader' | 'member';

/** 数据权限范围 */
export interface DataScope {
  /** all: 全部数据（项目总监）; project: 管理的项目; group: 所在小组; self: 仅本人 */
  type: 'all' | 'project' | 'group' | 'self';
  /** 有权访问的用户ID列表（all 时为 null） */
  userIds: number[] | null;
  /** 有权访问的项目ID列表（all 时为 null） */
  projectIds: number[] | null;
  /** 我担任组长的小组ID列表（用于跨组标记日志的可见性判断） */
  ledGroupIds: number[];
}

/** 请求中挂载的用户信息 */
export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: GlobalRole;
}

export interface UserRow {
  id: number;
  username: string;
  email: string;
  password_hash: string;
  display_name: string;
  role: GlobalRole;
  created_at: string;
  updated_at: string;
}

export interface ProjectRow {
  id: number;
  name: string;
  description: string | null;
  status: string;
  created_by: number;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectMemberRow {
  id: number;
  project_id: number;
  user_id: number;
  project_role: ProjectRole;
  group_id: number | null;
  joined_at: string;
}

export interface WorkLogRow {
  id: number;
  user_id: number;
  project_id: number | null;
  log_date: string;
  content: string;
  optimized_content: string | null;
  ai_provider: string | null;
  hours: number | null;
  created_at: string;
  updated_at: string;
}

export interface UserPromptRow {
  id: number;
  user_id: number;
  type: 'log_optimize' | 'report' | 'chat';
  name: string;
  content: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConversationRow {
  id: number;
  user_id: number;
  title: string;
  provider: string;
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  id: number;
  conversation_id: number;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export interface ReportRow {
  id: number;
  type: 'weekly' | 'monthly';
  scope: 'personal' | 'project';
  user_id: number;
  target_user_id: number | null;
  project_id: number | null;
  period_start: string;
  period_end: string;
  content: string;
  ai_provider: string | null;
  created_at: string;
}

// ==================== 项目计划管理（v1.6.0） ====================

/** 项目计划主表行 */
export interface PlanRow {
  id: number;
  project_id: number;
  name: string;
  description: string | null;
  start_date: string | Date | null;
  end_date: string | Date | null;
  calendar: Record<string, any>;
  settings: Record<string, any>;
  version: number;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

/** 计划任务行 */
export interface PlanTaskRow {
  id: number;
  plan_id: number;
  project_id: number;
  parent_id: number | null;
  wbs_code: string | null;
  depth: number;
  sort_order: number | string;
  name: string;
  task_type: 'task' | 'summary' | 'milestone';
  start_date: string | Date | null;
  end_date: string | Date | null;
  duration_days: number | string;
  progress: number;
  priority: string;
  schedule_mode: 'auto' | 'manual';
  is_collapsed: boolean;
  notes: string | null;
  cell_styles: Record<string, any>;
  custom_fields: Record<string, any>;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

/** 计划任务依赖行 */
export interface PlanDependencyRow {
  id: number;
  plan_id: number;
  predecessor_id: number;
  successor_id: number;
  dep_type: 'FS' | 'SS' | 'FF' | 'SF';
  lag_days: number | string;
  created_at: string;
}

/** 计划任务资源分配行（含 join users 的展示字段） */
export interface PlanAssigneeRow {
  id: number;
  plan_id: number;
  task_id: number;
  user_id: number;
  allocation_pct: number | string;
  planned_hours: number | string | null;
  role: string | null;
  created_at: string;
  display_name?: string;
  username?: string;
}

/** 里程碑交付物行 */
export interface PlanDeliverableRow {
  id: number;
  plan_id: number;
  task_id: number;
  name: string;
  description: string | null;
  sort_order: number;
  created_at: string;
}

/** 任务链接行 */
export interface PlanTaskLinkRow {
  id: number;
  plan_id: number;
  task_id: number;
  title: string;
  url: string;
  link_type: 'hyperlink' | 'attachment';
  sort_order: number;
  created_at: string;
}

/** 计划列配置行 */
export interface PlanColumnRow {
  id: number;
  plan_id: number;
  user_id: number | null;
  column_key: string;
  label: string | null;
  visible: boolean;
  width: number;
  sort_order: number;
  is_custom: boolean;
  config: Record<string, any>;
  created_at: string;
  updated_at: string;
}

/** 资源分配出参 */
export interface PlanAssigneeView {
  id: number;
  userId: number;
  username: string;
  displayName: string;
  allocationPct: number;
  plannedHours: number | null;
  role: string | null;
}

/** 交付物出参 */
export interface PlanDeliverableView {
  id: number;
  name: string;
  description: string | null;
  sortOrder: number;
}

/** 任务链接出参 */
export interface PlanTaskLinkView {
  id: number;
  title: string;
  url: string;
  linkType: string;
  sortOrder: number;
}

/** 计划任务出参（扁平列表，按树先序排列，含 WBS） */
export interface PlanTaskView {
  id: number;
  parentId: number | null;
  wbsCode: string;
  depth: number;
  sortOrder: number;
  name: string;
  taskType: string;
  startDate: string | null;
  endDate: string | null;
  durationDays: number;
  progress: number;
  priority: string;
  scheduleMode: string;
  isCollapsed: boolean;
  notes: string | null;
  cellStyles: Record<string, any>;
  customFields: Record<string, any>;
  assignees: PlanAssigneeView[];
  deliverables: PlanDeliverableView[];
  links: PlanTaskLinkView[];
}

/** 依赖出参 */
export interface PlanDependencyView {
  id: number;
  predecessorId: number;
  successorId: number;
  depType: string;
  lagDays: number;
}

/** 列配置出参 */
export interface PlanColumnView {
  columnKey: string;
  label: string | null;
  visible: boolean;
  width: number;
  sortOrder: number;
  isCustom: boolean;
  config: Record<string, any>;
}

/** 项目成员出参（含多组归属） */
export interface PlanMemberView {
  userId: number;
  username: string;
  displayName: string;
  projectRole: ProjectRole;
  groupIds: number[];
  groupNames: string[];
}

/** 计划聚合出参 */
export interface PlanAggregate {
  plan: PlanView;
  tasks: PlanTaskView[];
  dependencies: PlanDependencyView[];
  columns: PlanColumnView[];
  members: PlanMemberView[];
}

/** 计划主表出参 */
export interface PlanView {
  id: number;
  projectId: number;
  name: string;
  description: string | null;
  startDate: string | null;
  endDate: string | null;
  calendar: Record<string, any>;
  settings: Record<string, any>;
  version: number;
}

/** 甘特图缩放粒度 */
export type PlanGanttZoom = 'day' | 'week' | 'month';

/** 甘特图条着色依据 */
export type PlanGanttBarColorBy = 'taskType' | 'priority' | 'progress' | 'assignee';

/** 甘特图条标签可选字段 */
export type PlanGanttLabelField =
  | 'name'
  | 'progress'
  | 'assignees'
  | 'startDate'
  | 'endDate'
  | 'duration'
  | 'priority';

/** 甘特图显示配置（部分更新，仅传需要修改的字段） */
export interface PlanGanttSettingsInput {
  show?: boolean;
  zoom?: PlanGanttZoom;
  rowHeight?: number;
  barColorBy?: PlanGanttBarColorBy;
  barColors?: Record<string, string>;
  labelFields?: PlanGanttLabelField[];
  showDependencies?: boolean;
  showTodayLine?: boolean;
  showWeekend?: boolean;
  showProgress?: boolean;
  showMilestones?: boolean;
  criticalPath?: boolean;
  criticalColor?: string;
}

/** 更新计划入参 */
export interface UpdatePlanInput {
  name?: string;
  startDate?: string;
  endDate?: string;
  /** 工作日历（与现有 calendar 合并：workdays/holidays） */
  calendar?: PlanCalendarInput;
  /** 计划设置（目前仅甘特图配置，与现有 settings 合并） */
  settings?: { gantt?: PlanGanttSettingsInput };
  baseVersion: number;
}

/** 工作日历入参（1=周一 ... 7=周日） */
export interface PlanCalendarInput {
  workdays?: number[];
  holidays?: string[];
}

/** 依赖类型：FS 完成-开始 / SS 开始-开始 / FF 完成-完成 / SF 开始-完成 */
export type PlanDependencyType = 'FS' | 'SS' | 'FF' | 'SF';

/** 新增依赖入参 */
export interface CreatePlanDependencyInput {
  predecessorId: number;
  successorId: number;
  depType: PlanDependencyType;
  lagDays: number;
  baseVersion: number;
}

/** 修改依赖入参（仅类型/延隔） */
export interface UpdatePlanDependencyInput {
  depType?: PlanDependencyType;
  lagDays?: number;
  baseVersion: number;
}

/** 任务类型 */
export type PlanTaskType = 'task' | 'summary' | 'milestone';

/** 任务优先级 */
export type PlanTaskPriority = 'highest' | 'high' | 'normal' | 'low' | 'lowest' | 'none';

/** 排期模式 */
export type PlanScheduleMode = 'auto' | 'manual';

/** 新增任务入参（parentId 省略时按参考任务推导；beforeTaskId/afterTaskId 二选一） */
export interface CreatePlanTaskInput {
  name: string;
  parentId?: number | null;
  beforeTaskId?: number | null;
  afterTaskId?: number | null;
  taskType?: PlanTaskType;
  startDate?: string | null;
  endDate?: string | null;
  durationDays?: number;
  progress?: number;
  priority?: PlanTaskPriority;
  scheduleMode?: PlanScheduleMode;
  notes?: string | null;
  cellStyles?: Record<string, any>;
  customFields?: Record<string, any>;
  baseVersion: number;
}

/** 更新任务入参（仅字段更新；层级调整走 move） */
export interface UpdatePlanTaskInput {
  name?: string;
  taskType?: PlanTaskType;
  startDate?: string | null;
  endDate?: string | null;
  durationDays?: number;
  progress?: number;
  priority?: PlanTaskPriority;
  scheduleMode?: PlanScheduleMode;
  isCollapsed?: boolean;
  notes?: string | null;
  cellStyles?: Record<string, any>;
  customFields?: Record<string, any>;
  baseVersion: number;
}

/** 移动任务入参（目标父级 + 目标位置） */
export interface MovePlanTaskInput {
  parentId: number | null;
  beforeTaskId?: number | null;
  afterTaskId?: number | null;
  baseVersion: number;
}

/** 单列配置入参 */
export interface PlanColumnInput {
  columnKey: string;
  label?: string | null;
  visible?: boolean;
  width?: number;
  sortOrder?: number;
  isCustom?: boolean;
  config?: Record<string, any>;
}

/** 批量保存列配置入参（scope 缺省为 plan，即计划级默认） */
export interface SavePlanColumnsInput {
  columns: PlanColumnInput[];
  scope?: 'plan' | 'user';
  baseVersion: number;
}

// ==================== 阶段 4：资源分配 / 交付物 / 任务链接 ====================

/** 链接类型：hyperlink 超链接 / attachment 附件地址 */
export type PlanLinkType = 'hyperlink' | 'attachment';

/** 新增资源分配入参（userId 必须为项目成员） */
export interface CreatePlanAssigneeInput {
  userId: number;
  allocationPct?: number;
  plannedHours?: number | null;
  role?: string | null;
  baseVersion: number;
}

/** 修改资源分配入参 */
export interface UpdatePlanAssigneeInput {
  allocationPct?: number;
  plannedHours?: number | null;
  role?: string | null;
  baseVersion: number;
}

/** 新增交付物入参 */
export interface CreatePlanDeliverableInput {
  name: string;
  description?: string | null;
  sortOrder?: number;
  baseVersion: number;
}

/** 修改交付物入参 */
export interface UpdatePlanDeliverableInput {
  name?: string;
  description?: string | null;
  sortOrder?: number;
  baseVersion: number;
}

/** 新增任务链接入参（url 仅允许 http/https） */
export interface CreatePlanTaskLinkInput {
  title: string;
  url: string;
  linkType?: PlanLinkType;
  sortOrder?: number;
  baseVersion: number;
}

/** 修改任务链接入参 */
export interface UpdatePlanTaskLinkInput {
  title?: string;
  url?: string;
  linkType?: PlanLinkType;
  sortOrder?: number;
  baseVersion: number;
}

// ==================== 阶段 5：计划版本管理与恢复 ====================

/** 快照结构版本：结构变更时递增，恢复时校验不兼容则拒绝 */
export const PLAN_SNAPSHOT_SCHEMA_VERSION = 1;

/** 快照内的计划主表字段 */
export interface PlanSnapshotPlan {
  name: string;
  description: string | null;
  startDate: string | null;
  endDate: string | null;
  calendar: Record<string, any>;
  settings: Record<string, any>;
}

/** 快照内的任务（保留快照时原 ID，恢复时映射为新 ID） */
export interface PlanSnapshotTask {
  id: number;
  parentId: number | null;
  wbsCode: string | null;
  depth: number;
  sortOrder: number;
  name: string;
  taskType: 'task' | 'summary' | 'milestone';
  startDate: string | null;
  endDate: string | null;
  durationDays: number;
  progress: number;
  priority: string;
  scheduleMode: 'auto' | 'manual';
  isCollapsed: boolean;
  notes: string | null;
  cellStyles: Record<string, any>;
  customFields: Record<string, any>;
}

/** 快照内的依赖 */
export interface PlanSnapshotDependency {
  id: number;
  predecessorId: number;
  successorId: number;
  depType: 'FS' | 'SS' | 'FF' | 'SF';
  lagDays: number;
}

/** 快照内的资源分配 */
export interface PlanSnapshotAssignee {
  id: number;
  taskId: number;
  userId: number;
  allocationPct: number;
  plannedHours: number | null;
  role: string | null;
}

/** 快照内的交付物 */
export interface PlanSnapshotDeliverable {
  id: number;
  taskId: number;
  name: string;
  description: string | null;
  sortOrder: number;
}

/** 快照内的任务链接 */
export interface PlanSnapshotLink {
  id: number;
  taskId: number;
  title: string;
  url: string;
  linkType: 'hyperlink' | 'attachment';
  sortOrder: number;
}

/** 快照内的计划级列配置（不含用户级覆盖） */
export interface PlanSnapshotColumn {
  columnKey: string;
  label: string | null;
  visible: boolean;
  width: number;
  sortOrder: number;
  isCustom: boolean;
  config: Record<string, any>;
}

/** 计划全量快照（JSONB） */
export interface PlanSnapshot {
  schemaVersion: number;
  plan: PlanSnapshotPlan;
  tasks: PlanSnapshotTask[];
  dependencies: PlanSnapshotDependency[];
  assignees: PlanSnapshotAssignee[];
  deliverables: PlanSnapshotDeliverable[];
  links: PlanSnapshotLink[];
  columns: PlanSnapshotColumn[];
}

/** 计划版本行 */
export interface PlanVersionRow {
  id: number;
  plan_id: number;
  version_no: number;
  name: string;
  remark: string | null;
  snapshot: PlanSnapshot;
  snapshot_schema_version: number;
  task_count: number;
  is_auto: boolean;
  restored_from_version_id: number | null;
  created_by: number | null;
  created_at: string;
  created_by_name?: string | null;
}

/** 版本摘要（列表 / 详情出参） */
export interface PlanVersionSummary {
  id: number;
  versionNo: number;
  name: string;
  description: string | null;
  taskCount: number;
  isAuto: boolean;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
  restoredFromVersionId: number | null;
}

/** 保存版本入参 */
export interface SavePlanVersionInput {
  name: string;
  description?: string | null;
  baseVersion: number;
}

/** 版本列表结果 */
export interface PlanVersionListResult {
  items: PlanVersionSummary[];
  total: number;
  page: number;
  pageSize: number;
}

/** 快照统计（详情接口不返回全量 JSON） */
export interface PlanSnapshotStats {
  tasks: number;
  dependencies: number;
  assignees: number;
  deliverables: number;
  links: number;
  columns: number;
  snapshotBytes: number;
}

/** 版本详情 */
export interface PlanVersionDetail {
  summary: PlanVersionSummary;
  schemaVersion: number;
  stats: PlanSnapshotStats;
}
