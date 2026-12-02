/**
 * API 接口封装
 */
import axios from 'axios';
import request from './request';
import type {
  AuthUser,
  UserInfo,
  Project,
  WorkLog,
  LogStats,
  UserPrompt,
  SystemPrompt,
  Conversation,
  ChatMessage,
  Report,
  ProjectMember,
  Plan,
  PlanAggregate,
  PlanAssignee,
  PlanCalendar,
  PlanColumn,
  PlanDeliverable,
  PlanDependency,
  PlanLink,
  PlanScheduleWarning,
  PlanTask,
  PlanGanttSettings,
  PlanCriticalPath,
  PlanVersionSummary,
  PlanVersionListResult,
  PlanVersionDetail,
  PlanVersionSaveInput,
  PlanVersionRestoreResult,
  PlanImportMode,
  PlanImportPreview,
  PlanImportApplyResult,
  PlanShareSummary,
  PlanShareCreateInput,
  PlanShareUpdateInput,
  PlanSharePublicMeta,
  PlanShareUnlockResult,
  PublicPlanData,
  PlanAiGenerateResult,
  PlanAiApplyInput,
  PlanAiApplyResult,
  PlanAiReviewResult,
  PlanAiRunDetail,
  PlanAiRunListResult,
  PlanAiRunQuery,
} from '../types';

// 与 request.ts 一致：子路径部署时 API 必须带 vite base 前缀（如 /coalchemllm/log/）
const BASE = import.meta.env.BASE_URL;

// ==================== 认证 ====================
export const authApi = {
  register: (data: { username: string; email: string; password: string; displayName?: string }) =>
    request.post('/auth/register', data),
  login: (data: { username: string; password: string }) =>
    request.post<{ token: string; user: AuthUser }>('/auth/login', data),
  me: () => request.get<UserInfo>('/auth/me'),
  changePassword: (data: { oldPassword: string; newPassword: string }) =>
    request.put('/auth/password', data),
  updateProfile: (data: { email: string }) => request.put('/auth/profile', data),
};

// ==================== 用户 ====================
export const userApi = {
  list: (keyword?: string) => request.get('/users', { params: { keyword } }),
  create: (data: {
    username: string;
    displayName: string;
    password: string;
    role?: string;
    email?: string;
    projectId?: number;
    projectRole?: string;
  }) => request.post('/users', data),
  updateRole: (id: number, role: string) => request.put(`/users/${id}/role`, { role }),
  available: (projectId: number, keyword?: string) =>
    request.get('/users/available', { params: { projectId, keyword } }),
};

// ==================== 项目 ====================
export const projectApi = {
  list: () => request.get<Project[]>('/projects'),
  create: (data: { name: string; description?: string; startDate?: string; endDate?: string }) =>
    request.post('/projects', data),
  update: (id: number, data: Partial<Project>) => request.put(`/projects/${id}`, data),
  addMember: (
    projectId: number,
    data: { userId: number; projectRole: string; groupId?: number; groupIds?: number[] }
  ) => request.post(`/projects/${projectId}/members`, data),
  updateMember: (
    projectId: number,
    memberUserId: number,
    data: { projectRole?: string; groupId?: number; groupIds?: number[] }
  ) => request.put(`/projects/${projectId}/members/${memberUserId}`, data),
  removeMember: (projectId: number, memberUserId: number) =>
    request.delete(`/projects/${projectId}/members/${memberUserId}`),
  createGroup: (projectId: number, data: { name: string; leaderId?: number }) =>
    request.post(`/projects/${projectId}/groups`, data),
  updateGroup: (projectId: number, groupId: number, data: { name: string; leaderId?: number | null }) =>
    request.put(`/projects/${projectId}/groups/${groupId}`, data),
  deleteGroup: (projectId: number, groupId: number) =>
    request.delete(`/projects/${projectId}/groups/${groupId}`),
};

// ==================== 项目计划 ====================
/** 更新计划入参（name/startDate/endDate 均可选，baseVersion 必填用于乐观锁） */
export interface UpdatePlanInput {
  name?: string;
  startDate?: string;
  endDate?: string;
  /** 工作日历（workdays 1~7，1=周一；holidays YYYY-MM-DD） */
  calendar?: Partial<PlanCalendar>;
  /** 计划设置（当前仅甘特图配置，服务端按传入字段合并） */
  settings?: { gantt?: Partial<PlanGanttSettings> };
  baseVersion: number;
}

/** 新增任务/子任务/插入任务入参 */
export interface PlanTaskCreateInput {
  name: string;
  parentId?: number | null;
  beforeTaskId?: number;
  afterTaskId?: number;
  taskType?: string;
  startDate?: string | null;
  endDate?: string | null;
  durationDays?: number;
  progress?: number;
  priority?: string;
  scheduleMode?: string;
  notes?: string | null;
  cellStyles?: Record<string, unknown>;
  customFields?: Record<string, unknown>;
  baseVersion: number;
}

