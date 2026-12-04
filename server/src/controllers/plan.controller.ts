/**
 * 项目计划控制器（阶段 1：只读聚合 + 基础信息更新）
 *
 * 权限：
 * - 查看计划/任务：项目可见（canAccessProject）
 * - 更新计划：计划编辑（canEditProjectPlan，含总监/管理员、项目经理、小组长）
 */
import { Request, Response } from 'express';
import { success, fail } from '../utils/response';
import { canAccessProject, canEditProjectPlan, canRestorePlanVersion } from '../services/permission.service';
import {
  createPlanDependency as createPlanDependencyService,
  createPlanTask as createPlanTaskService,
  createPlanTaskAssignee as createPlanTaskAssigneeService,
  createPlanTaskDeliverable as createPlanTaskDeliverableService,
  createPlanTaskLink as createPlanTaskLinkService,
  deletePlanDependency as deletePlanDependencyService,
  deletePlanTask as deletePlanTaskService,
  deletePlanTaskAssignee as deletePlanTaskAssigneeService,
  deletePlanTaskDeliverable as deletePlanTaskDeliverableService,
  deletePlanTaskLink as deletePlanTaskLinkService,
  getPlanAggregate,
  getPlanColumns as getPlanColumnsService,
  getPlanCriticalPath as getPlanCriticalPathService,
  getPlanDependencies as getPlanDependenciesService,
  getPlanTaskAssignees as getPlanTaskAssigneesService,
  getPlanTaskDeliverables as getPlanTaskDeliverablesService,
  getPlanTaskLinks as getPlanTaskLinksService,
  getPlanTasks as getPlanTasksService,
  movePlanTask as movePlanTaskService,
  savePlanColumns as savePlanColumnsService,
  updatePlan as updatePlanService,
  updatePlanDependency as updatePlanDependencyService,
  updatePlanTask as updatePlanTaskService,
  updatePlanTaskAssignee as updatePlanTaskAssigneeService,
  updatePlanTaskDeliverable as updatePlanTaskDeliverableService,
  updatePlanTaskLink as updatePlanTaskLinkService,
  PlanDependencyMutationResult,
  PlanTaskChildMutationResult,
  PlanTaskMutationResult,
} from '../services/plan.service';
import {
  deletePlanVersion as deletePlanVersionService,
  getPlanVersionDetail as getPlanVersionDetailService,
  listPlanVersions as listPlanVersionsService,
  maybeCreateAutoSnapshot,
  restorePlanVersion as restorePlanVersionService,
  savePlanVersion as savePlanVersionService,
} from '../services/planVersion.service';
import { buildPlanTemplateBuffer, buildProjectPlanExport } from '../services/planExcel.service';
import {
  PlanImportError,
  applyPlanImport as applyPlanImportService,
  previewPlanImport as previewPlanImportService,
} from '../services/planImport.service';
import {
  CreatePlanAssigneeInput,
  CreatePlanDeliverableInput,
  CreatePlanDependencyInput,
  CreatePlanTaskInput,
  CreatePlanTaskLinkInput,
  MovePlanTaskInput,
  PlanCalendarInput,
  PlanColumnInput,
  PlanDependencyType,
  PlanLinkType,
  UpdatePlanAssigneeInput,
  UpdatePlanDeliverableInput,
  UpdatePlanDependencyInput,
  UpdatePlanTaskInput,
  UpdatePlanTaskLinkInput,
} from '../types';

/** 解析并校验路径中的项目 ID */
function parseProjectId(req: Request): number | null {
  const projectId = parseInt(req.params.projectId, 10);
  return Number.isInteger(projectId) && projectId > 0 ? projectId : null;
}

/**
 * 计划内容写操作成功后按策略生成自动快照。
 * 自动快照失败不影响主操作（service 内部已捕获异常）。
 */
async function triggerAutoSnapshot(res: Response): Promise<void> {
  const req = res.req;
  const projectId = Number(req?.params?.projectId);
  const userId = req?.authUser?.id;
  if (!Number.isInteger(projectId) || projectId <= 0 || !userId) return;
  await maybeCreateAutoSnapshot(projectId, userId);
}

