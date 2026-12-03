/**
 * 项目计划分享管理控制器（阶段 8）
 *
 * 权限：canManagePlanShares（项目总监/系统管理员、该项目经理）；小组长与组员不可管理。
 * 路由均需登录（authMiddleware）。
 */
import { Request, Response } from 'express';
import { success, fail } from '../utils/response';
import { canManagePlanShares } from '../services/permission.service';
import {
  createPlanShare,
  deletePlanShare,
  listPlanShares,
  updatePlanShare,
} from '../services/planShare.service';

function parseId(value: string | undefined): number | null {
  const id = parseInt(String(value), 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** 分享链接（前端公开页路由 /share/plan/:token） */
function buildShareUrl(req: Request, token: string): string {
  return `${req.protocol}://${req.get('host')}/share/plan/${token}`;
}

/** 统一权限校验，失败时已写出响应 */
async function ensureSharePermission(req: Request, res: Response, projectId: number): Promise<boolean> {
  const allowed = await canManagePlanShares(req.authUser!.id, projectId);
  if (!allowed) {
    res.status(403).json(fail('无权限：仅项目总监/管理员与项目经理可管理分享', 403));
    return false;
  }
  return true;
}

/**
 * 创建分享
 * POST /api/projects/:projectId/plan/shares
 */
export async function createShare(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await ensureSharePermission(req, res, projectId))) return;

  const result = await createPlanShare(projectId, req.authUser!.id, req.body || {});
  if (!result.ok) {
    res.status(result.error === 'not_found' ? 404 : 400).json(fail(result.message, result.error === 'not_found' ? 404 : 400));
    return;
  }
  res.json(
    success({
      ...result.data,
      url: buildShareUrl(req, result.data.token),
    })
  );
}

/**
 * 分享列表
 * GET /api/projects/:projectId/plan/shares
 */
export async function listShares(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId);
  if (projectId === null) {
    res.status(400).json(fail('无效的项目ID'));
    return;
  }
  if (!(await ensureSharePermission(req, res, projectId))) return;

  const shares = await listPlanShares(projectId);
  res.json(
    success(
      shares.map((share) => ({
        ...share,
        url: buildShareUrl(req, share.token),
      }))
    )
  );
}

/**
 * 更新分享（名称/密码/有效期/启停用/展示范围/最大访问次数）
 * PUT /api/projects/:projectId/plan/shares/:shareId
 */
export async function updateShare(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId);
  const shareId = parseId(req.params.shareId);
  if (projectId === null || shareId === null) {
    res.status(400).json(fail('无效的项目ID或分享ID'));
    return;
  }
  if (!(await ensureSharePermission(req, res, projectId))) return;

  const result = await updatePlanShare(projectId, shareId, req.body || {});
  if (!result.ok) {
    const status = result.error === 'not_found' ? 404 : result.error === 'revoked' ? 410 : 400;
    res.status(status).json(fail(result.message, status));
    return;
  }
  res.json(
    success({
      ...result.data,
      url: buildShareUrl(req, result.data.token),
    })
  );
}

/**
 * 删除分享（软撤销，token 立即失效）
 * DELETE /api/projects/:projectId/plan/shares/:shareId
 */
export async function deleteShare(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId);
  const shareId = parseId(req.params.shareId);
  if (projectId === null || shareId === null) {
    res.status(400).json(fail('无效的项目ID或分享ID'));
    return;
  }
  if (!(await ensureSharePermission(req, res, projectId))) return;

  const result = await deletePlanShare(projectId, shareId);
  if (!result.ok) {
    res.status(404).json(fail(result.message, 404));
    return;
  }
  res.json(success(null, '分享已删除'));
}