/** 更新任务字段入参（只提交需要修改的字段） */
export interface PlanTaskUpdateInput {
  name?: string;
  taskType?: string;
  startDate?: string | null;
  endDate?: string | null;
  durationDays?: number;
  progress?: number;
  priority?: string;
  scheduleMode?: string;
  isCollapsed?: boolean;
  notes?: string | null;
  cellStyles?: Record<string, unknown>;
  customFields?: Record<string, unknown>;
  baseVersion: number;
}

/** 任务写操作统一返回（version + 受影响任务） */
export interface PlanTaskMutationData {
  version: number;
  task: PlanTask | null;
  affectedTasks: PlanTask[];
  deletedTaskIds?: number[];
  /** 日期/工期变更后的排期告警（手动任务依赖冲突等） */
  warnings?: PlanScheduleWarning[];
  /** 排期后计划的起止日期（仅日期/工期相关变更返回） */
  projectStartDate?: string | null;
  projectEndDate?: string | null;
}

/** 调整层级/顺序入参（parentId 必传，根级为 null） */
export interface PlanTaskMoveInput {
  parentId: number | null;
  beforeTaskId?: number;
  afterTaskId?: number;
  baseVersion: number;
}

/** 列配置保存入参 */
export interface PlanColumnsSaveInput {
  scope: 'plan' | 'user';
  columns: PlanColumn[];
  baseVersion: number;
}

/** 列配置保存返回 */
export interface PlanColumnsMutationData {
  version: number;
  columns: PlanColumn[];
}

/** 依赖新增入参 */
export interface PlanDependencyCreateInput {
  predecessorId: number;
  successorId: number;
  depType?: string;
  lagDays?: number;
  baseVersion: number;
}

/** 依赖修改入参（类型/延隔至少一项） */
export interface PlanDependencyUpdateInput {
  depType?: string;
  lagDays?: number;
  baseVersion: number;
}

/** 依赖写操作返回（version + 依赖 + 受影响任务 + 排期告警） */
export interface PlanDependencyMutationData {
  version: number;
  dependency: PlanDependency | null;
  affectedTasks: PlanTask[];
  warnings: PlanScheduleWarning[];
  projectStartDate: string | null;
  projectEndDate: string | null;
  deletedDependencyId?: number;
}

/** 任务子资源（分配/交付物/链接）写操作统一返回 */
export interface PlanAssigneeMutationData {
  version: number;
  assignee: PlanAssignee;
  affectedTasks: PlanTask[];
}

export interface PlanDeliverableMutationData {
  version: number;
  deliverable: PlanDeliverable;
  affectedTasks: PlanTask[];
}

export interface PlanLinkMutationData {
  version: number;
  link: PlanLink;
  affectedTasks: PlanTask[];
}

/** 新增任务资源分配入参 */
export interface PlanAssigneeCreateInput {
  userId: number;
  allocationPct?: number;
  plannedHours?: number | null;
  role?: string | null;
  baseVersion: number;
}

/** 修改任务资源分配入参 */
export interface PlanAssigneeUpdateInput {
  allocationPct?: number;
  plannedHours?: number | null;
  role?: string | null;
  baseVersion: number;
}

/** 新增交付物入参 */
export interface PlanDeliverableCreateInput {
  name: string;
  description?: string | null;
  sortOrder?: number;
  baseVersion: number;
}

/** 修改交付物入参 */
export interface PlanDeliverableUpdateInput {
  name?: string;
  description?: string | null;
  sortOrder?: number;
  baseVersion: number;
}

/** 新增任务链接入参 */
export interface PlanLinkCreateInput {
  title: string;
  url: string;
  linkType?: string;
  sortOrder?: number;
  baseVersion: number;
}

/** 修改任务链接入参 */
export interface PlanLinkUpdateInput {
  title?: string;
  url?: string;
  linkType?: string;
  sortOrder?: number;
  baseVersion: number;
}

/** 确认导入入参 */
export interface PlanImportApplyInput {
  /** 重新上传的原始 Excel（优先使用，不依赖预览缓存） */
  file?: File;
  /** 预览凭证，仅在无法重新上传文件时作为兜底 */
  previewToken?: string;
  mode: PlanImportMode;
  /** 覆盖导入必须为 true（二次确认） */
  confirm: boolean;
  baseVersion: number;
}

/** 解析 Content-Disposition 中的文件名（优先 RFC 5987 的 filename*） */
function parseContentDisposition(header?: string): string | null {
  if (!header) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8 && utf8[1]) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      return utf8[1];
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain && plain[1] ? plain[1] : null;
}

/**
 * 带鉴权下载二进制文件（导出/模板）
 * - 使用独立 axios 请求，避免全局响应拦截器把 Blob 当业务 JSON 处理；
 * - 文件名从 Content-Disposition 解析，失败时回退默认名；
 * - 后端返回 JSON 错误时提取 message 抛出。
 */
