/**
 * AI 用量统计服务
 * 每次大模型调用落一条记录（token 消耗 + 响应耗时），供运营统计使用。
 * 写入失败只打日志、不影响 AI 功能本身。
 */
import { query } from '../config/db';

export type AiFeature = 'log_optimize' | 'report' | 'chat';

export interface UsageEntry {
  userId?: number;
  feature: AiFeature;
  provider: string;
  model?: string;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  durationMs: number;
  status: 'success' | 'failed';
  error?: string;
}

export async function recordUsage(e: UsageEntry): Promise<void> {
  try {
    await query(
      `INSERT INTO ai_usage_logs
         (user_id, feature, provider, model, prompt_tokens, completion_tokens, total_tokens, duration_ms, status, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        e.userId ?? null,
        e.feature,
        e.provider,
        e.model ?? null,
        e.promptTokens ?? null,
        e.completionTokens ?? null,
        e.totalTokens ?? null,
        Math.round(e.durationMs),
        e.status,
        e.error ? e.error.slice(0, 300) : null,
      ]
    );
  } catch (err) {
    console.error('[用量统计] 写入失败:', (err as Error).message);
  }
}
