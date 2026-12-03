/**
 * 内存限流中间件（阶段 8 公开分享接口）
 *
 * 说明：
 * - 单实例内存计数，适用于当前单机/Serverless 单实例场景；
 * - 维度：客户端 IP + 分享 token（由 keyPrefix 区分不同接口）；
 * - 超限返回 429，并附带 Retry-After。
 */
import { Request, Response, NextFunction } from 'express';
import { fail } from '../utils/response';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10000;

export interface RateLimitOptions {
  /** 统计窗口（毫秒） */
  windowMs: number;
  /** 窗口内最大请求数 */
  max: number;
  /** 计数键前缀（区分不同接口） */
  keyPrefix: string;
  /** 自定义提示信息 */
  message?: string;
}

/** 定期清理过期计数，避免内存无限增长 */
function cleanup(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function rateLimit(options: RateLimitOptions) {
  const message = options.message || '访问过于频繁，请稍后再试';
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    cleanup(now);
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const key = `${options.keyPrefix}:${ip}:${token}`;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    if (bucket.count > options.max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json(fail(message, 429));
      return;
    }
    next();
  };
}