async function downloadPlanFile(path: string, fallbackName: string): Promise<string> {
  const token = localStorage.getItem('token');
  try {
    const res = await axios.get(`/api${path}`, {
      responseType: 'blob',
      timeout: 120000,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    const blob = res.data as Blob;
    if (blob.type && blob.type.includes('json')) {
      let message = '文件生成失败';
      try {
        message = JSON.parse(await blob.text())?.message || message;
      } catch {
        // 非标准 JSON 时使用默认提示
      }
      throw new Error(message);
    }
    const fileName =
      parseContentDisposition(res.headers['content-disposition'] as string | undefined) ||
      fallbackName;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return fileName;
  } catch (error: any) {
    const data = error?.response?.data;
    if (data instanceof Blob) {
      let message = '下载失败，请稍后重试';
      try {
        message = JSON.parse(await data.text())?.message || message;
      } catch {
        // 忽略非 JSON 错误体
      }
      throw new Error(message);
    }
    throw error instanceof Error ? error : new Error('下载失败，请稍后重试');
  }
}

export const planApi = {
  /** 计划聚合数据（计划、任务树、依赖、列配置、成员） */
  getPlan: (projectId: number) => request.get<PlanAggregate>(`/projects/${projectId}/plan`),
  /** 仅任务树（扁平先序，含 WBS 编号与深度） */
  getTasks: (projectId: number) =>
    request.get<PlanTask[]>(`/projects/${projectId}/plan/tasks`),
  /** 关键路径（CPM：依赖 + 工期 + 工作日历；hasCycle=true 时为空） */
  getCriticalPath: (projectId: number) =>
    request.get<PlanCriticalPath>(`/projects/${projectId}/plan/critical-path`),
  /** 更新计划名称与起止时间（冲突时后端返回 409） */
  updatePlan: (projectId: number, data: UpdatePlanInput) =>
    request.put<Plan>(`/projects/${projectId}/plan`, data),
  /** 新增任务/子任务/插入任务 */
  createTask: (projectId: number, data: PlanTaskCreateInput) =>
    request.post<PlanTaskMutationData>(`/projects/${projectId}/plan/tasks`, data),
  /** 更新任务字段 */
  updateTask: (projectId: number, taskId: number, data: PlanTaskUpdateInput) =>
    request.put<PlanTaskMutationData>(`/projects/${projectId}/plan/tasks/${taskId}`, data),
  /** 删除任务及子树（baseVersion 通过 body 传递） */
  deleteTask: (projectId: number, taskId: number, baseVersion: number) =>
    request.delete<PlanTaskMutationData>(`/projects/${projectId}/plan/tasks/${taskId}`, {
      data: { baseVersion },
    }),
  /** 调整任务层级与同级顺序 */
  moveTask: (projectId: number, taskId: number, data: PlanTaskMoveInput) =>
    request.patch<PlanTaskMutationData>(`/projects/${projectId}/plan/tasks/${taskId}/move`, data),
  /** 获取列配置（计划级默认 + 当前用户覆盖） */
  getColumns: (projectId: number) =>
    request.get<PlanColumnsMutationData>(`/projects/${projectId}/plan/columns`),
  /** 批量保存列配置 */
  saveColumns: (projectId: number, data: PlanColumnsSaveInput) =>
    request.put<PlanColumnsMutationData>(`/projects/${projectId}/plan/columns`, data),
  /** 获取计划全部依赖（含版本号） */
  getDependencies: (projectId: number) =>
    request.get<{ version: number; dependencies: PlanDependency[] }>(
      `/projects/${projectId}/plan/dependencies`
    ),
  /** 新增依赖（前置/后置任务、类型、延隔） */
  createDependency: (projectId: number, data: PlanDependencyCreateInput) =>
    request.post<PlanDependencyMutationData>(`/projects/${projectId}/plan/dependencies`, data),
  /** 修改依赖类型/延隔 */
  updateDependency: (projectId: number, dependencyId: number, data: PlanDependencyUpdateInput) =>
    request.put<PlanDependencyMutationData>(
      `/projects/${projectId}/plan/dependencies/${dependencyId}`,
      data
    ),
  /** 删除依赖（baseVersion 通过 body 传递） */
  deleteDependency: (projectId: number, dependencyId: number, baseVersion: number) =>
    request.delete<PlanDependencyMutationData>(
      `/projects/${projectId}/plan/dependencies/${dependencyId}`,
      { data: { baseVersion } }
    ),

  // ==================== 任务资源分配 ====================
  getAssignees: (projectId: number, taskId: number) =>
    request.get<{ version: number; assignees: PlanAssignee[] }>(
      `/projects/${projectId}/plan/tasks/${taskId}/assignees`
    ),
  createAssignee: (projectId: number, taskId: number, data: PlanAssigneeCreateInput) =>
    request.post<PlanAssigneeMutationData>(
      `/projects/${projectId}/plan/tasks/${taskId}/assignees`,
      data
    ),
  updateAssignee: (
    projectId: number,
    taskId: number,
    assigneeId: number,
    data: PlanAssigneeUpdateInput
  ) =>
    request.put<PlanAssigneeMutationData>(
      `/projects/${projectId}/plan/tasks/${taskId}/assignees/${assigneeId}`,
      data
    ),
  deleteAssignee: (projectId: number, taskId: number, assigneeId: number, baseVersion: number) =>
    request.delete<PlanAssigneeMutationData>(
      `/projects/${projectId}/plan/tasks/${taskId}/assignees/${assigneeId}`,
      { data: { baseVersion } }
    ),

  // ==================== 任务交付物 ====================
  getDeliverables: (projectId: number, taskId: number) =>
    request.get<{ version: number; deliverables: PlanDeliverable[] }>(
      `/projects/${projectId}/plan/tasks/${taskId}/deliverables`
    ),
  createDeliverable: (projectId: number, taskId: number, data: PlanDeliverableCreateInput) =>
    request.post<PlanDeliverableMutationData>(
      `/projects/${projectId}/plan/tasks/${taskId}/deliverables`,
      data
    ),
  updateDeliverable: (
    projectId: number,
    deliverableId: number,
    data: PlanDeliverableUpdateInput
  ) =>
    request.put<PlanDeliverableMutationData>(
      `/projects/${projectId}/plan/deliverables/${deliverableId}`,
      data
    ),
  deleteDeliverable: (projectId: number, deliverableId: number, baseVersion: number) =>
    request.delete<PlanDeliverableMutationData>(
      `/projects/${projectId}/plan/deliverables/${deliverableId}`,
      { data: { baseVersion } }
    ),

  // ==================== 任务链接 ====================
  getLinks: (projectId: number, taskId: number) =>
    request.get<{ version: number; links: PlanLink[] }>(
      `/projects/${projectId}/plan/tasks/${taskId}/links`
    ),
  createLink: (projectId: number, taskId: number, data: PlanLinkCreateInput) =>
    request.post<PlanLinkMutationData>(`/projects/${projectId}/plan/tasks/${taskId}/links`, data),
  updateLink: (projectId: number, linkId: number, data: PlanLinkUpdateInput) =>
    request.put<PlanLinkMutationData>(`/projects/${projectId}/plan/links/${linkId}`, data),
  deleteLink: (projectId: number, linkId: number, baseVersion: number) =>
    request.delete<PlanLinkMutationData>(`/projects/${projectId}/plan/links/${linkId}`, {
      data: { baseVersion },
    }),

  // ==================== 版本管理 ====================
  /** 版本列表（元数据分页，不含快照 JSON） */
  listVersions: (projectId: number, params: { page?: number; pageSize?: number } = {}) =>
    request.get<PlanVersionListResult>(`/projects/${projectId}/plan/versions`, { params }),
  /** 保存当前计划为新版本 */
  saveVersion: (projectId: number, data: PlanVersionSaveInput) =>
    request.post<PlanVersionSummary>(`/projects/${projectId}/plan/versions`, data),
  /** 版本详情（摘要 + 快照统计） */
  getVersion: (projectId: number, versionId: number) =>
    request.get<PlanVersionDetail>(`/projects/${projectId}/plan/versions/${versionId}`),
  /** 恢复到指定版本（恢复前自动保存当前快照） */
  restoreVersion: (projectId: number, versionId: number, baseVersion: number) =>
    request.post<PlanVersionRestoreResult>(
      `/projects/${projectId}/plan/versions/${versionId}/restore`,
      { baseVersion }
    ),
  /** 删除手动版本（自动版本不可删除） */
  deleteVersion: (projectId: number, versionId: number) =>
    request.delete<{ id: number }>(`/projects/${projectId}/plan/versions/${versionId}`),

  // ==================== Excel 导入 / 导出 ====================
  /** 导出项目计划为 Excel（带鉴权下载，返回实际文件名） */
  exportExcel: (projectId: number) =>
    downloadPlanFile(`/projects/${projectId}/plan/export.xlsx`, `项目计划_${projectId}.xlsx`),
  /** 下载导入模板 */
  downloadImportTemplate: (projectId: number) =>
    downloadPlanFile(`/projects/${projectId}/plan/import/template.xlsx`, '项目计划导入模板.xlsx'),
  /** 预览导入（multipart 上传，仅解析校验，不写库） */
  previewImport: (projectId: number, file: File, mode: PlanImportMode = 'append') => {
    const form = new FormData();
    form.append('file', file);
    form.append('mode', mode);
    return request.post<PlanImportPreview>(
      `/projects/${projectId}/plan/import/preview`,
      form
    );
  },
  /** 确认导入（追加 / 覆盖，覆盖需 confirm=true） */
  applyImport: (projectId: number, data: PlanImportApplyInput) => {
    const form = new FormData();
    if (data.file) form.append('file', data.file);
    if (data.previewToken) form.append('previewToken', data.previewToken);
    form.append('mode', data.mode);
    form.append('confirm', data.confirm ? 'true' : 'false');
    form.append('baseVersion', String(data.baseVersion));
    return request.post<PlanImportApplyResult>(
      `/projects/${projectId}/plan/import/apply`,
      form
    );
  },
};

// ==================== 计划分享（登录后管理） ====================
export const planShareApi = {
  /** 分享列表（仅总监/管理员、项目经理可调用） */
  list: (projectId: number) =>
    request.get<PlanShareSummary[]>(`/projects/${projectId}/plan/shares`),
  /** 创建分享（可选密码/有效期/展示范围/最大访问次数） */
  create: (projectId: number, data: PlanShareCreateInput) =>
    request.post<PlanShareSummary>(`/projects/${projectId}/plan/shares`, data),
  /** 修改分享（密码为 null 表示清除） */
  update: (projectId: number, shareId: number, data: PlanShareUpdateInput) =>
    request.put<PlanShareSummary>(`/projects/${projectId}/plan/shares/${shareId}`, data),
  /** 删除分享（软撤销，token 立即失效） */
  remove: (projectId: number, shareId: number) =>
    request.delete<null>(`/projects/${projectId}/plan/shares/${shareId}`),
};

// ==================== 计划 AI 生成 / 质检 ====================
export const planAiApi = {
  /** AI 生成计划草稿（只返回草稿，不落库；超时时间放宽到 3 分钟） */
  generate: (
    projectId: number,
    data: {
      description: string;
      startDate?: string | null;
      endDate?: string | null;
      targetDepth?: number;
      maxTasks?: number;
      baseVersion?: number;
      provider?: 'qwen' | 'deepseek';
      promptId?: number;
    }
  ) =>
    request.post<PlanAiGenerateResult>(`/projects/${projectId}/plan/ai/generate`, data, {
      timeout: 180000,
    }),
  /** 应用 AI 草稿（追加 / 覆盖，覆盖需 confirm=true） */
  apply: (projectId: number, data: PlanAiApplyInput) =>
    request.post<PlanAiApplyResult>(`/projects/${projectId}/plan/ai/apply`, data),
  /** AI 计划质检（只读；超时时间放宽到 3 分钟） */
  review: (projectId: number, data?: { provider?: 'qwen' | 'deepseek'; promptId?: number }) =>
    request.post<PlanAiReviewResult>(`/projects/${projectId}/plan/ai/review`, data || {}, {
      timeout: 180000,
    }),
  /** AI 运行记录列表（分页，可按类型 / 状态筛选） */
  listRuns: (projectId: number, params: PlanAiRunQuery = {}) =>
    request.get<PlanAiRunListResult>(`/projects/${projectId}/plan/ai/runs`, { params }),
  /** AI 运行记录详情（统计与输出摘要） */
  getRun: (projectId: number, runId: number) =>
    request.get<PlanAiRunDetail>(`/projects/${projectId}/plan/ai/runs/${runId}`),
};

/** 统一响应信封（公开分享接口未经过全局拦截器） */interface ApiEnvelope<T> {
  code: number;
  message: string;
  data?: T;
}

/**
 * 公开分享接口：独立 Axios 实例。
 * 不附加登录 token，也不触发全局 401 跳登录，供免登录只读页使用。
 */
const publicRequest = axios.create({
  baseURL: '/api',
  timeout: 30000,
});

export const publicPlanShareApi = {
  /** 公开元信息（项目名、计划名、是否需要密码） */
  getMeta: (token: string) =>
    publicRequest.get<ApiEnvelope<PlanSharePublicMeta>>(
      `/public/plan-shares/${encodeURIComponent(token)}`
    ),
  /** 密码解锁，返回短期票据 */
  unlock: (token: string, password: string) =>
    publicRequest.post<ApiEnvelope<PlanShareUnlockResult>>(
      `/public/plan-shares/${encodeURIComponent(token)}/unlock`,
      { password }
    ),
  /** 获取脱敏只读数据（票据放在 X-Share-Ticket 头） */
  getData: (token: string, ticket: string | null) =>
    publicRequest.get<ApiEnvelope<PublicPlanData>>(
      `/public/plan-shares/${encodeURIComponent(token)}/data`,
      ticket ? { headers: { 'X-Share-Ticket': ticket } } : undefined
    ),
};

// ==================== 日志 ====================
export interface LogQuery {
  projectId?: number;
  userId?: number;
  startDate?: string;
  endDate?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
  /** 日志来源筛选：v1 旧版填报 / v2 新版对话式 */
  source?: string;
}

export const logApi = {
  list: (params: LogQuery) =>
    request.get<{ list: WorkLog[]; total: number; page: number; pageSize: number }>('/logs', { params }),
  detail: (id: number) => request.get<WorkLog>(`/logs/${id}`),
  save: (data: {
    logDate: string;
    projectId?: number | null;
    content: string;
    optimizedContent?: string;
    aiProvider?: string;
    hours?: number;
    /** 涉及的小组标记（每组含投入工时，未填时后端按总工时均摊） */
    groups?: { groupId: number; hours?: number | null }[];
    /** 日志来源：v1 旧版填报 / v2 新版对话式（项目写入内容，project_id 允许为空） */
    source?: string;
    /** AI 质检得分（0~100，新版填报保存进日志表） */
    aiScore?: number;
  }) => request.post('/logs', data),
  remove: (id: number) => request.delete(`/logs/${id}`),
  exportLogs: (params: LogQuery) =>
    request.get('/logs/export', { params, responseType: 'blob' }),
  optimize: (data: { content: string; provider: string; promptId?: number }) =>
    request.post<{ optimizedContent: string; provider: string }>('/logs/optimize', data),
  /** 新版填报：对话式生成 + 质量检查 + 优化（多轮澄清） */
  assist: (data: {
    date: string;
    todos?: { content: string; status: string }[];
    draft?: string;
    history?: { role: 'user' | 'assistant'; content: string }[];
    provider?: string;
    /** "AI 优化提示词"下拉框选中的自定义提示词，未选时后端用系统默认质检提示词 */
    promptId?: number;
  }) => request.post<AssistResult>('/logs/assist', data),
  /** 新版填报：保存前二次质检（打分 + 修改建议，不改写日志） */
  review: (data: { date: string; content: string; provider?: string; promptId?: number }) =>
    request.post<{ score: number | null; summary: string; suggestions: string[] }>(
      '/logs/assist/review',
      data,
      { silent: true } as any // 错误由质检弹窗统一展示友好中文提示
    ),
  /** 质检后"返回修改"：按选中的质检建议由 AI 修订日志（其余内容保持原样） */
  applySuggestions: (data: {
    date: string;
    content: string;
    suggestions: string[];
    provider?: string;
    promptId?: number;
  }) => request.post<{ optimizedContent: string }>('/logs/apply-suggestions', data),
  /**
   * 新版填报：流式 AI 生成（SSE）
   * onThink 实时回调思考过程增量文本；onFinal 返回结构化检查结果；onError 返回错误信息
   */
  assistStream: async (
    data: {
      date: string;
      todos?: { content: string; status: string }[];
      history?: { role: 'user' | 'assistant'; content: string }[];
      provider?: string;
      /** "AI 优化提示词"下拉框选中的自定义提示词，未选时后端用系统默认质检提示词 */
      promptId?: number;
    },
    handlers: {
      onThink: (text: string) => void;
      onFinal: (data: AssistResult) => void;
      onError: (message: string) => void;
    }
  ) => {
    const token = localStorage.getItem('token');
    const res = await fetch(`${BASE}api/logs/assist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
    });
    if (!res.ok || !res.body) throw new Error(`请求失败(${res.status})`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() || '';
      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data:')) continue;
        try {
          const evt = JSON.parse(line.slice(5).trim());
          if (evt.type === 'think') handlers.onThink(evt.text || '');
          else if (evt.type === 'final') handlers.onFinal(evt.data);
          else if (evt.type === 'error') handlers.onError(evt.message || 'AI 调用失败');
        } catch {
          // 忽略不完整分片
        }
      }
    }
  },
  stats: (params?: { projectId?: number; startDate?: string; endDate?: string }) =>
    request.get<LogStats>('/logs/stats', { params }),
};

/** 新版填报 AI 质量检查结果 */
export interface AssistQuestion {
  field: string;
  question: string;
  options: string[];
}
export interface AssistResult {
  action: 'ask' | 'continue' | 'done';
  score?: number | null;
  summary?: string;
  questions: AssistQuestion[];
  result: {
    /** 识别出的项目名称（多项目为数组，已与项目管理数据核对） */
    projects?: string[];
    content: string;
    hours: number | null;
    groups: { name: string; hours: number | null }[];
  } | null;
}

// ==================== 今日待办（新填报流程） ====================
export interface TodoItem {
  id: number;
  content: string;
  status: 'pending' | 'done';
  sort_order: number;
}
export interface TodoDaySummary {
  todo_date: string;
  total: number;
  done: number;
}

export const todoApi = {
  list: (date: string) => request.get<TodoItem[]>('/todos', { params: { date } }),
  save: (data: { date: string; items: { content: string; status: string }[] }) =>
    request.put<TodoItem[]>('/todos', data),
  history: (days?: number) => request.get<TodoDaySummary[]>('/todos/history', { params: { days } }),
};

// ==================== 报告 ====================
export const reportApi = {
  generate: (data: {
    type: 'weekly' | 'monthly';
    scope: 'personal' | 'project' | 'group';
    targetUserId?: number;
    projectId?: number;
    /** 项目报告可指定小组，为该小组单独生成 */
    groupId?: number;
    date?: string;
    startDate?: string;
    endDate?: string;
    provider?: string;
    promptId?: number;
    /** 项目报告呈现方式：group=按小组分组（默认），flat=汇总平铺 */
    groupBy?: 'group' | 'flat';
  }) => request.post<Report>('/reports/generate', data, { timeout: 630000 }),
  list: (params: { type?: string; scope?: string; projectId?: number; page?: number; pageSize?: number }) =>
    request.get<{ list: Report[]; total: number }>('/reports', { params }),
  detail: (id: number) => request.get<Report>(`/reports/${id}`),
  update: (id: number, data: { content: string }) => request.put(`/reports/${id}`, data),
  remove: (id: number) => request.delete(`/reports/${id}`),
};

// ==================== 修改审批（日志/报告跨周修改） ====================
export interface EditApproval {
  id: number;
  user_id: number;
  user_name?: string;
  username?: string;
  target_type: 'log' | 'report';
  target_id: number;
  target_summary?: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'used';
  approve_note?: string;
  approver_id?: number;
  approved_at?: string;
  created_at: string;
}

export const approvalApi = {
  create: (data: { targetType: 'log' | 'report'; targetId: number; reason: string }) =>
    request.post('/approvals', data),
  mine: () => request.get<EditApproval[]>('/approvals/mine'),
  pending: () => request.get<EditApproval[]>('/approvals/pending'),
  handle: (id: number, data: { approved: boolean; note?: string }) =>
    request.put(`/approvals/${id}`, data),
};

// ==================== 用户反馈 ====================
export interface Feedback {
  id: number;
  user_id: number;
  user_name?: string;
  username?: string;
  content: string;
  contact?: string;
  status: 'pending' | 'processed';
  admin_reply?: string;
  created_at: string;
}

export const feedbackApi = {
  create: (data: { content: string; contact?: string }) => request.post('/feedback', data),
  mine: () => request.get<Feedback[]>('/feedback/mine'),
  adminList: (params?: { status?: string }) =>
    request.get<Feedback[]>('/admin/feedback', { params }),
  adminReply: (id: number, data: { adminReply?: string; status?: string }) =>
    request.put(`/admin/feedback/${id}`, data),
};

// ==================== 版本管理 ====================
export interface AppVersion {
  id: number;
  version: string;
  title: string;
  description: string;
  released_at: string;
}

export const versionApi = {
  list: () => request.get<AppVersion[]>('/versions'),
  adminList: () => request.get<AppVersion[]>('/admin/versions'),
  release: (data: { version: string; title: string; description: string }) =>
    request.post('/admin/versions', data),
  remove: (id: number) => request.delete(`/admin/versions/${id}`),
};

// ==================== 收件箱通知 ====================
export interface Notification {
  id: number;
  user_id: number;
  title: string;
  content: string;
  type: string;
  link?: string;
  is_read: boolean;
  created_at: string;
}

export const notificationApi = {
  list: (params: { page?: number; pageSize?: number }) =>
    request.get<{ list: Notification[]; total: number }>('/notifications', { params }),
  unreadCount: () => request.get<{ count: number }>('/notifications/unread-count'),
  markRead: (id: number) => request.put(`/notifications/${id}/read`),
  markAllRead: () => request.put('/notifications/read-all'),
};

// ==================== 提示词 ====================
export const promptApi = {
  list: (type?: string) =>
    request.get<{ prompts: UserPrompt[]; systemPrompts: SystemPrompt[]; hasCustomDefault: boolean }>(
      '/prompts',
      { params: { type } }
    ),
  create: (data: { type: string; name: string; content: string; isDefault?: boolean }) =>
    request.post('/prompts', data),
  update: (id: number, data: { name?: string; content?: string; isDefault?: boolean }) =>
    request.put(`/prompts/${id}`, data),
  remove: (id: number) => request.delete(`/prompts/${id}`),
  /** 更新系统默认提示词（仅系统管理员） */
  updateSystemPrompt: (id: number, data: { name?: string; content: string }) =>
    request.put<SystemPrompt>(`/system-prompts/${id}`, data),
};

// ==================== AI 对话 ====================
export const chatApi = {
  providers: () =>
    request.get<{
      providers: string[];
      qwenConfigured: boolean;
      deepseekConfigured: boolean;
      keySource: { qwen: string; deepseek: string };
    }>('/chat/providers'),
  conversations: () => request.get<Conversation[]>('/chat/conversations'),
  createConversation: (data?: { title?: string; provider?: string }) =>
    request.post<Conversation>('/chat/conversations', data || {}),
  deleteConversation: (id: number) => request.delete(`/chat/conversations/${id}`),
  messages: (id: number) => request.get<ChatMessage[]>(`/chat/conversations/${id}/messages`),
  send: (id: number, data: { content: string; provider?: string; promptId?: number }) =>
    request.post(`/chat/conversations/${id}/messages`, data),
  /**
   * 发送消息（SSE 流式）：实时回调思考过程与正文增量
   * onThink/onContent 为增量文本；onDone 返回保存后的完整消息；onError 返回错误信息
   */
  sendStream: async (
    id: number,
    data: { content: string; provider?: string; promptId?: number },
    handlers: {
      onThink: (text: string) => void;
      onContent: (text: string) => void;
      onDone: (msg: ChatMessage) => void;
      onError: (message: string) => void;
    }
  ) => {
    const token = localStorage.getItem('token');
    const res = await fetch(`${BASE}api/chat/conversations/${id}/messages/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
    });
    if (!res.ok || !res.body) throw new Error(`请求失败(${res.status})`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() || '';
      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data:')) continue;
        try {
          const evt = JSON.parse(line.slice(5).trim());
          if (evt.type === 'think') handlers.onThink(evt.text || '');
          else if (evt.type === 'content') handlers.onContent(evt.text || '');
          else if (evt.type === 'done') handlers.onDone(evt.data);
          else if (evt.type === 'error') handlers.onError(evt.message || 'AI 调用失败');
        } catch {
          // 忽略不完整分片
        }
      }
    }
  },
};

