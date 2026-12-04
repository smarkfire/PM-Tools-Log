/**
 * AI 用量统计控制器（仅项目总监/管理员可见）
 * GET /api/ai-usage/overview?days=30
 */
import { Request, Response } from 'express';
import { queryOne, queryMany } from '../config/db';
import { success, fail } from '../utils/response';

async function isDirectorOrAdmin(userId: number): Promise<boolean> {
  const user = await queryOne<{ role: string }>('SELECT role FROM users WHERE id = $1', [userId]);
  return !!user && (user.role === 'director' || user.role === 'admin');
}

/**
 * 用量总览：总量卡片 + 每日曲线 + 按功能/按人员分布
 * GET /api/ai-usage/overview?days=30
 */
export async function overview(req: Request, res: Response) {
  const userId = req.authUser!.id;
  if (!(await isDirectorOrAdmin(userId))) {
    res.status(403).json(fail('仅项目总监可查看用量统计', 403));
    return;
  }
  const days = Math.min(Math.max(parseInt(String(req.query.days || '30'), 10) || 30, 1), 365);

  // 总量
  const totals = await queryOne<{
    calls: number;
    success_calls: number;
    total_tokens: string | null;
    prompt_tokens: string | null;
    completion_tokens: string | null;
    avg_duration_ms: string | null;
  }>(
    `SELECT COUNT(*)::int AS calls,
            COUNT(*) FILTER (WHERE status = 'success')::int AS success_calls,
            SUM(total_tokens)::text AS total_tokens,
            SUM(prompt_tokens)::text AS prompt_tokens,
            SUM(completion_tokens)::text AS completion_tokens,
            ROUND(AVG(duration_ms))::text AS avg_duration_ms
     FROM ai_usage_logs
     WHERE created_at >= NOW() - ($1 || ' days')::interval`,
    [days]
  );

  // 每日曲线（token 与调用次数、平均耗时）
  const dailyRows = await queryMany<{
    day: string;
    calls: number;
    total_tokens: string | null;
    avg_duration_ms: string | null;
  }>(
    `SELECT to_char(created_at::date, 'YYYY-MM-DD') AS day,
            COUNT(*)::int AS calls,
            SUM(total_tokens)::text AS total_tokens,
            ROUND(AVG(duration_ms))::text AS avg_duration_ms
     FROM ai_usage_logs
     WHERE created_at >= NOW() - ($1 || ' days')::interval
     GROUP BY created_at::date
     ORDER BY day`,
    [days]
  );

  // 补齐没有调用的日期，保证曲线连续
  const byDay = new Map(dailyRows.map((r) => [r.day, r]));
  const daily: { day: string; calls: number; totalTokens: number; avgDurationMs: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const row = byDay.get(key);
    daily.push({
      day: key,
      calls: row?.calls ?? 0,
      totalTokens: row?.total_tokens ? parseInt(row.total_tokens, 10) : 0,
      avgDurationMs: row?.avg_duration_ms ? parseInt(row.avg_duration_ms, 10) : 0,
    });
  }

  // 按功能分布
  const byFeature = await queryMany<{
    feature: string;
    calls: number;
    total_tokens: string | null;
    avg_duration_ms: string | null;
  }>(
    `SELECT feature,
            COUNT(*)::int AS calls,
            SUM(total_tokens)::text AS total_tokens,
            ROUND(AVG(duration_ms))::text AS avg_duration_ms
     FROM ai_usage_logs
     WHERE created_at >= NOW() - ($1 || ' days')::interval
     GROUP BY feature
     ORDER BY calls DESC`,
    [days]
  );

  // 按人员分布（Top 20）
  const byUser = await queryMany<{
    username: string | null;
    display_name: string | null;
    calls: number;
    total_tokens: string | null;
    avg_duration_ms: string | null;
  }>(
    `SELECT u.username, u.display_name,
            COUNT(*)::int AS calls,
            SUM(l.total_tokens)::text AS total_tokens,
            ROUND(AVG(l.duration_ms))::text AS avg_duration_ms
     FROM ai_usage_logs l
     LEFT JOIN users u ON u.id = l.user_id
     WHERE l.created_at >= NOW() - ($1 || ' days')::interval
     GROUP BY u.username, u.display_name
     ORDER BY calls DESC
     LIMIT 20`,
    [days]
  );

  const toNum = (v: string | null | undefined) => (v ? parseInt(v, 10) : 0);
  res.json(
    success({
      days,
      totals: {
        calls: totals?.calls ?? 0,
        successCalls: totals?.success_calls ?? 0,
        successRate: totals && totals.calls > 0 ? Math.round((totals.success_calls / totals.calls) * 100) : 100,
        totalTokens: toNum(totals?.total_tokens),
        promptTokens: toNum(totals?.prompt_tokens),
        completionTokens: toNum(totals?.completion_tokens),
        avgDurationMs: toNum(totals?.avg_duration_ms),
      },
      daily,
      byFeature: byFeature.map((r) => ({
        feature: r.feature,
        calls: r.calls,
        totalTokens: toNum(r.total_tokens),
        avgDurationMs: toNum(r.avg_duration_ms),
      })),
      byUser: byUser.map((r) => ({
        username: r.username ?? '-',
        displayName: r.display_name ?? '已删除用户',
        calls: r.calls,
        totalTokens: toNum(r.total_tokens),
        avgDurationMs: toNum(r.avg_duration_ms),
      })),
    })
  );
}

/**
 * 当前登录用户自己的 AI 用量（工作台卡片使用，所有登录用户可见）
 * GET /api/ai-usage/my?days=30
 */
export async function myOverview(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const days = Math.min(Math.max(parseInt(String(req.query.days || '30'), 10) || 30, 1), 365);

  const totals = await queryOne<{
    calls: number;
    success_calls: number;
    total_tokens: string | null;
    prompt_tokens: string | null;
    completion_tokens: string | null;
    avg_duration_ms: string | null;
  }>(
    `SELECT COUNT(*)::int AS calls,
            COUNT(*) FILTER (WHERE status = 'success')::int AS success_calls,
            SUM(total_tokens)::text AS total_tokens,
            SUM(prompt_tokens)::text AS prompt_tokens,
            SUM(completion_tokens)::text AS completion_tokens,
            ROUND(AVG(duration_ms))::text AS avg_duration_ms
     FROM ai_usage_logs
     WHERE user_id = $1 AND created_at >= NOW() - ($2 || ' days')::interval`,
    [userId, days]
  );

  const toNum = (v: string | null | undefined) => (v ? parseInt(v, 10) : 0);
  res.json(
    success({
      days,
      totals: {
        calls: totals?.calls ?? 0,
        successCalls: totals?.success_calls ?? 0,
        successRate:
          totals && totals.calls > 0
            ? Math.round((totals.success_calls / totals.calls) * 100)
            : 100,
        totalTokens: toNum(totals?.total_tokens),
        promptTokens: toNum(totals?.prompt_tokens),
        completionTokens: toNum(totals?.completion_tokens),
        avgDurationMs: toNum(totals?.avg_duration_ms),
      },
    })
  );
}