/** 校验 YYYY-MM-DD 日期字符串 */
function isValidDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00`);
  return !Number.isNaN(time);
}

/**
 * 获取计划聚合数据（计划、任务树、依赖、资源、交付物、链接、列配置、成员）
 * GET /api/projects/:projectId/plan
 */
export async function getPlan(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划', 403));
    return;
  }
  const data = await getPlanAggregate(projectId, userId);
  if (!data) {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  res.json(success(data));
}

/**
 * 仅获取任务树（扁平先序，含 WBS 编号与资源/交付物/链接）
 * GET /api/projects/:projectId/plan/tasks
 */
export async function getPlanTasks(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划', 403));
    return;
  }
  const tasks = await getPlanTasksService(projectId, userId);
  if (!tasks) {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  res.json(success(tasks));
}

/**
 * 更新计划名称与开始/结束时间（baseVersion 乐观锁，冲突返回 409 与最新版本号）
 * PUT /api/projects/:projectId/plan
 */
export async function updatePlan(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = Number(body.baseVersion);
  if (!Number.isInteger(baseVersion) || baseVersion < 1) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
    res.status(400).json(fail('计划名称不能为空'));
    return;
  }
  if (body.startDate !== undefined && !isValidDate(body.startDate)) {
    res.status(400).json(fail('开始日期格式应为 YYYY-MM-DD'));
    return;
  }
  if (body.endDate !== undefined && !isValidDate(body.endDate)) {
    res.status(400).json(fail('结束日期格式应为 YYYY-MM-DD'));
    return;
  }
  if (body.calendar !== undefined) {
    const calendarError = validateCalendar(body.calendar);
    if (calendarError) {
      res.status(400).json(fail(calendarError));
      return;
    }
  }
  if (body.settings !== undefined && !isPlainObject(body.settings)) {
    res.status(400).json(fail('settings 必须为对象'));
    return;
  }
  if (body.settings?.gantt !== undefined) {
    const ganttError = validateGanttSettings(body.settings.gantt);
    if (ganttError) {
      res.status(400).json(fail(ganttError));
      return;
    }
  }

  let calendar: PlanCalendarInput | undefined;
  if (body.calendar !== undefined) {
    calendar = {};
    if (body.calendar.workdays !== undefined) calendar.workdays = body.calendar.workdays;
    if (body.calendar.holidays !== undefined) calendar.holidays = body.calendar.holidays;
  }
  const settings =
    body.settings?.gantt === undefined ? undefined : { gantt: body.settings.gantt };

  const result = await updatePlanService(projectId, userId, {
    name: body.name !== undefined ? body.name.trim() : undefined,
    startDate: body.startDate,
    endDate: body.endDate,
    calendar,
    settings,
    baseVersion,
  });

  if (result.status === 'not_found') {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  if (result.status === 'conflict') {
    res.status(409).json({
      ...fail('计划已被他人更新，请刷新后重试', 409),
      data: { version: result.version },
    });
    return;
  }
  res.json(
    success(
      {
        ...result.plan,
        rescheduled: result.rescheduled,
        affectedTasks: result.affectedTasks,
        warnings: result.warnings,
        projectStartDate: result.projectStartDate,
        projectEndDate: result.projectEndDate,
      },
      '计划更新成功'
    )
  );
}

// ==================== 阶段 2：任务编辑 / 层级调整 / 列配置 ====================

const TASK_TYPES = ['task', 'summary', 'milestone'];
const TASK_PRIORITIES = ['highest', 'high', 'normal', 'low', 'lowest', 'none'];
const SCHEDULE_MODES = ['auto', 'manual'];

/** 解析并校验路径中的任务 ID */
function parseTaskId(req: Request): number | null {
  const taskId = parseInt(req.params.taskId, 10);
  return Number.isInteger(taskId) && taskId > 0 ? taskId : null;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDateOrNull(value: unknown): boolean {
  return value === null || isValidDate(value);
}

/** 工作日历校验：workdays 为 1~7 的整数（1=周一），holidays 为 YYYY-MM-DD */
function validateCalendar(value: unknown): string | null {
  if (!isPlainObject(value)) return 'calendar 必须为对象';
  if (value.workdays !== undefined) {
    if (!Array.isArray(value.workdays) || value.workdays.length === 0) {
      return 'calendar.workdays 必须为非空数组';
    }
    for (const day of value.workdays) {
      if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 7) {
        return 'calendar.workdays 取值应为 1~7 的整数（1=周一）';
      }
    }
  }
  if (value.holidays !== undefined) {
    if (!Array.isArray(value.holidays)) return 'calendar.holidays 必须为数组';
    for (const holiday of value.holidays) {
      if (typeof holiday !== 'string' || !isValidDate(holiday)) {
        return 'calendar.holidays 日期格式应为 YYYY-MM-DD';
      }
    }
  }
  return null;
}

const GANTT_ZOOMS = ['day', 'week', 'month'];
const GANTT_BAR_COLOR_BYS = ['taskType', 'priority', 'progress', 'assignee'];
const GANTT_LABEL_FIELDS = [
  'name',
  'progress',
  'assignees',
  'startDate',
  'endDate',
  'duration',
  'priority',
];
const GANTT_BOOLEAN_FIELDS = [
  'show',
  'showDependencies',
  'showTodayLine',
  'showWeekend',
  'showProgress',
  'showMilestones',
  'criticalPath',
];
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** 单元格样式：字段白名单 / 字号范围 / 单任务体积上限（方案 3.4） */
const CELL_STYLE_MAX_BYTES = 64 * 1024;
const CELL_STYLE_FIELDS = new Set([
  'fontFamily',
  'fontSize',
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'background',
  'align',
  'wrap',
]);
const CELL_STYLE_BOOLEAN_FIELDS = ['bold', 'italic', 'underline', 'strike', 'wrap'];
const CELL_STYLE_ALIGNS = ['left', 'center', 'right'];
const CELL_STYLE_MIN_FONT_SIZE = 8;
const CELL_STYLE_MAX_FONT_SIZE = 48;

/** cellStyles 校验：键为 columnKey（含 __row__），值仅允许白名单字段 */
function validateCellStyles(value: unknown): string | null {
  if (!isPlainObject(value)) return 'cellStyles 必须为对象';
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > CELL_STYLE_MAX_BYTES) {
    return 'cellStyles 超出单任务 64KB 限制';
  }
  for (const key of Object.keys(value)) {
    if (!/^\w{1,64}$/.test(key)) {
      return `cellStyles 键名非法：${key}（应为列标识，1~64 个字符）`;
    }
    const style = value[key];
    if (!isPlainObject(style)) return `cellStyles.${key} 必须为对象`;
    for (const [field, fieldValue] of Object.entries(style)) {
      if (!CELL_STYLE_FIELDS.has(field)) {
        return `cellStyles.${key}.${field} 不是支持的样式字段`;
      }
      const prefix = `cellStyles.${key}.${field}`;
      if (CELL_STYLE_BOOLEAN_FIELDS.includes(field)) {
        if (typeof fieldValue !== 'boolean') return `${prefix} 必须为布尔值`;
        continue;
      }
      switch (field) {
        case 'fontFamily':
          if (
            typeof fieldValue !== 'string' ||
            !fieldValue.trim() ||
            fieldValue.length > 64
          ) {
            return `${prefix} 必须为 1~64 个字符的字符串`;
          }
          break;
        case 'fontSize':
          if (
            typeof fieldValue !== 'number' ||
            !Number.isFinite(fieldValue) ||
            fieldValue < CELL_STYLE_MIN_FONT_SIZE ||
            fieldValue > CELL_STYLE_MAX_FONT_SIZE
          ) {
            return `${prefix} 必须为 8~48 的数值`;
          }
          break;
        case 'color':
        case 'background':
          if (typeof fieldValue !== 'string' || !HEX_COLOR_RE.test(fieldValue)) {
            return `${prefix} 必须为 #RRGGBB 或 #RGB 颜色值`;
          }
          break;
        case 'align':
          if (typeof fieldValue !== 'string' || !CELL_STYLE_ALIGNS.includes(fieldValue)) {
            return `${prefix} 必须为 left/center/right`;
          }
          break;
        default:
          break;
      }
    }
  }
  return null;
}

