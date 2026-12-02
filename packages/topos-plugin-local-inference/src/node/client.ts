const MAX_RESPONSE = 4 * 1024 * 1024;
export function inferenceEndpoint(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error('请选择本机推理服务的 HTTP 根地址。');
  }
  if (url.hostname === 'localhost') {
    url.hostname = '127.0.0.1';
  }
  return url.origin;
}
function modelName(value: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,255}$/u.test(value)) {
    throw new Error('模型名称无效。');
  }
  return value;
}
async function* linesOf(response: Response, signal?: AbortSignal) {
  if (!response.ok || response.body === null) {
    throw new Error('本机推理服务返回失败，请检查服务状态。');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '';
  let bytes = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE) {
        throw new Error('服务响应超过允许范围。');
      }
      pending += decoder.decode(chunk.value, { stream: true });
      let end = pending.indexOf('\n');
      while (end >= 0) {
        if (end > 64 * 1024) {
          throw new Error('服务响应行超过允许范围。');
        }
        yield pending.slice(0, end);
        pending = pending.slice(end + 1);
        end = pending.indexOf('\n');
      }
      if (pending.length > 64 * 1024) {
        throw new Error('服务响应行超过允许范围。');
      }
    }
    pending += decoder.decode();
    if (pending.trim()) {
      yield pending;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
export class InferenceClient {
  private readonly endpoint: string;
  constructor(
    endpoint: string,
    private readonly request: typeof fetch = fetch,
  ) {
    this.endpoint = inferenceEndpoint(endpoint);
  }
  private async json(route: string, init: RequestInit = {}, signal?: AbortSignal) {
    const abort = AbortSignal.any([AbortSignal.timeout(10_000), ...(signal ? [signal] : [])]);
    abort.throwIfAborted();
    const response = await this.request(this.endpoint + route, {
      ...init,
      signal: abort,
      redirect: 'error',
    });
    const lines = [];
    for await (const line of linesOf(response, abort)) {
      lines.push(line);
    }
    return (lines.length === 0 ? {} : JSON.parse(lines.join('\n'))) as Record<string, unknown>;
  }
  async models(signal?: AbortSignal) {
    const result = await this.json('/api/tags', {}, signal);
    if (!Array.isArray(result.models) || result.models.length > 10_000) {
      throw new Error('模型目录格式无效。');
    }
    return result.models;
  }
  async describe(model: string, signal?: AbortSignal) {
    modelName(model);
    return this.json(
      '/api/show',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model }),
      },
      signal,
    );
  }
  async remove(model: string, signal?: AbortSignal) {
    modelName(model);
    const running = await this.json('/api/ps', {}, signal);
    if (
      !Array.isArray(running.models) ||
      running.models.some((item) => item.name === model || item.model === model)
    ) {
      throw new Error('模型正在使用或占用状态未知，不能删除。');
    }
    await this.json(
      '/api/delete',
      {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model }),
      },
      signal,
    );
    return { state: 'removed' as const, model };
  }
  async pull(
    model: string,
    progress: (value: Record<string, unknown>) => void,
    signal?: AbortSignal,
  ) {
    modelName(model);
    const abort = AbortSignal.any([AbortSignal.timeout(30 * 60_000), ...(signal ? [signal] : [])]);
    abort.throwIfAborted();
    const response = await this.request(`${this.endpoint}/api/pull`, {
      method: 'POST',
      body: JSON.stringify({ model, stream: true }),
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: abort,
    });
    let completed = false;
    for await (const line of linesOf(response, abort)) {
      if (!line.trim()) {
        continue;
      }
      const item = JSON.parse(line) as Record<string, unknown>;
      if (typeof item.error === 'string') {
        throw new Error('模型拉取失败，请检查来源与磁盘空间。');
      }
      progress({ status: item.status, completed: item.completed, total: item.total });
      completed = item.status === 'success';
    }
    if (!completed) {
      throw new Error('模型拉取未返回完成回执，可以重新发起以复用已有下载。');
    }
  }
}
