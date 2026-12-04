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

/** 模型 token 用量（接口未返回时为 null） */
export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  model?: string;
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
 * 调用 AI 对话接口（OpenAI 兼容格式），返回正文与 token 用量
 * @param override 数据库解析出的配置（用户/系统级）；未传时回退到 .env
 */
async function chatRequest(
  provider: AiProvider,
  messages: ChatMessage[],
  options?: {
    temperature?: number;
    maxTokens?: number;
    reasoningEffort?: 'none';
    override?: ProviderOverride;
    /** 传入后自动记录用量（token 消耗 + 耗时）到 ai_usage_logs */
    meta?: { userId?: number; feature: AiFeature };
  }
): Promise<{ content: string; usage: AiUsage | null }> {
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
  if (options?.reasoningEffort) {
    body.chat_template_kwargs = { reasoning_effort: options.reasoningEffort };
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
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      usage?: ChatUsage;
      model?: string;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      const finishReason = data.choices?.[0]?.finish_reason;
      throw new Error(
        finishReason === 'length'
          ? 'AI 输出被截断（达到 max_tokens 上限），请增大输出上限或减少任务数量后重试'
          : 'AI 返回内容为空'
      );
    }

    const usage: AiUsage | null = data.usage
      ? {
          promptTokens: Number(data.usage.prompt_tokens) || 0,
          completionTokens: Number(data.usage.completion_tokens) || 0,
          totalTokens:
            Number(data.usage.total_tokens) ||
            (Number(data.usage.prompt_tokens) || 0) + (Number(data.usage.completion_tokens) || 0),
          model: data.model || cfg.model,
        }
      : null;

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
    return { content, usage };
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
    reasoningEffort?: 'none';
    override?: ProviderOverride;
    /** 传入后自动记录用量（token 消耗 + 耗时）到 ai_usage_logs */
    meta?: { userId?: number; feature: AiFeature };
  }
): Promise<string> {
  return (await chatRequest(provider, messages, options)).content;
}

/** 与 chat 相同，但同时返回 token 用量（接口未返回 usage 时为 null） */
export async function chatWithUsage(
  provider: AiProvider,
  messages: ChatMessage[],
  options?: {
    temperature?: number;
    maxTokens?: number;
    override?: ProviderOverride;
    /** 传入后自动记录用量（token 消耗 + 耗时）到 ai_usage_logs */
    meta?: { userId?: number; feature: AiFeature };
  }
): Promise<{ content: string; usage: AiUsage | null }> {
  return chatRequest(provider, messages, options);
}

/**
 * 调用 AI 对话接口（流式）：逐段产出结构化增量（OpenAI 兼容 SSE）
 * - type 'reasoning'：模型思考过程增量（delta.reasoning_content，模型支持时才有）
 * - type 'content'：正文内容增量
 * 传入 options.meta 时，流正常结束后记录一次用量（部分网关不透传 usage，token 记空、耗时照记）
 */
export async function* chatStream(
  provider: AiProvider,
  messages: ChatMessage[],
  options?: {
    temperature?: number;
    maxTokens?: number;
    override?: ProviderOverride;
    /** 传入后自动记录用量（token 消耗 + 耗时）到 ai_usage_logs */
    meta?: { userId?: number; feature: AiFeature };
  }
): AsyncGenerator<{ type: 'reasoning' | 'content'; text: string }> {
  const cfg = options?.override ?? getEnvConfig(provider);
  if (!cfg.apiKey) {
    throw new Error(
      `${provider === 'qwen' ? '通义千问' : 'DeepSeek'} 未配置 API Key：请在"个人设置-AI 配置"填写自己的 Key，或联系管理员在系统设置中配置`
    );
  }

  const body: Record<string, unknown> = {
    model: cfg.model,
    messages,
    stream: true,
    temperature: options?.temperature ?? 0.7,
  };
  if (options?.maxTokens) {
    body.max_tokens = options.maxTokens;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.ai.timeoutMs);
  const startedAt = Date.now();
  const usage: ChatUsage = {};
  let completed = false;
  let failure: Error | undefined;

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
    if (!res.body) {
      throw new Error('AI 未返回流式内容');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const payload = t.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const obj = JSON.parse(payload);
          // 流式响应末尾可能带 usage（部分网关不返回）
          if (obj.usage) Object.assign(usage, obj.usage as ChatUsage);
          const delta = obj.choices?.[0]?.delta;
          const reasoning = delta?.reasoning_content;
          const content = delta?.content;
          if (reasoning) yield { type: 'reasoning', text: reasoning as string };
          if (content) yield { type: 'content', text: content as string };
        } catch {
          // 忽略不完整分片
        }
      }
    }
    completed = true;
  } catch (err) {
    failure = err as Error;
    throw err;
  } finally {
    clearTimeout(timeout);
    if (options?.meta && (completed || failure)) {
      await recordUsage({
        userId: options.meta.userId,
        feature: options.meta.feature,
        provider,
        model: cfg.model,
        promptTokens: usage.prompt_tokens ?? null,
        completionTokens: usage.completion_tokens ?? null,
        totalTokens: usage.total_tokens ?? null,
        durationMs: Date.now() - startedAt,
        status: failure ? 'failed' : 'success',
        error: failure?.message,
      });
    }
  }
}