/** 甘特图配置校验（仅校验传入字段，未传字段保持原值） */
function validateGanttSettings(value: unknown): string | null {
  if (!isPlainObject(value)) return 'settings.gantt 必须为对象';

  for (const field of GANTT_BOOLEAN_FIELDS) {
    if (value[field] !== undefined && typeof value[field] !== 'boolean') {
      return `settings.gantt.${field} 必须为布尔值`;
    }
  }
  if (value.zoom !== undefined && !GANTT_ZOOMS.includes(value.zoom)) {
    return 'settings.gantt.zoom 必须为 day/week/month';
  }
  if (value.rowHeight !== undefined) {
    if (!Number.isInteger(value.rowHeight) || value.rowHeight < 16 || value.rowHeight > 120) {
      return 'settings.gantt.rowHeight 必须为 16~120 的整数';
    }
  }
  if (value.barColorBy !== undefined && !GANTT_BAR_COLOR_BYS.includes(value.barColorBy)) {
    return 'settings.gantt.barColorBy 必须为 taskType/priority/progress/assignee';
  }
  if (value.barColors !== undefined) {
    if (!isPlainObject(value.barColors)) return 'settings.gantt.barColors 必须为对象';
    const keys = Object.keys(value.barColors);
    if (keys.length > 20) return 'settings.gantt.barColors 最多 20 项';
    for (const key of keys) {
      if (!key || key.length > 30) return 'settings.gantt.barColors 键名长度应为 1~30';
      if (typeof value.barColors[key] !== 'string' || !HEX_COLOR_RE.test(value.barColors[key])) {
        return `settings.gantt.barColors.${key} 必须为 #RRGGBB 或 #RGB 颜色值`;
      }
    }
  }
  if (value.labelFields !== undefined) {
    if (!Array.isArray(value.labelFields)) return 'settings.gantt.labelFields 必须为数组';
    if (value.labelFields.length > 10) return 'settings.gantt.labelFields 最多 10 项';
    const seen = new Set<string>();
    for (const field of value.labelFields) {
      if (typeof field !== 'string' || !GANTT_LABEL_FIELDS.includes(field)) {
        return 'settings.gantt.labelFields 取值非法（name/progress/assignees/startDate/endDate/duration/priority）';
      }
      if (seen.has(field)) return `settings.gantt.labelFields 重复：${field}`;
      seen.add(field);
    }
  }
  if (value.criticalColor !== undefined) {
    if (typeof value.criticalColor !== 'string' || !HEX_COLOR_RE.test(value.criticalColor)) {
      return 'settings.gantt.criticalColor 必须为 #RRGGBB 或 #RGB 颜色值';
    }
  }
  return null;
}

function parseBaseVersion(body: any): number | null {
  const value = Number(body?.baseVersion);
  return Number.isInteger(value) && value >= 1 ? value : null;
}

/** 校验任务字段（forCreate 时 name 必填） */
function validateTaskFields(body: any, forCreate: boolean): string | null {
  if (forCreate || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) return '任务名称不能为空';
    if (body.name.trim().length > 500) return '任务名称不能超过 500 个字符';
  }
  if (body.taskType !== undefined && !TASK_TYPES.includes(body.taskType)) {
    return '无效的任务类型（task/summary/milestone）';
  }
  if (body.priority !== undefined && !TASK_PRIORITIES.includes(body.priority)) {
    return '无效的优先级';
  }
  if (body.scheduleMode !== undefined && !SCHEDULE_MODES.includes(body.scheduleMode)) {
    return '无效的排期模式（auto/manual）';
  }
  if (body.startDate !== undefined && !isDateOrNull(body.startDate)) {
    return '开始日期格式应为 YYYY-MM-DD 或 null';
  }
  if (body.endDate !== undefined && !isDateOrNull(body.endDate)) {
    return '结束日期格式应为 YYYY-MM-DD 或 null';
  }
  if (
    body.durationDays !== undefined &&
    (typeof body.durationDays !== 'number' || !Number.isFinite(body.durationDays) || body.durationDays < 0)
  ) {
    return '工期必须为非负数';
  }
  if (
    body.progress !== undefined &&
    (!Number.isInteger(body.progress) || body.progress < 0 || body.progress > 100)
  ) {
    return '进度必须为 0~100 的整数';
  }
  if (body.notes !== undefined && body.notes !== null && typeof body.notes !== 'string') {
    return '备注必须为字符串或 null';
  }
  if (body.isCollapsed !== undefined && typeof body.isCollapsed !== 'boolean') {
    return 'isCollapsed 必须为布尔值';
  }
  if (body.cellStyles !== undefined) {
    const cellStyleError = validateCellStyles(body.cellStyles);
    if (cellStyleError) return cellStyleError;
  }
  if (body.customFields !== undefined && !isPlainObject(body.customFields)) {
    return 'customFields 必须为对象';
  }
  return null;
}

/** 校验可选任务 ID（null/undefined 放行） */
function validateOptionalTaskId(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  return isPositiveInt(value) ? null : `${field} 必须为正整数`;
}

async function sendTaskMutationResult(res: Response, result: PlanTaskMutationResult, message: string) {
  if (result.status === 'ok') {
    await triggerAutoSnapshot(res);
    res.json(
      success(
        {
          version: result.version,
          task: result.task,
          affectedTasks: result.affectedTasks,
          deletedTaskIds: result.deletedTaskIds,
          warnings: result.warnings,
          projectStartDate: result.projectStartDate,
          projectEndDate: result.projectEndDate,
        },
        message
      )
    );
    return;
  }
  if (result.status === 'conflict') {
    res.status(409).json({
      ...fail('计划已被他人更新，请刷新后重试', 409),
      data: { version: result.version },
    });
    return;
  }
  if (result.status === 'not_found') {
    res.status(404).json(fail(result.message));
    return;
  }
  res.status(400).json(fail(result.message));
}

/**
 * 新增任务 / 子任务 / 插入任务
 * POST /api/projects/:projectId/plan/tasks
 */
export async function createPlanTask(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  const fieldError = validateTaskFields(body, true);
  if (fieldError) {
    res.status(400).json(fail(fieldError));
    return;
  }
  const parentError = validateOptionalTaskId(body.parentId, 'parentId');
  if (parentError) {
    res.status(400).json(fail(parentError));
    return;
  }
  const beforeError = validateOptionalTaskId(body.beforeTaskId, 'beforeTaskId');
  if (beforeError) {
    res.status(400).json(fail(beforeError));
    return;
  }
  const afterError = validateOptionalTaskId(body.afterTaskId, 'afterTaskId');
  if (afterError) {
    res.status(400).json(fail(afterError));
    return;
  }
  if (body.beforeTaskId != null && body.afterTaskId != null) {
    res.status(400).json(fail('beforeTaskId 与 afterTaskId 不能同时指定'));
    return;
  }

  const input: CreatePlanTaskInput = {
    name: body.name.trim(),
    parentId: body.parentId === undefined ? undefined : body.parentId,
    beforeTaskId: body.beforeTaskId ?? undefined,
    afterTaskId: body.afterTaskId ?? undefined,
    taskType: body.taskType,
    startDate: body.startDate,
    endDate: body.endDate,
    durationDays: body.durationDays,
    progress: body.progress,
    priority: body.priority,
    scheduleMode: body.scheduleMode,
    notes: body.notes,
    cellStyles: body.cellStyles,
    customFields: body.customFields,
    baseVersion,
  };

  const result = await createPlanTaskService(projectId, userId, input);
  await sendTaskMutationResult(res, result, '任务创建成功');
}

/**
 * 更新任务字段 / 备注 / 里程碑 / 单元格样式 / 自定义字段
 * PUT /api/projects/:projectId/plan/tasks/:taskId
 */
