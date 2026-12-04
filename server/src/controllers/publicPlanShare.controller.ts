/**
 * 计划分享公开控制器（阶段 8）
 *
 * 免登录；不依赖 authMiddleware。所有失效场景（token 不存在/过期/停用/超访问次数）
 * 统一返回 410 与相同提示，不向调用方暴露具体原因。
 */
import { Request, Response } from 'express';
import { success, fail } from '../utils/response';
import {
  PLAN_SHARE_INVALID_MESSAGE,
  getPublicPlanData,
  getPublicShareMeta,
  unlockPlanShare,
} from '../services/planShare.service';

function invalid(res: Response): void {
  res.status(410).json(fail(PLAN_SHARE_INVALID_MESSAGE, 410));
}

/** 从请求头提取分享票据 */
function extractTicket(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim() || null;
  }
  const header = req.headers['x-share-ticket'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  return null;
}

/**
 * 公开元信息（项目名、计划名、是否需要密码、有效期）
 * GET /api/public/plan-shares/:token
 */
export async function getMeta(req: Request, res: Response) {
  const result = await getPublicShareMeta(req.params.token);
  if (!result.ok) {
    invalid(res);
    return;
  }
  res.json(success(result.data));
}

/**
 * 密码校验并签发短期访问票据
 * POST /api/public/plan-shares/:token/unlock
 */
export async function unlock(req: Request, res: Response) {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) {
    res.status(400).json(fail('请输入访问密码', 400));
    return;
  }

  const result = await unlockPlanShare(req.params.token, password);
  if (!result.ok) {
    if (result.error === 'invalid') {
      invalid(res);
      return;
    }
    if (result.error === 'locked') {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json(fail('访问尝试过于频繁，请稍后再试', 429));
      return;
    }
    res.status(401).json(fail('访问密码错误', 401));
    return;
  }
  res.json(success(result.data));
}

/**
 * 带票据获取脱敏只读计划数据
 * GET /api/public/plan-shares/:token/data
 */
export async function getData(req: Request, res: Response) {
  const result = await getPublicPlanData(req.params.token, extractTicket(req));
  if (!result.ok) {
    if (result.error === 'invalid') {
      invalid(res);
      return;
    }
    res.status(401).json(fail('访问凭证无效或已过期', 401));
    return;
  }
  res.json(success(result.data));
}
