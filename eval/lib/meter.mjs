import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const endpoints = new Set(['chat/completions', 'responses', 'models']);

export function usageOf(value, kind) {
  const event = value.response ?? value;
  const usage = event.usage;
  if (!usage) {
    return undefined;
  }
  const input = kind === 'responses' ? usage.input_tokens : usage.prompt_tokens;
  const output = kind === 'responses' ? usage.output_tokens : usage.completion_tokens;
  const cache =
    kind === 'responses'
      ? usage.input_tokens_details?.cached_tokens
      : usage.prompt_tokens_details?.cached_tokens;
  if (!Number.isInteger(input) || !Number.isInteger(output)) {
    return undefined;
  }
  return {
    inputTokens: input,
    cacheReadTokens: cache ?? 0,
    cacheWriteTokens: 0,
    outputTokens: output,
  };
}

function observer(request, kind) {
  let pending = '';
  const decoder = new TextDecoder();
  const accept = (line) => {
    if (!line.startsWith('data:')) {
      return;
    }
    const content = line.slice(5).trim();
    if (!content || content === '[DONE]') {
      return;
    }
    try {
      const value = JSON.parse(content);
      const model = (value.response ?? value).model;
      if (typeof model === 'string') {
        request.model = model;
      }
      request.usage = usageOf(value, kind) ?? request.usage;
    } catch {
      request.invalidEvents++;
    }
  };
  return {
    chunk(bytes) {
      pending += decoder.decode(bytes, { stream: true });
      const parts = pending.split('\n');
      pending = parts.pop() ?? '';
      parts.forEach(accept);
    },
    finish() {
      accept(pending + decoder.decode());
    },
  };
}

async function bodyOf(stream) {
  const parts = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > 16 * 1024 * 1024) {
      throw new Error('request too large');
    }
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

async function pipeEvents(from, to, request, kind, signal) {
  const watch = observer(request, kind);
  for await (const chunk of from.body) {
    watch.chunk(chunk);
    if (!to.write(chunk) && !signal.aborted) {
      await once(to, 'drain', { signal });
    }
  }
  watch.finish();
}

function createPacer(tokensPerMinute) {
  let nextAt = 0;
  let retryAt = 0;
  return {
    async reserve(body, signal) {
      if (!tokensPerMinute || !body) {
        return;
      }
      const now = performance.now();
      const granted = Math.max(now, nextAt, retryAt);
      const estimate = body.length / 3.2 + 600;
      nextAt = granted + (estimate * 60_000) / tokensPerMinute;
      await delay(Math.max(0, granted - now), undefined, { signal });
      while (performance.now() < retryAt) {
        await delay(retryAt - performance.now(), undefined, { signal });
      }
    },
    cooldown(response) {
      const retryAfter = response.headers.get('retry-after-ms');
      const seconds = response.headers.get('retry-after');
      const ms = Number(retryAfter) || Number(seconds) * 1000 || 2500;
      retryAt = Math.max(retryAt, performance.now() + Math.min(60_000, Math.max(250, ms)));
    },
  };
}

function trackWait(trial) {
  trial.waits++;
  if (trial.waits === 1) {
    trial.waitStarted = performance.now();
  }
  return () => {
    trial.waits--;
    if (trial.waits === 0) {
      trial.waitTotal += performance.now() - trial.waitStarted;
    }
  };
}

async function postUpstream(req, context, endpoint, body, signal) {
  return fetch(`${context.upstream}/${endpoint}`, {
    method: req.method,
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${context.apiKey}` },
  });
}

async function requestUpstream(req, context, endpoint, body, cancel, trial, request) {
  let retries = 0;
  for (;;) {
    const stopWaiting = trackWait(trial);
    try {
      await context.pacer.reserve(body, cancel.signal);
    } finally {
      stopWaiting();
    }
    const response = await postUpstream(req, context, endpoint, body, cancel.signal);
    if (!context.paceTpm || response.status !== 429 || retries >= 8) {
      request.rateLimits = retries;
      return response;
    }
    retries++;
    request.rateLimits = retries;
    context.pacer.cooldown(response);
    await response.body?.cancel();
  }
}

async function proxy(req, res, context, kind, endpoint, trial) {
  const request = { id: randomUUID(), kind, invalidEvents: 0 };
  if (kind !== 'models') {
    trial.requests.push(request);
  }
  const cancel = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      cancel.abort();
    }
  });
  try {
    const body = req.method === 'POST' ? await bodyOf(req) : undefined;
    if (body !== undefined && JSON.parse(body).model !== context.model) {
      res
        .writeHead(400)
        .end(
          '{"error":{"code":"eval-model-mismatch","message":"Model differs from pinned evaluation snapshot"}}',
        );
      request.httpStatus = 400;
      return;
    }
    const response = await requestUpstream(req, context, endpoint, body, cancel, trial, request);
    request.httpStatus = response.status;
    request.providerId = response.headers.get('x-request-id') ?? undefined;
    const contentType = response.headers.get('content-type') ?? 'application/json';
    res.writeHead(response.status, { 'content-type': contentType });
    if (response.ok && contentType.includes('text/event-stream')) {
      await pipeEvents(response, res, request, kind, cancel.signal);
    } else {
      const payload = await response.text();
      if (kind !== 'models' && contentType.includes('application/json')) {
        const value = JSON.parse(payload);
        request.error = value.error?.code ?? undefined;
        request.model = value.model;
        request.usage = usageOf(value, kind);
      }
      res.write(payload);
    }
    res.end();
  } catch {
    request.interrupted = cancel.signal.aborted;
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
    }
    if (!res.destroyed) {
      res.end();
    }
  }
}

export async function startMeter({ upstream, apiKey, model, paceTpm }) {
  if (!upstream?.startsWith('https://') || !apiKey || !model) {
    throw new Error('共享计量需要 HTTPS 上游、API 凭证及固定模型');
  }
  const context = {
    upstream: upstream.replace(/\/$/, ''),
    apiKey,
    model,
    paceTpm,
    pacer: createPacer(paceTpm),
  };
  const trials = new Map();
  const server = createServer((req, res) => {
    const match = req.url.match(
      /^\/([0-9a-f-]+)\/v1\/(chat\/completions|responses|models(?:\/[a-zA-Z0-9_.-]+)?)(?:\?.*)?$/,
    );
    const trial = match && trials.get(match[1]);
    const endpoint = match?.[2];
    const kind = endpoint?.startsWith('models') ? 'models' : endpoint;
    if (!trial || !endpoints.has(kind) || !['POST', 'GET'].includes(req.method)) {
      res.writeHead(404).end();
      return;
    }
    void proxy(req, res, context, kind, endpoint, trial);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  return {
    trial() {
      const id = randomUUID();
      const requests = [];
      const trial = { requests, waits: 0, waitStarted: 0, waitTotal: 0 };
      trials.set(id, trial);
      return {
        url: `http://127.0.0.1:${address.port}/${id}/v1`,
        waitMs() {
          return trial.waitTotal + (trial.waits ? performance.now() - trial.waitStarted : 0);
        },
        finish() {
          trials.delete(id);
          const unknown = requests.filter(
            (request) =>
              request.usage === undefined &&
              (request.interrupted || request.httpStatus === undefined || request.httpStatus < 300),
          ).length;
          return { requests, unknown };
        },
      };
    },
    async close() {
      server.close();
      await once(server, 'close');
    },
  };
}