export async function updatePlanTask(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  const taskId = parseTaskId(req);
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  const fieldError = validateTaskFields(body, false);
  if (fieldError) {
    res.status(400).json(fail(fieldError));
    return;
  }

  const input: UpdatePlanTaskInput = { baseVersion };
  if (body.name !== undefined) input.name = body.name.trim();
  if (body.taskType !== undefined) input.taskType = body.taskType;
  if (body.startDate !== undefined) input.startDate = body.startDate;
  if (body.endDate !== undefined) input.endDate = body.endDate;
  if (body.durationDays !== undefined) input.durationDays = body.durationDays;
  if (body.progress !== undefined) input.progress = body.progress;
  if (body.priority !== undefined) input.priority = body.priority;
  if (body.scheduleMode !== undefined) input.scheduleMode = body.scheduleMode;
  if (body.isCollapsed !== undefined) input.isCollapsed = body.isCollapsed;
  if (body.notes !== undefined) input.notes = body.notes;
  if (body.cellStyles !== undefined) input.cellStyles = body.cellStyles;
  if (body.customFields !== undefined) input.customFields = body.customFields;

  const result = await updatePlanTaskService(projectId, userId, taskId, input);
  await sendTaskMutationResult(res, result, '任务更新成功');
}

/**
 * 删除任务及其子树（baseVersion 支持 body 或 query）
 * DELETE /api/projects/:projectId/plan/tasks/:taskId
 */
export async function deletePlanTask(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  const taskId = parseTaskId(req);
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const baseVersion = parseBaseVersion(req.body || {}) ?? parseBaseVersion(req.query);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }

  const result = await deletePlanTaskService(projectId, userId, taskId, baseVersion);
  await sendTaskMutationResult(res, result, '任务删除成功');
}

/**
 * 调整任务层级与同级顺序
 * PATCH /api/projects/:projectId/plan/tasks/:taskId/move
 */
export async function movePlanTask(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  const taskId = parseTaskId(req);
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(body, 'parentId')) {
    res.status(400).json(fail('缺少 parentId（根级请传 null）'));
    return;
  }
  if (body.parentId !== null && !isPositiveInt(body.parentId)) {
    res.status(400).json(fail('parentId 必须为正整数或 null'));
    return;
  }
  const beforeError = validateOptionalTaskId(body.beforeTaskId, 'beforeTaskId');
  if (beforeError) {
    res.status(400).json(fail(beforeError));
    return;
  }
  const afterError = validateOptionalTaskId(body.afterTaskId, 'afterTaskId');
  if (afterError) {
    res.status(400).json(fail(afterError));
    return;
  }
  if (body.beforeTaskId != null && body.afterTaskId != null) {
    res.status(400).json(fail('beforeTaskId 与 afterTaskId 不能同时指定'));
    return;
  }

  const input: MovePlanTaskInput = {
    parentId: body.parentId,
    beforeTaskId: body.beforeTaskId ?? undefined,
    afterTaskId: body.afterTaskId ?? undefined,
    baseVersion,
  };

  const result = await movePlanTaskService(projectId, userId, taskId, input);
  await sendTaskMutationResult(res, result, '任务移动成功');
}

/**
 * 获取列配置（计划级默认 + 当前用户覆盖）
 * GET /api/projects/:projectId/plan/columns
 */
export async function getPlanColumns(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划', 403));
    return;
  }
  const data = await getPlanColumnsService(projectId, userId);
  if (!data) {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  res.json(success(data));
}

/**
 * 批量保存列配置（scope=plan 计划级默认 / scope=user 当前用户覆盖）
 * PUT /api/projects/:projectId/plan/columns
 */
export async function savePlanColumns(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  if (!Array.isArray(body.columns)) {
    res.status(400).json(fail('columns 必须为数组'));
    return;
  }
  if (body.columns.length > 200) {
    res.status(400).json(fail('列数量不能超过 200'));
    return;
  }
  const scope = body.scope === undefined ? 'plan' : body.scope;
  if (scope !== 'plan' && scope !== 'user') {
    res.status(400).json(fail('scope 必须为 plan 或 user'));
    return;
  }

  const seen = new Set<string>();
  const columns: PlanColumnInput[] = [];
  for (const raw of body.columns) {
    if (!isPlainObject(raw)) {
      res.status(400).json(fail('列配置必须为对象'));
      return;
    }
    if (typeof raw.columnKey !== 'string' || !raw.columnKey.trim()) {
      res.status(400).json(fail('columnKey 不能为空'));
      return;
    }
    const columnKey = raw.columnKey.trim();
    if (columnKey.length > 50) {
      res.status(400).json(fail(`columnKey 不能超过 50 个字符：${columnKey}`));
      return;
    }
    if (seen.has(columnKey)) {
      res.status(400).json(fail(`columnKey 重复：${columnKey}`));
      return;
    }
    seen.add(columnKey);
    if (raw.label !== undefined && raw.label !== null && typeof raw.label !== 'string') {
      res.status(400).json(fail('label 必须为字符串或 null'));
      return;
    }
    if (raw.visible !== undefined && typeof raw.visible !== 'boolean') {
      res.status(400).json(fail('visible 必须为布尔值'));
      return;
    }
    if (
      raw.width !== undefined &&
      (!Number.isInteger(raw.width) || raw.width < 40 || raw.width > 2000)
    ) {
      res.status(400).json(fail('width 必须为 40~2000 的整数'));
      return;
    }
    if (raw.sortOrder !== undefined && !Number.isInteger(raw.sortOrder)) {
      res.status(400).json(fail('sortOrder 必须为整数'));
      return;
    }
    if (raw.isCustom !== undefined && typeof raw.isCustom !== 'boolean') {
      res.status(400).json(fail('isCustom 必须为布尔值'));
      return;
    }
    if (raw.config !== undefined && !isPlainObject(raw.config)) {
      res.status(400).json(fail('config 必须为对象'));
      return;
    }
    columns.push({
      columnKey,
      label: raw.label ?? null,
      visible: raw.visible ?? true,
      width: raw.width ?? 120,
      sortOrder: raw.sortOrder ?? 0,
      isCustom: raw.isCustom ?? false,
      config: raw.config ?? {},
    });
  }

  const result = await savePlanColumnsService(projectId, userId, { columns, scope, baseVersion });
  if (result.status === 'not_found') {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  if (result.status === 'conflict') {
    res.status(409).json({
      ...fail('计划已被他人更新，请刷新后重试', 409),
      data: { version: result.version },
    });
    return;
  }
  await triggerAutoSnapshot(res);
  res.json(success({ version: result.version, columns: result.columns }, '列配置保存成功'));
}

// ==================== 阶段 3：依赖关系与自动排期 ====================

const DEPENDENCY_TYPES: PlanDependencyType[] = ['FS', 'SS', 'FF', 'SF'];

/** 解析并校验路径中的依赖 ID */
function parseDependencyId(req: Request): number | null {
  const dependencyId = parseInt(req.params.dependencyId, 10);
  return Number.isInteger(dependencyId) && dependencyId > 0 ? dependencyId : null;
}

/** 延隔校验：整数，可正可负（限制 -365~365） */
function validateLagDays(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return 'lagDays 必须为整数（可正可负）';
  }
  if (value < -365 || value > 365) {
    return 'lagDays 取值范围为 -365~365';
  }
  return null;
}

