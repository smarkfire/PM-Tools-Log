/**
 * 项目计划 AI 控制器：生成草稿、应用草稿、计划质检
 *
 * 权限（对齐方案 5.3）：
 * - 生成 / 应用：计划编辑（总监/管理员、项目经理、小组长）
 * - 质检：项目可见（项目成员或总监/管理员）
 */
import { Request, Response } from 'express';
import { success, fail } from '../utils/response';
import { canAccessProject, canEditProjectPlan } from '../services/permission.service';
import {
  ApplyPlanAiResult,
  PlanAiError,
  PlanAiRunStatus,
  PlanAiRunType,
  applyPlanAiDraft,
  generatePlanDraft,
  getPlanAiRunDetail,
  listPlanAiRuns,
  reviewPlan,
} from '../services/planAi.service';
import { maybeCreateAutoSnapshot } from '../services/planVersion.service';

function parseProjectId(req: Request): number | null {
  const projectId = parseInt(req.params.projectId, 10);
  return Number.isInteger(projectId) && projectId > 0 ? projectId : null;
}

function parseProvider(value: unknown): 'qwen' | 'deepseek' | undefined {
  return value === 'qwen' || value === 'deepseek' ? value : undefined;
}

function parsePromptId(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

function parseRunType(value: unknown): PlanAiRunType | undefined {
  return value === 'generate' || value === 'review' ? value : undefined;
}

function parseRunStatus(value: unknown): PlanAiRunStatus | undefined {
  return value === 'success' || value === 'failed' ? value : undefined;
}

/** 计划内容写操作成功后按策略生成自动快照（失败不影响主操作） */
async function triggerAutoSnapshot(projectId: number, userId: number): Promise<void> {
  await maybeCreateAutoSnapshot(projectId, userId);
}

/**
 * AI 生成计划草稿（只返回草稿，不落库）
 * POST /api/projects/:projectId/plan/ai/generate
 * body: { description, startDate?, endDate?, targetDepth?, maxTasks?, baseVersion?, provider?, promptId? }
 */
export async function generatePlanAiDraft(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可生成项目计划', 403));
    return;
  }

  const body = req.body || {};
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (!description) {
    res.status(400).json(fail('项目介绍/需求描述不能为空'));
    return;
  }
  if (description.length > 8000) {
    res.status(400).json(fail('项目介绍/需求描述不能超过 8000 个字符'));
    return;
  }
  if (
    body.startDate !== undefined &&
    body.startDate !== null &&
    body.startDate !== '' &&
    !/^\d{4}-\d{2}-\d{2}$/.test(String(body.startDate))
  ) {
    res.status(400).json(fail('开始日期格式应为 YYYY-MM-DD'));
    return;
  }
  if (
    body.endDate !== undefined &&
    body.endDate !== null &&
    body.endDate !== '' &&
    !/^\d{4}-\d{2}-\d{2}$/.test(String(body.endDate))
  ) {
    res.status(400).json(fail('结束日期格式应为 YYYY-MM-DD'));
    return;
  }
  if (body.provider !== undefined && parseProvider(body.provider) === undefined) {
    res.status(400).json(fail('provider 仅支持 qwen 或 deepseek'));
    return;
  }
  if (body.promptId !== undefined && body.promptId !== null && body.promptId !== '') {
    const promptId = parsePromptId(body.promptId);
    if (promptId === undefined) {
      res.status(400).json(fail('promptId 无效'));
      return;
    }
  }

  try {
    const data = await generatePlanDraft(projectId, userId, {
      description,
      startDate: body.startDate || null,
      endDate: body.endDate || null,
      targetDepth: body.targetDepth,
      maxTasks: body.maxTasks,
      baseVersion: body.baseVersion,
      provider: parseProvider(body.provider),
      promptId: parsePromptId(body.promptId),
    });
    res.json(success(data, data.message));
  } catch (err) {
    if (err instanceof PlanAiError) {
      res.status(err.status).json(fail(err.message, err.status));
      return;
    }
    throw err;
  }
}

/**
 * 应用 AI 草稿（追加 / 覆盖），事务写入并重算 WBS 与排期
 * POST /api/projects/:projectId/plan/ai/apply
 * body: { baseVersion, mode?, confirm?, planName?, tasks }
 */
