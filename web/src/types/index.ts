/**
 * 前端类型定义
 */

/** 全局角色 */
export type GlobalRole = 'director' | 'admin' | 'manager' | 'leader' | 'member';

/** 项目内角色 */
export type ProjectRole = 'manager' | 'leader' | 'member';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: GlobalRole;
}

export interface Membership {
  projectId: number;
  projectName: string;
  projectRole: ProjectRole;
  groupId: number | null;
  groupName: string | null;
}

export interface UserInfo extends AuthUser {
  email: string;
  memberships: Membership[];
  created_at: string;
}

export interface Project {
  id: number;
  name: string;
  description: string | null;
  status: string;
  created_by: number;
  start_date: string | null;
  end_date: string | null;
  member_count: number;
  log_count: number;
  groups: ProjectGroup[];
  members: ProjectMember[];
  myRole: ProjectRole | null;
}

export interface ProjectGroup {
  id: number;
  project_id: number;
  name: string;
  leader_id: number | null;
  leaderName?: string | null;
}

export interface ProjectMember {
  userId: number;
  username: string;
  displayName: string;
  projectRole: ProjectRole;
  groupId: number | null;
  groupName: string | null;
  /** 多组归属（一人可同时属于多个小组） */
  groupIds?: number[];
  groupNames?: string[];
}

/** 日志的小组标记（含该组投入工时） */
export interface LogGroupMark {
  groupId: number;
  groupName?: string;
  hours?: number | null;
}

export interface WorkLog {
  id: number;
  user_id: number;
  project_id: number | null;
  log_date: string;
  content: string;
  optimized_content: string | null;
  ai_provider: string | null;
  hours: number | null;
  /** 日志来源：v1 旧版填报 / v2 新版对话式 */
  source: string;
  /** AI 质检得分（0~100，v2 日志保存时记录） */
  ai_score: number | null;
  created_at: string;
  updated_at: string;
  user_name?: string;
  username?: string;
  project_name?: string;
  /** 涉及的小组标记（跨组协作） */
  group_marks?: LogGroupMark[];
  /** 跨周修改申请状态：none=未申请 pending=待审批 approved=已通过（可编辑一次） */
  edit_approval_status?: 'none' | 'pending' | 'approved';
}

export interface LogStats {
  scopeType: 'self' | 'team';
  total: number;
  today: number;
  activeUsers: number;
  avgScore: number | null;
  todayScore: number | null;
  todayUsers: number;
  weekProgress: { filled: number; total: number };
  trend7d: { date: string; cnt: number }[];
  byProject: { id: number; name: string; cnt: number }[];
}