// ==================== 系统配置（管理员） ====================
export interface AdminConfig {
  // AI Key（脱敏值 + 是否已设置）
  qwen_api_key: string;
  qwen_api_key__set: boolean;
  qwen_base_url: string;
  qwen_model: string;
  deepseek_api_key: string;
  deepseek_api_key__set: boolean;
  deepseek_base_url: string;
  deepseek_model: string;
  // 按角色的菜单可见性（JSON 字符串）
  role_menus?: string;
  [key: string]: string | boolean | undefined;
}

export const adminConfigApi = {
  get: () => request.get<AdminConfig>('/admin/config'),
  update: (data: Record<string, string | boolean>) => request.put('/admin/config', data),
};

// ==================== 用户 AI 配置 ====================
export interface MyAiConfig {
  qwenApiKey: string;
  qwenKeySet: boolean;
  deepseekApiKey: string;
  deepseekKeySet: boolean;
  preferredProvider: string;
  effectiveSource: { qwen: string; deepseek: string };
  effective: {
    qwen: { baseUrl: string; model: string };
    deepseek: { baseUrl: string; model: string };
  };
}

export const aiConfigApi = {
  get: () => request.get<MyAiConfig>('/ai-config'),
  update: (data: { qwenApiKey?: string; deepseekApiKey?: string; preferredProvider?: string }) =>
    request.put('/ai-config', data),
};