export async function applyPlanAiDraftController(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canEditProjectPlan(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目总监、项目经理或小组长可应用项目计划', 403));
    return;
  }

  const body = req.body || {};
  const baseVersion = Number(body.baseVersion);
  if (!Number.isInteger(baseVersion) || baseVersion < 1) {
    res.status(400).json(fail('缺少或无效的 baseVersion'));
    return;
  }
  if (body.mode !== undefined && body.mode !== null && body.mode !== '') {
    if (body.mode !== 'append' && body.mode !== 'overwrite') {
      res.status(400).json(fail('mode 仅支持 append 或 overwrite'));
      return;
    }
  }
  if (!Array.isArray(body.tasks) || body.tasks.length === 0) {
    res.status(400).json(fail('草稿任务不能为空'));
    return;
  }
  if (
    body.planName !== undefined &&
    (typeof body.planName !== 'string' || body.planName.length > 100)
  ) {
    res.status(400).json(fail('计划名称不能超过 100 个字符'));
    return;
  }

  const result: ApplyPlanAiResult = await applyPlanAiDraft(projectId, userId, {
    baseVersion,
    mode: body.mode || undefined,
    confirm: body.confirm === true || body.confirm === 'true' || body.confirm === '1' || body.confirm === 1,
    planName: body.planName,
    tasks: body.tasks,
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
      data: result.warnings ? { warnings: result.warnings } : undefined,
    });
    return;
  }

  await triggerAutoSnapshot(projectId, userId);
  res.json(success(result, 'AI 草稿已应用'));
}

/**
 * AI 计划质检（不修改计划）
 * POST /api/projects/:projectId/plan/ai/review
 * body: { provider?, promptId? }
 */
export async function reviewPlanController(req: Request, res: Response) {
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

  const body = req.body || {};
  if (body.provider !== undefined && parseProvider(body.provider) === undefined) {
    res.status(400).json(fail('provider 仅支持 qwen 或 deepseek'));
    return;
  }
  if (body.promptId !== undefined && body.promptId !== null && body.promptId !== '') {
    if (parsePromptId(body.promptId) === undefined) {
      res.status(400).json(fail('promptId 无效'));
      return;
    }
  }

  try {
    const data = await reviewPlan(projectId, userId, {
      provider: parseProvider(body.provider),
      promptId: parsePromptId(body.promptId),
    });
    res.json(success(data, data.message));
  } catch (err) {
    if (err instanceof PlanAiError) {
      res.status(err.status).json(fail(err.message, err.status));
      return;
    }
    throw err;
  }
}

/**
 * AI 运行记录列表（分页，可按 runType / status 筛选）
 * GET /api/projects/:projectId/plan/ai/runs?page=&pageSize=&runType=&status=
 * 权限：项目可见
 */
export async function listPlanAiRunsController(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看 AI 运行记录', 403));
    return;
  }

  const rawRunType = req.query.runType ?? req.query.run_type;
  if (rawRunType !== undefined && rawRunType !== '' && parseRunType(rawRunType) === undefined) {
    res.status(400).json(fail('runType 仅支持 generate 或 review'));
    return;
  }
  const rawStatus = req.query.status;
  if (rawStatus !== undefined && rawStatus !== '' && parseRunStatus(rawStatus) === undefined) {
    res.status(400).json(fail('status 仅支持 success 或 failed'));
    return;
  }

  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  const result = await listPlanAiRuns(projectId, {
    page,
    pageSize,
    runType: parseRunType(rawRunType),
    status: parseRunStatus(rawStatus),
  });
  res.json(success(result));
}

/**
 * AI 运行记录详情（统计与输出摘要，脱敏）
 * GET /api/projects/:projectId/plan/ai/runs/:runId
 */
export async function getPlanAiRunDetailController(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const projectId = parseProjectId(req);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  const runId = Number(req.params.runId);
  if (!Number.isInteger(runId) || runId <= 0) {
    res.status(400).json(fail('无效的运行记录ID'));
    return;
  }
  if (!(await canAccessProject(userId, projectId))) {
    res.status(403).json(fail('无权限：仅项目成员或项目总监可查看 AI 运行记录', 403));
    return;
  }

  const detail = await getPlanAiRunDetail(projectId, runId);
  if (!detail) {
    res.status(404).json(fail('运行记录不存在'));
    return;
  }
  res.json(success(detail));
}