export interface UserPrompt {
  id: number;
  user_id: number;
  type: 'log_optimize' | 'report' | 'chat' | 'plan_generate' | 'plan_review';
  name: string;
  content: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

/** 系统默认提示词（用户无自定义时使用） */
export interface SystemPrompt {
  id: number;
  type:
    | 'log_optimize'
    | 'log_review'
    | 'report'
    | 'chat'
    | 'log_template'
    | 'plan_generate'
    | 'plan_review';
  name: string;
  content: string;
}

export interface Conversation {
  id: number;
  user_id: number;
  title: string;
  provider: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: number;
  conversation_id: number;
  role: 'user' | 'assistant';
  content: string;
  /** AI 思考过程（仅 assistant 消息，可能为空） */
  think?: string | null;
  created_at: string;
}

export interface Report {
  id: number;
  type: 'weekly' | 'monthly';
  scope: 'personal' | 'project' | 'group';
  user_id: number;
  target_user_id: number | null;
  project_id: number | null;
  /** 项目报告指定的小组（按小组生成时非空） */
  group_id?: number | null;
  period_start: string;
  period_end: string;
  content: string;
  ai_provider: string | null;
  created_at: string;
  generator_name?: string;
  target_name?: string | null;
  project_name?: string | null;
  group_name?: string | null;
}

// ==================== 项目计划 ====================

/** 计划主表 */
export interface Plan {
  id: number;
  projectId: number;
  name: string;
  description: string | null;
  startDate: string | null;
  endDate: string | null;
  calendar: Record<string, unknown>;
  settings: Record<string, unknown>;
  /** 并发锁版本（PUT 时作为 baseVersion） */
  version: number;
}

/** 任务资源分配 */
export interface PlanAssignee {
  /** 资源分配记录 ID（修改/移除时使用） */
  id: number;
  userId: number;
  username: string;
  displayName: string;
  allocationPct: number;
  plannedHours: number | null;
  role: string | null;
}

/** 里程碑交付物 */
export interface PlanDeliverable {
  id: number;
  name: string;
  description: string | null;
  sortOrder: number;
}

/** 任务链接 */
export interface PlanLink {
  id: number;
  title: string;
  url: string;
  linkType: string;
  sortOrder: number;
}

/**
 * 单元格样式（plan_tasks.cell_styles 的值）
 * 键为列 columnKey；`__row__` 为整行样式。字段缺失时按默认样式渲染。
 */
export interface PlanCellStyle {
  fontFamily?: string;
  /** 8~48 */
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** #RRGGBB 或 #RGB */
  color?: string;
  /** #RRGGBB 或 #RGB */
  background?: string;
  align?: 'left' | 'center' | 'right';
  wrap?: boolean;
}

/** 计划任务（扁平先序列表，含 WBS 编号与深度） */
export interface PlanTask {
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
  cellStyles: Record<string, unknown>;
  customFields: Record<string, unknown>;
  assignees: PlanAssignee[];
  deliverables: PlanDeliverable[];
  links: PlanLink[];
}

/** 任务依赖 */
export interface PlanDependency {
  id: number;
  predecessorId: number;
  successorId: number;
  /** FS/SS/FF/SF */
  depType: string;
  lagDays: number;
}

/** 关键路径（CPM）结果；hasCycle=true 时关键路径为空 */
export interface PlanCriticalPath {
  criticalTaskIds: number[];
  criticalDependencyIds: number[];
  projectDuration: number;
  hasCycle: boolean;
}

/** 甘特图缩放粒度 */
export type PlanGanttZoom = 'day' | 'week' | 'month';

/** 甘特图显示配置（持久化在 plan.settings.gantt） */
export interface PlanGanttSettings {
  show: boolean;
  zoom: PlanGanttZoom;
  rowHeight: number;
  barColorBy: string;
  barColors: Record<string, string>;
  labelFields: string[];
  showDependencies: boolean;
  showTodayLine: boolean;
  showWeekend: boolean;
  showProgress: boolean;
  showMilestones: boolean;
  dateFormat: string;
  criticalPath: boolean;
  criticalColor: string;
}

/** 甘特条拖拽改期提交 */
export interface PlanGanttDateChangePayload {
  taskId: number;
  startDate: string;
  endDate: string;
  durationDays: number;
  scheduleMode: string;
  taskType: string;
}

/** 甘特图 PNG 导出选项 */
export interface PlanGanttExportOptions {
  scope: 'view' | 'full';
  scale: 1 | 2;
  title: string;
}

export interface PlanGanttExportResult {
  width: number;
  height: number;
  scale: number;
}

/** 工作日历配置（1=周一 ... 7=周日） */
export interface PlanCalendar {
  workdays: number[];
  /** 节假日日期（YYYY-MM-DD），即使落在工作日也跳过 */
  holidays: string[];
}

/** 排期告警（依赖写操作/自动排期返回） */
export interface PlanScheduleWarning {
  code: 'manual_dependency_conflict' | 'predecessor_missing_dates' | 'dependency_cycle' | string;
  message: string;
  taskId?: number;
  dependencyId?: number;
}

/** 列配置（计划级默认 + 用户级覆盖合并后） */
export interface PlanColumn {
  columnKey: string;
  label: string | null;
  visible: boolean;
  width: number;
  sortOrder: number;
  isCustom: boolean;
  config: Record<string, unknown>;
}

/** 项目成员（含多组归属，用于资源选择） */
export interface PlanMember {
  userId: number;
  username: string;
  displayName: string;
  projectRole: ProjectRole;
  groupIds: number[];
  groupNames: string[];
}

/** 计划聚合出参 */
export interface PlanAggregate {
  plan: Plan;
  tasks: PlanTask[];
  dependencies: PlanDependency[];
  columns: PlanColumn[];
  members: PlanMember[];
}

// ==================== 计划 Excel 导入 ====================

/** 导入模式：追加 / 覆盖 */
export type PlanImportMode = 'append' | 'overwrite';

/** 导入校验错误（行号对应 Excel 行号） */
export interface PlanImportErrorItem {
  row: number;
  field: string;
  message: string;
}

/** 预览中解析出的资源（已与项目成员匹配） */
export interface ParsedImportAssignee {
  userId: number;
  username: string;
  displayName: string;
  allocationPct: number;
}

/** 预览中解析出的交付物 */
export interface ParsedImportDeliverable {
  name: string;
}

/** 预览中解析出的前置依赖（wbsCode 为前置任务编号） */
export interface ParsedImportDependency {
  predecessorTempId: string;
  wbsCode: string;
  depType: 'FS' | 'SS' | 'FF' | 'SF';
  lagDays: number;
}

/** 预览中解析出的任务（tempId 用于还原层级，不落库） */
export interface ParsedImportTask {
  tempId: string;
  parentTempId: string | null;
  /** 原 Excel 行号（1 基，用于错误定位） */
  row: number;
  level: number;
  wbsCode: string;
  name: string;
  taskType: 'task' | 'summary' | 'milestone';
  typeExplicit: boolean;
  startDate: string | null;
  endDate: string | null;
  durationDays: number;
  progress: number;
  priority: string;
  notes: string | null;
  assignees: ParsedImportAssignee[];
  deliverables: ParsedImportDeliverable[];
  dependencies: ParsedImportDependency[];
}

/** 预览统计 */
export interface PlanImportPreviewSummary {
  total: number;
  valid: number;
  errors: number;
  maxDepth: number;
  rowsRead: number;
  blankRows: number;
}

/** 导入预览结果（previewToken 用于确认阶段提交） */
export interface PlanImportPreview {
  plan: {
    id: number;
    name: string;
    version: number;
    startDate: string | null;
    endDate: string | null;
  };
  summary: PlanImportPreviewSummary;
  errors: PlanImportErrorItem[];
  tasks: ParsedImportTask[];
  mode: PlanImportMode;
  diff: {
    existingTasks: number;
    willCreate: number;
    willDelete: number;
  };
  previewToken: string;
  expiresAt: string;
}

/** 确认导入成功结果 */
export interface PlanImportApplyResult {
  status: 'ok';
  version: number;
  mode: PlanImportMode;
  created: number;
  deleted: number;
  dependencies: number;
  assignees: number;
  deliverables: number;
  maxDepth: number;
}

// ==================== 计划版本 ====================

/** 版本摘要（列表/详情元数据，不含快照 JSON） */
export interface PlanVersionSummary {
  id: number;
  /** 快照版本号（计划内递增，区别于 Plan.version 并发锁版本） */
  versionNo: number;
  name: string;
  description: string | null;
  taskCount: number;
  /** 是否自动快照 */
  isAuto: boolean;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
  /** 恢复来源版本 ID（自动快照记录） */
  restoredFromVersionId: number | null;
}

/** 版本列表分页结果 */
export interface PlanVersionListResult {
  items: PlanVersionSummary[];
  total: number;
  page: number;
  pageSize: number;
}

/** 版本快照统计（详情接口，不返回全量 JSON） */
export interface PlanVersionStats {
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
  stats: PlanVersionStats;
}

/** 保存版本入参 */
export interface PlanVersionSaveInput {
  name: string;
  description?: string | null;
  baseVersion: number;
}

/** 恢复版本返回（恢复后的完整计划聚合，不含成员） */
export interface PlanVersionRestoreResult {
  /** 恢复后的并发锁版本 */
  version: number;
  /** 被恢复的快照版本号 */
  versionNo: number;
  restoredFromVersionId: number;
  /** 恢复前自动快照版本 */
  preRestoreVersionId: number;
  preRestoreVersionNo: number;
  taskCount: number;
  criticalPath: PlanCriticalPath;
  plan: Plan;
  tasks: PlanTask[];
  dependencies: PlanDependency[];
  columns: PlanColumn[];
}

// ==================== 计划分享 ====================

/** 分享展示范围（备注/资源/交付物/依赖） */
export interface PlanShareScope {
  showNotes: boolean;
  showAssignees: boolean;
  showDeliverables: boolean;
  showDependencies: boolean;
}

/** 分享状态：有效 / 过期 / 已停用 */
export type PlanShareStatus = 'valid' | 'expired' | 'disabled';

/** 分享管理列表项 */
export interface PlanShareSummary {
  id: number;
  name: string;
  token: string;
  /** 后端拼装的分享链接（前端展示时以 window.location.origin 重新拼接） */
  url?: string;
  status: PlanShareStatus;
  statusText: string;
  hasPassword: boolean;
  scope: PlanShareScope;
  maxViews: number | null;
  accessCount: number;
  expiresAt: string;
  createdAt: string;
  lastAccessedAt: string | null;
  createdBy: string | null;
}

/** 创建分享入参 */
export interface PlanShareCreateInput {
  name: string;
  /** 可选密码；留空表示无密码 */
  password?: string;
  /** 可选有效期（ISO 字符串）；不传默认 7 天 */
  expiresAt?: string;
  scope?: Partial<PlanShareScope>;
  /** 可选最大访问次数；null/不传表示不限 */
  maxViews?: number | null;
}

/** 更新分享入参 */
export interface PlanShareUpdateInput {
  name?: string;
  /** 不传表示不修改密码；null 表示清除密码 */
  password?: string | null;
  expiresAt?: string;
  scope?: Partial<PlanShareScope>;
  maxViews?: number | null;
  enabled?: boolean;
}

/** 公开分享元信息 */
export interface PlanSharePublicMeta {
  projectName: string;
  planName: string;
  requiresPassword: boolean;
  expiresAt: string;
  status: 'valid';
}

/** 解锁结果（短期访问票据） */
export interface PlanShareUnlockResult {
  ticket: string;
  expiresAt: string;
  requiresPassword: boolean;
}

/** 公开数据中的脱敏资源分配 */
export interface PublicPlanAssignee {
  displayName: string;
  role: string | null;
}

/** 公开数据中的交付物 */
export interface PublicPlanDeliverable {
  id: number;
  name: string;
  description: string | null;
  sortOrder: number;
}

/** 公开数据中的脱敏任务（按分享 scope 裁剪字段） */
export interface PublicPlanTask {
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
  notes?: string | null;
  assignees?: PublicPlanAssignee[];
  deliverables?: PublicPlanDeliverable[];
}

/** 公开只读计划数据 */
export interface PublicPlanData {
  project: { name: string };
  plan: {
    name: string;
    description: string | null;
    startDate: string | null;
    endDate: string | null;
  };
  tasks: PublicPlanTask[];
  dependencies: PlanDependency[];
  columns: PlanColumn[];
  members: { displayName: string }[];
}

// ==================== 计划 AI 生成 / 质检 ====================

/** AI 结果来源：ai=模型生成，fallback=本地规则兜底 */
export type PlanAiMode = 'ai' | 'fallback';
export type PlanAiSeverity = 'high' | 'medium' | 'low';
export type PlanAiIssueType =
  | 'structure'
  | 'schedule'
  | 'dependency'
  | 'resource'
  | 'milestone'
  | 'deliverable';
export type PlanAiTaskType = 'task' | 'summary' | 'milestone';
export type PlanAiDepType = 'FS' | 'SS' | 'FF' | 'SF';

/** 生成/应用过程中的提示（不阻断） */
export interface PlanAiWarning {
  code: string;
  message: string;
  taskTempId?: string;
}

export interface PlanAiDeliverableDraft {
  name: string;
  description?: string;
}

export interface PlanAiDependencyDraft {
  predecessorTempId: string;
  depType: PlanAiDepType;
  lagDays: number;
}

/** AI 草稿任务（tempId 仅在草稿内唯一，应用时映射为真实 ID） */
export interface PlanAiDraftTask {
  tempId: string;
  parentTempId: string | null;
  level: number;
  name: string;
  taskType: PlanAiTaskType;
  startDate: string | null;
  endDate: string | null;
  durationDays: number;
  progress: number;
  priority: string;
  assigneeRoles: string[];
  assigneeNames: string[];
  deliverables: PlanAiDeliverableDraft[];
  dependencies: PlanAiDependencyDraft[];
  notes: string | null;
}

export interface PlanAiUsageSummary {
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** AI 生成计划草稿结果（不落库） */
export interface PlanAiGenerateResult {
  mode: PlanAiMode;
  message: string;
  planName: string;
  projectSummary: string;
  tasks: PlanAiDraftTask[];
  warnings: PlanAiWarning[];
  stats: {
    taskCount: number;
    maxDepth: number;
    taskTypes: Record<string, number>;
  };
  provider: string | null;
  model: string | null;
  usage: PlanAiUsageSummary | null;
  durationMs: number;
  runId: number | null;
  baseVersion: number | null;
  aiError: string | null;
}

/** 应用 AI 草稿入参（覆盖需 confirm=true） */
export interface PlanAiApplyInput {
  baseVersion: number;
  mode: 'append' | 'overwrite';
  confirm?: boolean;
  planName?: string;
  tasks: PlanAiDraftTask[];
}

/** 应用 AI 草稿结果 */
export interface PlanAiApplyResult {
  status: 'ok';
  version: number;
  mode: 'append' | 'overwrite';
  created: number;
  deleted: number;
  dependencies: number;
  assignees: number;
  deliverables: number;
  maxDepth: number;
  warnings: PlanAiWarning[];
  planName: string;
}

/** 质检问题项 */
export interface PlanAiIssue {
  severity: PlanAiSeverity;
  type: PlanAiIssueType;
  code: string;
  taskId: number | null;
  taskWbs: string | null;
  message: string;
  suggestion: string;
}

/** AI 计划质检结果（只读，不修改计划） */
export interface PlanAiReviewResult {
  mode: PlanAiMode;
  message: string;
  score: number;
  summary: string;
  issues: PlanAiIssue[];
  stats: {
    taskCount: number;
    issueCount: number;
    bySeverity: Record<PlanAiSeverity, number>;
    byType: Record<string, number>;
    truncatedTasks: boolean;
  };
  provider: string | null;
  model: string | null;
  usage: PlanAiUsageSummary | null;
  durationMs: number;
  runId: number | null;
  aiError: string | null;
}

/** AI 运行记录类型 */
export type PlanAiRunType = 'generate' | 'review';
export type PlanAiRunStatus = 'success' | 'failed';

/** AI 运行记录 token 用量（缺失时整体为 null） */
export interface PlanAiRunUsageSummary {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** AI 运行记录列表项（脱敏，不含提示词与完整输出） */
export interface PlanAiRunListItem {
  id: number;
  runType: PlanAiRunType;
  provider: string | null;
  model: string | null;
  status: string;
  durationMs: number | null;
  usage: PlanAiRunUsageSummary | null;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
  errorSummary: string | null;
}

/** AI 运行记录列表结果 */
export interface PlanAiRunListResult {
  items: PlanAiRunListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** AI 运行记录详情（统计与输出摘要） */
export interface PlanAiRunDetail extends PlanAiRunListItem {
  summary: {
    mode: string | null;
    planName: string | null;
    taskCount: number | null;
    maxDepth: number | null;
    taskTypes: Record<string, number> | null;
    warningCount: number;
    score: number | null;
    issueCount: number | null;
    bySeverity: Record<string, number> | null;
    byType: Record<string, number> | null;
    truncated: boolean | null;
    reviewSummary: string | null;
  };
}

/** AI 运行记录列表查询参数 */
export interface PlanAiRunQuery {
  page?: number;
  pageSize?: number;
  runType?: PlanAiRunType;
  status?: PlanAiRunStatus;
}