async function sendDependencyMutationResult(
  res: Response,
  result: PlanDependencyMutationResult,
  message: string
) {
  if (result.status === 'ok') {
    await triggerAutoSnapshot(res);
    res.json(
      success(
        {
          version: result.version,
          dependency: result.dependency,
          affectedTasks: result.affectedTasks,
          warnings: result.warnings,
          projectStartDate: result.projectStartDate,
          projectEndDate: result.projectEndDate,
          deletedDependencyId: result.deletedDependencyId,
        },
        message
      )
    );
    return;
  }
  if (result.status === 'conflict') {
    res.status(409).json({
      ...fail('计划已被他人更新，请刷新后重试', 409),
      data: { version: result.version },
    });
    return;
  }
  if (result.status === 'duplicate') {
    res.status(409).json(fail(result.message, 409));
    return;
  }
  if (result.status === 'cycle') {
    res.status(409).json({
      ...fail(result.message, 409),
      data: { cycle: result.cycle },
    });
    return;
  }
  if (result.status === 'not_found') {
    res.status(404).json(fail(result.message));
    return;
  }
  res.status(400).json(fail(result.message));
}

/**
 * 获取计划全部依赖（含版本号）
 * GET /api/projects/:projectId/plan/dependencies
 */
export async function getPlanDependencies(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划', 403));
    return;
  }
  const data = await getPlanDependenciesService(projectId, userId);
  if (!data) {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  res.json(success(data));
}

/**
 * 获取项目计划关键路径（CPM：依赖 + 工期 + 工作日历）
 * GET /api/projects/:projectId/plan/critical-path
 */
export async function getPlanCriticalPath(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划', 403));
    return;
  }
  const data = await getPlanCriticalPathService(projectId, userId);
  if (!data) {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  res.json(success(data));
}

/**
 * 新增依赖（前置/后置任务、类型、延隔）
 * POST /api/projects/:projectId/plan/dependencies
 */
export async function createPlanDependency(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  if (!isPositiveInt(body.predecessorId)) {
    res.status(400).json(fail('predecessorId 必须为正整数'));
    return;
  }
  if (!isPositiveInt(body.successorId)) {
    res.status(400).json(fail('successorId 必须为正整数'));
    return;
  }
  if (body.predecessorId === body.successorId) {
    res.status(400).json(fail('任务不能依赖自身'));
    return;
  }
  const depType = body.depType === undefined ? 'FS' : body.depType;
  if (!DEPENDENCY_TYPES.includes(depType)) {
    res.status(400).json(fail('depType 必须为 FS/SS/FF/SF'));
    return;
  }
  const lagError = validateLagDays(body.lagDays);
  if (lagError) {
    res.status(400).json(fail(lagError));
    return;
  }

  const input: CreatePlanDependencyInput = {
    predecessorId: body.predecessorId,
    successorId: body.successorId,
    depType,
    lagDays: body.lagDays ?? 0,
    baseVersion,
  };
  const result = await createPlanDependencyService(projectId, userId, input);
  await sendDependencyMutationResult(res, result, '依赖创建成功');
}

/**
 * 修改依赖类型/延隔
 * PUT /api/projects/:projectId/plan/dependencies/:dependencyId
 */
