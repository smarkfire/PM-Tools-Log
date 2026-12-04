/**
 * 公开路由（免登录）：计划分享访问
 *
 * - 独立于登录鉴权路由，挂载于 /api/public；
 * - 统一设置 no-store / no-referrer / noindex，避免缓存与搜索引擎收录；
 * - 按 IP + token 限流。
 */
import { Router, Request, Response, NextFunction } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { rateLimit } from '../middleware/rateLimit';
import * as publicPlanShareController from '../controllers/publicPlanShare.controller';

const router = Router();
const wrap = asyncHandler;

/** 公开接口统一安全响应头 */
router.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

const metaLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, keyPrefix: 'share-meta' });
const unlockLimiter = rateLimit({ windowMs: 60 * 1000, max: 10, keyPrefix: 'share-unlock' });
const dataLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, keyPrefix: 'share-data' });

// 公开元信息
router.get(
  '/plan-shares/:token',
  metaLimiter,
  wrap(publicPlanShareController.getMeta)
);

// 解锁（密码校验，签发短期票据）
router.post(
  '/plan-shares/:token/unlock',
  unlockLimiter,
  wrap(publicPlanShareController.unlock)
);

// 脱敏只读数据（有密码时需携带票据）
router.get(
  '/plan-shares/:token/data',
  dataLimiter,
  wrap(publicPlanShareController.getData)
);

export default router;
