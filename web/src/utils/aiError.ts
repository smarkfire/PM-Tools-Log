/**
 * AI 质检/优化类请求的错误原因描述
 * 统一输出中文提示，避免把英文枚举、裸状态码直接展示给用户
 */
export function describeAiError(e: unknown): string {
  const err = e as any;
  const status: number | undefined = err?.response?.status;
  const raw = String(err?.response?.data?.message || err?.message || '');

  // 前端/网关超时（axios 主动中断）
  if (err?.code === 'ECONNABORTED' || /timeout/i.test(raw)) {
    return '检查超时（AI 服务响应过慢），请稍后重试';
  }
  if (/network error|failed to fetch|econnrefused/i.test(raw)) {
    return '网络连接异常，请检查网络后重试';
  }
  if (status === 401) return '登录状态已失效，请重新登录后再试';
  if (status === 403) return '当前账号无权执行质量检查，请联系管理员';
  if (status === 504) return '检查超时（AI 服务响应过慢），请稍后重试';
  if (status === 502) return '质量检查服务返回异常，请稍后重试';
  if (status === 400) {
    return /[\u4e00-\u9fa5]/.test(raw) ? raw : '日志内容不符合检查要求，请调整后重试';
  }
  if (status && status >= 500) {
    // 服务端已给出中文原因时直接展示（如未配置 Key、模型接口异常），否则用统一提示
    return /[\u4e00-\u9fa5]/.test(raw) ? raw : '质量检查服务暂时不可用，请稍后重试';
  }
  return /[\u4e00-\u9fa5]/.test(raw) ? raw : '质量检查未能完成，请稍后重试';
}
