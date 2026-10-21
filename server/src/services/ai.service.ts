/**
 * AI 服务 - 支持通义千问（DashScope）与 DeepSeek，均使用 OpenAI 兼容接口
 * Key 优先级：用户自己的 Key > 系统配置（数据库）> .env 环境变量
 * 传入 options.meta 时自动记录用量（token 消耗 + 耗时）到 ai_usage_logs
 */
import { env } from '../config/env';
import { recordUsage, AiFeature } from './usage.service';

export type AiProvider = 'qwen' | 'deepseek';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** 提供商连接配置（由调用方通过 config.service 解析后传入） */
export interface ProviderOverride {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** OpenAI 兼容接口返回的 usage 字段（网关不透传时为 undefined） */
interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

function getEnvConfig(provider: AiProvider): ProviderOverride {
  if (provider === 'qwen') {
    return { apiKey: env.ai.qwen.apiKey, baseUrl: env.ai.qwen.baseUrl, model: env.ai.qwen.model };
  }
  return { apiKey: env.ai.deepseek.apiKey, baseUrl: env.ai.deepseek.baseUrl, model: env.ai.deepseek.model };
}

/**
 * 调用 AI 对话接口（OpenAI 兼容格式）
 * @param override 数据库解析出的配置（用户/系统级）；未传时回退到 .env
 */
export async function chat(
  provider: AiProvider,
  messages: ChatMessage[],
  options?: {
    temperature?: number;
    maxTokens?: number;
    override?: ProviderOverride;
    /** 传入后自动记录用量（token 消耗 + 耗时）到 ai_usage_logs */
    meta?: { userId?: number; feature: AiFeature };
  }
): Promise<string> {
  const cfg = options?.override ?? getEnvConfig(provider);
  if (!cfg.apiKey) {
    throw new Error(
      `${provider === 'qwen' ? '通义千问' : 'DeepSeek'} 未配置 API Key：请在"个人设置-AI 配置"填写自己的 Key，或联系管理员在系统设置中配置`
    );
  }

  const body: Record<string, unknown> = {
    model: cfg.model,
    messages,
    temperature: options?.temperature ?? 0.7,
  };
  if (options?.maxTokens) {
    body.max_tokens = options.maxTokens;
  }

  const controller = new AbortController();
  // 超时可配置（Serverless 平台如 Vercel 需小于函数 maxDuration）
  const timeout = setTimeout(() => controller.abort(), env.ai.timeoutMs);
  const startedAt = Date.now();

  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`AI 接口调用失败(${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: ChatUsage;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('AI 返回内容为空');
    }

    if (options?.meta) {
      await recordUsage({
        userId: options.meta.userId,
        feature: options.meta.feature,
        provider,
        model: cfg.model,
        promptTokens: data.usage?.prompt_tokens ?? null,
        completionTokens: data.usage?.completion_tokens ?? null,
        totalTokens: data.usage?.total_tokens ?? null,
        durationMs: Date.now() - startedAt,
        status: 'success',
      });
    }
    return content;
  } catch (err) {
    if (options?.meta) {
      await recordUsage({
        userId: options.meta.userId,
        feature: options.meta.feature,
        provider,
        model: cfg.model,
        durationMs: Date.now() - startedAt,
        status: 'failed',
        error: (err as Error).message,
      });
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