// ==================== AI 用量统计（仅项目总监/管理员） ====================
export interface AiUsageTotals {
  calls: number;
  successCalls: number;
  successRate: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  avgDurationMs: number;
}

export interface AiUsageOverview {
  days: number;
  totals: AiUsageTotals;
  daily: { day: string; calls: number; totalTokens: number; avgDurationMs: number }[];
  byFeature: { feature: string; calls: number; totalTokens: number; avgDurationMs: number }[];
  byUser: { username: string; displayName: string; calls: number; totalTokens: number; avgDurationMs: number }[];
}

/** 当前登录用户自己的 AI 用量 */
export interface AiUsagePersonal {
  days: number;
  totals: AiUsageTotals;
}

export const aiUsageApi = {
  /** 全局用量（仅项目总监/管理员） */
  overview: (days: number) => request.get<AiUsageOverview>('/ai-usage/overview', { params: { days } }),
  /** 个人用量（所有登录用户） */
  my: (days = 30) => request.get<AiUsagePersonal>('/ai-usage/my', { params: { days } }),
};

// ==================== 菜单可见性 ====================
export interface MenuVisibility {
  logsWrite: boolean;
  /** 填写日志·新版（对话式填报） */
  logsWriteV2?: boolean;
  logs: boolean;
  logsAll: boolean;
  /** 我的日志·新版（对话式填报产生的日志列表） */
  logsMyV2?: boolean;
  /** 历史待办 */
  todoHistory?: boolean;
  projects: boolean;
  /** 项目计划 */
  plans?: boolean;
  reports: boolean;
  chat: boolean;
  prompts: boolean;
  users: boolean;
  aiSettings: boolean;
  /** 以下菜单支持按角色配置可见性（默认可见） */
  dashboard?: boolean;
  inbox?: boolean;
  approvals?: boolean;
  feedback?: boolean;
  aiUsage?: boolean;
}

/** 角色菜单可见性配置：角色 → 菜单开关 */
export type RoleMenuConfig = Record<string, Record<string, boolean>>;

export const configApi = {
  menus: () => request.get<{ menus: MenuVisibility }>('/config/menus'),
};

export type { ProjectMember };