export async function updatePlanDependency(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  const dependencyId = parseDependencyId(req);
  if (dependencyId === null) {
    res.status(400).json(fail('无效的依赖ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  if (body.depType !== undefined && !DEPENDENCY_TYPES.includes(body.depType)) {
    res.status(400).json(fail('depType 必须为 FS/SS/FF/SF'));
    return;
  }
  const lagError = validateLagDays(body.lagDays);
  if (lagError) {
    res.status(400).json(fail(lagError));
    return;
  }
  if (body.depType === undefined && body.lagDays === undefined) {
    res.status(400).json(fail('至少提供 depType 或 lagDays 之一'));
    return;
  }

  const input: UpdatePlanDependencyInput = {
    depType: body.depType,
    lagDays: body.lagDays,
    baseVersion,
  };
  const result = await updatePlanDependencyService(projectId, userId, dependencyId, input);
  await sendDependencyMutationResult(res, result, '依赖更新成功');
}

/**
 * 删除依赖（baseVersion 支持 body 或 query）
 * DELETE /api/projects/:projectId/plan/dependencies/:dependencyId
 */
export async function deletePlanDependency(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  const dependencyId = parseDependencyId(req);
  if (dependencyId === null) {
    res.status(400).json(fail('无效的依赖ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const baseVersion = parseBaseVersion(req.body || {}) ?? parseBaseVersion(req.query);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }

  const result = await deletePlanDependencyService(projectId, userId, dependencyId, baseVersion);
  await sendDependencyMutationResult(res, result, '依赖删除成功');
}

// ==================== 阶段 4：资源分配 / 交付物 / 任务链接 ====================

const LINK_TYPES: PlanLinkType[] = ['hyperlink', 'attachment'];

/** 解析路径中的资源分配 ID */
function parseAssigneeId(req: Request): number | null {
  const id = parseInt(req.params.assigneeId, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** 解析路径中的交付物 ID */
function parseDeliverableId(req: Request): number | null {
  const id = parseInt(req.params.deliverableId, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** 解析路径中的链接 ID */
function parseLinkId(req: Request): number | null {
  const id = parseInt(req.params.linkId, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * URL 协议校验：仅允许 http/https，拒绝 javascript:、data:、file: 等。
 * 使用 WHATWG URL 解析，未带协议或解析失败均视为非法。
 */
function isHttpUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

/** 校验资源分配字段（forCreate 时 userId 必填；userId 不允许修改） */
function validateAssigneeFields(body: any, forCreate: boolean): string | null {
  if (forCreate) {
    if (!isPositiveInt(body.userId)) return 'userId 必须为正整数';
  } else if (body.userId !== undefined) {
    return '不支持修改 userId';
  }
  if (body.allocationPct !== undefined) {
    if (
      typeof body.allocationPct !== 'number' ||
      !Number.isFinite(body.allocationPct) ||
      body.allocationPct < 0 ||
      body.allocationPct > 100
    ) {
      return 'allocationPct 必须为 0~100 的数值';
    }
  }
  if (body.plannedHours !== undefined && body.plannedHours !== null) {
    if (
      typeof body.plannedHours !== 'number' ||
      !Number.isFinite(body.plannedHours) ||
      body.plannedHours < 0
    ) {
      return 'plannedHours 必须为非负数或 null';
    }
  }
  if (body.role !== undefined && body.role !== null) {
    if (typeof body.role !== 'string' || body.role.trim().length > 50) {
      return 'role 必须为不超过 50 个字符的字符串或 null';
    }
  }
  return null;
}

/** 校验交付物字段（forCreate 时 name 必填） */
function validateDeliverableFields(body: any, forCreate: boolean): string | null {
  if (forCreate || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) return '交付物名称不能为空';
    if (body.name.trim().length > 200) return '交付物名称不能超过 200 个字符';
  }
  if (body.description !== undefined && body.description !== null && typeof body.description !== 'string') {
    return 'description 必须为字符串或 null';
  }
  if (body.sortOrder !== undefined && !Number.isInteger(body.sortOrder)) {
    return 'sortOrder 必须为整数';
  }
  return null;
}

/** 校验链接字段（forCreate 时 title/url 必填；url 仅允许 http/https） */
function validateLinkFields(body: any, forCreate: boolean): string | null {
  if (forCreate || body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim()) return '链接标题不能为空';
    if (body.title.trim().length > 200) return '链接标题不能超过 200 个字符';
  }
  if (forCreate || body.url !== undefined) {
    if (!isHttpUrl(body.url)) return 'url 仅允许 http/https 协议';
  }
  if (body.linkType !== undefined && !LINK_TYPES.includes(body.linkType)) {
    return 'linkType 必须为 hyperlink 或 attachment';
  }
  if (body.sortOrder !== undefined && !Number.isInteger(body.sortOrder)) {
    return 'sortOrder 必须为整数';
  }
  return null;
}

/** 统一输出子资源写操作结果（成功：version + 实体 + affectedTasks） */
async function sendTaskChildMutationResult<T>(
  res: Response,
  result: PlanTaskChildMutationResult<T>,
  key: 'assignee' | 'deliverable' | 'link',
  message: string
) {
  if (result.status === 'ok') {
    await triggerAutoSnapshot(res);
    res.json(
      success(
        { version: result.version, [key]: result.entity, affectedTasks: result.affectedTasks },
        message
      )
    );
    return;
  }
  if (result.status === 'conflict') {
    res.status(409).json({
      ...fail('计划已被他人更新，请刷新后重试', 409),
      data: { version: result.version },
    });
    return;
  }
  if (result.status === 'duplicate') {
    res.status(409).json(fail(result.message, 409));
    return;
  }
  if (result.status === 'not_found') {
    res.status(404).json(fail(result.message));
    return;
  }
  res.status(400).json(fail(result.message));
}

/**
 * 查询任务资源分配
 * GET /api/projects/:projectId/plan/tasks/:taskId/assignees
 */
export async function getPlanTaskAssignees(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const taskId = parseTaskId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划', 403));
    return;
  }
  const result = await getPlanTaskAssigneesService(projectId, userId, taskId);
  if (result.status === 'not_found') {
    res.status(404).json(fail(result.message));
    return;
  }
  res.json(success({ version: result.version, assignees: result.items }));
}

/**
 * 新增任务资源分配（用户必须为项目成员；同一任务同一用户唯一）
 * POST /api/projects/:projectId/plan/tasks/:taskId/assignees
 */
export async function createPlanTaskAssignee(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const taskId = parseTaskId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  const fieldError = validateAssigneeFields(body, true);
  if (fieldError) {
    res.status(400).json(fail(fieldError));
    return;
  }

  const input: CreatePlanAssigneeInput = {
    userId: body.userId,
    allocationPct: body.allocationPct,
    plannedHours: body.plannedHours,
    role: body.role === undefined || body.role === null ? body.role : body.role.trim(),
    baseVersion,
  };
  const result = await createPlanTaskAssigneeService(projectId, userId, taskId, input);
  await sendTaskChildMutationResult(res, result, 'assignee', '资源分配成功');
}

/**
 * 修改任务资源分配
 * PUT /api/projects/:projectId/plan/tasks/:taskId/assignees/:assigneeId
 */
export async function updatePlanTaskAssignee(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const taskId = parseTaskId(req);
  const assigneeId = parseAssigneeId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (assigneeId === null) {
    res.status(400).json(fail('无效的资源分配ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  const fieldError = validateAssigneeFields(body, false);
  if (fieldError) {
    res.status(400).json(fail(fieldError));
    return;
  }
  if (
    body.allocationPct === undefined &&
    body.plannedHours === undefined &&
    body.role === undefined
  ) {
    res.status(400).json(fail('至少提供 allocationPct、plannedHours 或 role 之一'));
    return;
  }

  const input: UpdatePlanAssigneeInput = { baseVersion };
  if (body.allocationPct !== undefined) input.allocationPct = body.allocationPct;
  if (body.plannedHours !== undefined) input.plannedHours = body.plannedHours;
  if (body.role !== undefined) input.role = body.role === null ? null : body.role.trim();

  const result = await updatePlanTaskAssigneeService(
    projectId,
    userId,
    taskId,
    assigneeId,
    input
  );
  await sendTaskChildMutationResult(res, result, 'assignee', '资源分配更新成功');
}

/**
 * 删除任务资源分配（baseVersion 支持 body 或 query）
 * DELETE /api/projects/:projectId/plan/tasks/:taskId/assignees/:assigneeId
 */
export async function deletePlanTaskAssignee(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const taskId = parseTaskId(req);
  const assigneeId = parseAssigneeId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (assigneeId === null) {
    res.status(400).json(fail('无效的资源分配ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const baseVersion = parseBaseVersion(req.body || {}) ?? parseBaseVersion(req.query);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }

  const result = await deletePlanTaskAssigneeService(
    projectId,
    userId,
    taskId,
    assigneeId,
    baseVersion
  );
  await sendTaskChildMutationResult(res, result, 'assignee', '资源分配已移除');
}

/**
 * 查询任务交付物
 * GET /api/projects/:projectId/plan/tasks/:taskId/deliverables
 */
export async function getPlanTaskDeliverables(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const taskId = parseTaskId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划', 403));
    return;
  }
  const result = await getPlanTaskDeliverablesService(projectId, userId, taskId);
  if (result.status === 'not_found') {
    res.status(404).json(fail(result.message));
    return;
  }
  res.json(success({ version: result.version, deliverables: result.items }));
}

/**
 * 新增交付物（仅名称/说明/排序）
 * POST /api/projects/:projectId/plan/tasks/:taskId/deliverables
 */
export async function createPlanTaskDeliverable(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const taskId = parseTaskId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  const fieldError = validateDeliverableFields(body, true);
  if (fieldError) {
    res.status(400).json(fail(fieldError));
    return;
  }

  const input: CreatePlanDeliverableInput = {
    name: body.name.trim(),
    description: body.description,
    sortOrder: body.sortOrder,
    baseVersion,
  };
  const result = await createPlanTaskDeliverableService(projectId, userId, taskId, input);
  await sendTaskChildMutationResult(res, result, 'deliverable', '交付物创建成功');
}

/**
 * 修改交付物
 * PUT /api/projects/:projectId/plan/deliverables/:deliverableId
 */
export async function updatePlanTaskDeliverable(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const deliverableId = parseDeliverableId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (deliverableId === null) {
    res.status(400).json(fail('无效的交付物ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  const fieldError = validateDeliverableFields(body, false);
  if (fieldError) {
    res.status(400).json(fail(fieldError));
    return;
  }
  if (body.name === undefined && body.description === undefined && body.sortOrder === undefined) {
    res.status(400).json(fail('至少提供 name、description 或 sortOrder 之一'));
    return;
  }

  const input: UpdatePlanDeliverableInput = { baseVersion };
  if (body.name !== undefined) input.name = body.name.trim();
  if (body.description !== undefined) input.description = body.description;
  if (body.sortOrder !== undefined) input.sortOrder = body.sortOrder;

  const result = await updatePlanTaskDeliverableService(projectId, userId, deliverableId, input);
  await sendTaskChildMutationResult(res, result, 'deliverable', '交付物更新成功');
}

/**
 * 删除交付物（baseVersion 支持 body 或 query）
 * DELETE /api/projects/:projectId/plan/deliverables/:deliverableId
 */
export async function deletePlanTaskDeliverable(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const deliverableId = parseDeliverableId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (deliverableId === null) {
    res.status(400).json(fail('无效的交付物ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const baseVersion = parseBaseVersion(req.body || {}) ?? parseBaseVersion(req.query);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }

  const result = await deletePlanTaskDeliverableService(
    projectId,
    userId,
    deliverableId,
    baseVersion
  );
  await sendTaskChildMutationResult(res, result, 'deliverable', '交付物已删除');
}

/**
 * 查询任务链接
 * GET /api/projects/:projectId/plan/tasks/:taskId/links
 */
export async function getPlanTaskLinks(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const taskId = parseTaskId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划', 403));
    return;
  }
  const result = await getPlanTaskLinksService(projectId, userId, taskId);
  if (result.status === 'not_found') {
    res.status(404).json(fail(result.message));
    return;
  }
  res.json(success({ version: result.version, links: result.items }));
}

/**
 * 新增任务链接（url 仅允许 http/https）
 * POST /api/projects/:projectId/plan/tasks/:taskId/links
 */
export async function createPlanTaskLink(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const taskId = parseTaskId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (taskId === null) {
    res.status(400).json(fail('无效的任务ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  const fieldError = validateLinkFields(body, true);
  if (fieldError) {
    res.status(400).json(fail(fieldError));
    return;
  }

  const input: CreatePlanTaskLinkInput = {
    title: body.title.trim(),
    url: body.url.trim(),
    linkType: body.linkType,
    sortOrder: body.sortOrder,
    baseVersion,
  };
  const result = await createPlanTaskLinkService(projectId, userId, taskId, input);
  await sendTaskChildMutationResult(res, result, 'link', '链接创建成功');
}

/**
 * 修改任务链接（url 仅允许 http/https）
 * PUT /api/projects/:projectId/plan/links/:linkId
 */
export async function updatePlanTaskLink(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const linkId = parseLinkId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (linkId === null) {
    res.status(400).json(fail('无效的链接ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  const fieldError = validateLinkFields(body, false);
  if (fieldError) {
    res.status(400).json(fail(fieldError));
    return;
  }
  if (
    body.title === undefined &&
    body.url === undefined &&
    body.linkType === undefined &&
    body.sortOrder === undefined
  ) {
    res.status(400).json(fail('至少提供 title、url、linkType 或 sortOrder 之一'));
    return;
  }

  const input: UpdatePlanTaskLinkInput = { baseVersion };
  if (body.title !== undefined) input.title = body.title.trim();
  if (body.url !== undefined) input.url = body.url.trim();
  if (body.linkType !== undefined) input.linkType = body.linkType;
  if (body.sortOrder !== undefined) input.sortOrder = body.sortOrder;

  const result = await updatePlanTaskLinkService(projectId, userId, linkId, input);
  await sendTaskChildMutationResult(res, result, 'link', '链接更新成功');
}

/**
 * 删除任务链接（baseVersion 支持 body 或 query）
 * DELETE /api/projects/:projectId/plan/links/:linkId
 */
export async function deletePlanTaskLink(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const linkId = parseLinkId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (linkId === null) {
    res.status(400).json(fail('无效的链接ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可编辑项目计划', 403));
    return;
  }

  const baseVersion = parseBaseVersion(req.body || {}) ?? parseBaseVersion(req.query);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }

  const result = await deletePlanTaskLinkService(projectId, userId, linkId, baseVersion);
  await sendTaskChildMutationResult(res, result, 'link', '链接已删除');
}

// ==================== 阶段 5：版本管理与恢复 ====================

/** 解析并校验路径中的版本 ID */
function parseVersionId(req: Request): number | null {
  const id = parseInt(req.params.versionId, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * 手动保存当前计划为新版本
 * POST /api/projects/:projectId/plan/versions
 */
export async function savePlanVersion(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可保存计划版本', 403));
    return;
  }

  const body = req.body || {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) {
    res.status(400).json(fail('版本名称不能为空'));
    return;
  }
  if (name.length > 100) {
    res.status(400).json(fail('版本名称不能超过 100 个字符'));
    return;
  }
  if (
    body.description !== undefined &&
    body.description !== null &&
    typeof body.description !== 'string'
  ) {
    res.status(400).json(fail('版本说明必须为字符串或 null'));
    return;
  }
  if (typeof body.description === 'string' && body.description.length > 2000) {
    res.status(400).json(fail('版本说明不能超过 2000 个字符'));
    return;
  }
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }

  const result = await savePlanVersionService(projectId, userId, {
    name,
    description: body.description === undefined ? null : body.description,
    baseVersion,
  });
  if (result.status === 'not_found') {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  if (result.status === 'conflict') {
    res.status(409).json({
      ...fail('计划已被他人更新，请刷新后重试', 409),
      data: { version: result.version },
    });
    return;
  }
  res.json(success(result.version, '版本保存成功'));
}

/**
 * 分页获取计划版本列表（元数据，不含快照 JSON）
 * GET /api/projects/:projectId/plan/versions
 */
export async function listPlanVersions(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划版本', 403));
    return;
  }

  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  const result = await listPlanVersionsService(projectId, page, pageSize);
  res.json(success(result));
}

/**
 * 版本详情（摘要 + 快照统计，不返回全量 JSON）
 * GET /api/projects/:projectId/plan/versions/:versionId
 */
export async function getPlanVersionDetail(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const versionId = parseVersionId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (versionId === null) {
    res.status(400).json(fail('无效的版本ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看项目计划版本', 403));
    return;
  }

  const detail = await getPlanVersionDetailService(projectId, versionId);
  if (!detail) {
    res.status(404).json(fail('版本不存在或不属于当前项目'));
    return;
  }
  res.json(success(detail));
}

/**
 * 恢复到指定版本（仅总监/管理员、项目经理）
 * POST /api/projects/:projectId/plan/versions/:versionId/restore
 */
export async function restorePlanVersion(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const versionId = parseVersionId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (versionId === null) {
    res.status(400).json(fail('无效的版本ID'));
    return;
  }
  if (!(await canRestorePlanVersion(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、管理员或项目经理可恢复计划版本', 403));
    return;
  }

  const baseVersion = parseBaseVersion(req.body || {});
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }

  const result = await restorePlanVersionService(projectId, userId, versionId, baseVersion);
  if (result.status === 'not_found') {
    res.status(404).json(fail(result.message));
    return;
  }
  if (result.status === 'conflict') {
    res.status(409).json({
      ...fail('计划已被他人更新，请刷新后重试', 409),
      data: { version: result.version },
    });
    return;
  }
  if (result.status === 'incompatible') {
    res.status(400).json(fail(result.message));
    return;
  }

  res.json(
    success(
      {
        version: result.version,
        versionNo: result.versionNo,
        restoredFromVersionId: result.restoredFromVersionId,
        preRestoreVersionId: result.preRestoreVersionId,
        preRestoreVersionNo: result.preRestoreVersionNo,
        taskCount: result.taskCount,
        criticalPath: result.criticalPath,
        plan: result.aggregate.plan,
        tasks: result.aggregate.tasks,
        dependencies: result.aggregate.dependencies,
        columns: result.aggregate.columns,
      },
      `已恢复到版本 v${result.versionNo}，恢复前状态已自动保存为版本 v${result.preRestoreVersionNo}`
    )
  );
}

/**
 * 删除手动版本（自动版本由保留策略清理，不允许手动删除）
 * DELETE /api/projects/:projectId/plan/versions/:versionId
 */
export async function deletePlanVersion(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  const versionId = parseVersionId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (versionId === null) {
    res.status(400).json(fail('无效的版本ID'));
    return;
  }
  if (!(await canRestorePlanVersion(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、管理员或项目经理可删除计划版本', 403));
    return;
  }

  const result = await deletePlanVersionService(projectId, versionId);
  if (result.status === 'not_found') {
    res.status(404).json(fail('版本不存在或不属于当前项目'));
    return;
  }
  if (result.status === 'auto_not_allowed') {
    res.status(400).json(fail(result.message));
    return;
  }
  res.json(success({ id: result.deletedId }, '版本已删除'));
}

// ==================== 阶段 7：Excel 导入 / 导出 ====================

const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** 以附件形式返回 xlsx（中文文件名使用 RFC 5987 编码） */
function sendXlsx(
  res: Response,
  buffer: Buffer,
  fileName: string,
  asciiFallback: string
): void {
  res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
  );
  res.setHeader('Content-Length', String(buffer.length));
  res.end(buffer);
}

/**
 * 导出项目计划为 Excel
 * GET /api/projects/:projectId/plan/export.xlsx
 * 权限：项目可见
 */
export async function exportPlanExcel(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可导出项目计划', 403));
    return;
  }

  const result = await buildProjectPlanExport(projectId, userId);
  if (!result) {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  sendXlsx(res, result.buffer, result.fileName, `plan-${projectId}.xlsx`);
}

/**
 * 下载导入模板
 * GET /api/projects/:projectId/plan/import/template.xlsx
 * 权限：项目可见
 */
export async function downloadPlanImportTemplate(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可下载导入模板', 403));
    return;
  }

  const buffer = await buildPlanTemplateBuffer();
  sendXlsx(res, buffer, '项目计划导入模板.xlsx', 'plan-import-template.xlsx');
}

/**
 * 预览导入：上传并解析 xlsx，返回规范化任务树与错误清单（不写库）
 * POST /api/projects/:projectId/plan/import/preview
 * 权限：计划编辑
 */
export async function previewPlanImport(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可导入项目计划', 403));
    return;
  }

  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file || !file.buffer || file.size === 0) {
    res.status(400).json(fail('请上传 .xlsx 文件（multipart/form-data，字段名 file）'));
    return;
  }

  try {
    const data = await previewPlanImportService(
      projectId,
      userId,
      file.buffer,
      req.body?.mode ?? req.query?.mode
    );
    res.json(success(data, '预览完成'));
  } catch (err) {
    if (err instanceof PlanImportError) {
      res.status(err.status).json({
        ...fail(err.message, err.status),
        data: err.errors ? { errors: err.errors } : undefined,
      });
      return;
    }
    throw err;
  }
}

/**
 * 确认导入（追加 / 覆盖），事务写入并重算 WBS 与排期
 * POST /api/projects/:projectId/plan/import/apply
 * 权限：计划编辑
 * - 方式一：JSON { previewToken, mode, confirm, baseVersion }
 * - 方式二：multipart/form-data 重新上传 file + mode + confirm + baseVersion
 */
export async function applyPlanImport(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可导入项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = parseBaseVersion(body);
  if (baseVersion === null) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }

  const file = (req as Request & { file?: Express.Multer.File }).file;
  const previewToken =
    typeof body.previewToken === 'string' && body.previewToken.trim()
      ? body.previewToken.trim()
      : undefined;
  if (!previewToken && !file) {
    res.status(400).json(fail('缺少 previewToken 或上传文件'));
    return;
  }
  const confirm =
    body.confirm === true || body.confirm === 'true' || body.confirm === '1' || body.confirm === 1;

  const result = await applyPlanImportService(projectId, userId, {
    baseVersion,
    mode: body.mode,
    confirm,
    previewToken,
    buffer: file?.buffer,
  });

  if (result.status === 'not_found') {
    res.status(404).json(fail('项目不存在'));
    return;
  }
  if (result.status === 'conflict') {
    res.status(409).json({
      ...fail('计划已被他人更新，请刷新后重试', 409),
      data: { version: result.version },
    });
    return;
  }
  if (result.status === 'invalid') {
    res.status(400).json({
      ...fail(result.message),
      data: result.errors ? { errors: result.errors } : undefined,
    });
    return;
  }

  await triggerAutoSnapshot(res);
  res.json(success(result, '导入成功'));
}
