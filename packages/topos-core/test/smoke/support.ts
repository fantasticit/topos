/**
 * 真实端点冒烟的夹具（tasks 7.2 / 7.2a / 7.2b）。
 *
 * ## 三道闸，缺一不可
 *
 *  1. **开关** `TOPOS_SMOKE=1`；
 *  2. **显式指名的配置来源**：`TOPOS_SMOKE_ENV_FILE` 指着的 dotenv 文件，或直接放在
 *     `process.env` 里的三个键。**不猜任何默认文件**——曾经默认读 `<cwd>/.env`，
 *     结果目录下恰好有一份给别的用途准备的 `.env`，冒烟拿着一个 OpenAI 形状的
 *     base_url 去打 Anthropic 兼容路径，测试红了，失败信息里还带着真凭证。
 *     **「恰好在那儿的配置」不是配置。**
 *  3. **三个键齐全**（端点、凭证、模型名）。
 *
 * 只留凭证那一道，谁本地放了 `.env` 谁的 `npm test` 就开始烧钱；只留开关那一道，
 * CI 上一个手滑的环境变量就会让整组用例以「端点不通」的姿势翻红。三道都不满足时
 * **本文件不发任何请求，也不读任何文件**。
 *
 * 凭证只经内存传递：不落文件、不进快照、不进失败信息（传输层另有一道脱敏，
 * 见 `src/model/redact.ts`）。
 *
 * 传输层就是包里发货的那一份（`createOpenAITransport`）。冒烟要验的正是**发出去的
 * 那个东西**能不能跑通一条真实链路；另写一份测试专用的适配器，验的就只是那份适配器。
 */
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  beginRun,
  createAgent,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition/index';
import type { LoopRunResult } from '@/loop/index';
import { createOpenAITransport } from '@/model/index';
import type { ModelTransport, UsageField, UsageObservation } from '@/model/index';
import type { AgentEvent } from '@/protocol/events';
import type { SessionEvent } from '@/session/types';
import type { Tool, ToolInputSchema, ToolResult } from '@/tools/types';

import { fakeSandbox } from '../integration/support/agent-fixture';

import { proxyUrlFromEnv, tunnelFetch } from './proxy-fetch';

/** 端点无响应时的等待上限。到点即中止，并把失败原因说成网络而不是断言。 */
export const SMOKE_TIMEOUT_MS = 180_000;

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * 支持多套变量名：同一个兼容端点，各家部署方的叫法并不一致。
 *
 * **`ANTHROPIC_BASE_URL` 刻意不在其列**，而它从前排在第一位。实测踩过：同一台主机
 * 同时提供两条兼容路径，`.env` 里两个变量都有，而 Anthropic 那条指向 `/anthropic`。
 * 传输层现在说 OpenAI 形状，拿着那条路径去打，得到的是一句
 * `404 status code (no body)`——一个既不像配置错也不像端点故障的空 404。
 * **另一种方言的地址不是"备选"，是错的**。
 */
const BASE_URL_KEYS = ['TOPOS_SMOKE_BASE_URL', 'OPENAI_BASE_URL'];
const API_KEY_KEYS = [
  'TOPOS_SMOKE_API_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'OPENAI_API_KEY',
];
const MODEL_KEYS = ['TOPOS_SMOKE_MODEL', 'AI_DECK_MODEL', 'AI_MODEL'];

/** 五行 dotenv 解析。本包不许新增依赖，为了三个键去引 dotenv 不划算。 */
function readEnvFile(file: string): Env {
  if (!fs.existsSync(file)) {
    return {};
  }
  const env: Record<string, string> = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (match !== null && match[1] !== undefined) {
      env[match[1]] = (match[2] ?? '').trim();
    }
  }
  return env;
}

function firstOf(env: Env, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = env[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return undefined;
}

/**
 * base url **原样透传**，只去掉尾部斜杠。
 *
 * 从前这里会把 `/v1` 改写成 `/anthropic`——因为当时包里唯一的传输层说 Anthropic
 * 方言，而 `.env` 里配的是同一台主机的 OpenAI 形状入口。现在传输层说的就是
 * OpenAI 形状，那次改写从"必要的适配"变成了"把一个正确的地址改成错的"。
 *
 * **不猜路径**是这里唯一的规矩：`new URL()` 只用来校验它确实是个地址，
 * 校验不过就当场说清楚，而不是把一个畸形地址带到网络层去换一句 `fetch failed`。
 */
export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.replace(/\/+$/, '');
  // 构造一次即校验一次；不合法就在这里报出来。
  void new URL(trimmed);
  return trimmed;
}

export interface SmokeEndpoint {
  /** SDK 会在其后拼 `/chat/completions`，因此这里要配到 `…/v1` 为止。 */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
}

/**
 * 三道闸都通过时给出端点配置，否则 `undefined`——调用方据此整组跳过。
 *
 * 顺序刻意是「先看开关、再看有没有指名文件、最后才读盘」：开关没开时一个文件都不碰。
 */
export function resolveEndpoint(env: Env = process.env): SmokeEndpoint | undefined {
  if (env.TOPOS_SMOKE !== '1') {
    return undefined;
  }
  const file = env.TOPOS_SMOKE_ENV_FILE;
  const merged: Env = { ...(file === undefined ? {} : readEnvFile(file)), ...env };
  const baseUrl = firstOf(merged, BASE_URL_KEYS);
  const apiKey = firstOf(merged, API_KEY_KEYS);
  const model = firstOf(merged, MODEL_KEYS);
  // 三项**必须齐全**：缺一项就跑不出有意义的结论，而一次"半配"的冒烟
  // 只会得到一个看起来像端点故障的失败。
  if (baseUrl === undefined || apiKey === undefined || model === undefined) {
    return undefined;
  }
  return { baseUrl: normalizeBaseUrl(baseUrl), apiKey, model };
}

/**
 * 冒烟到底跑没跑过。
 *
 * 「默认不跑」最危险的形态是**它悄悄变成永远不跑**——某天凭证明明配好了，它却因为
 * 一个写错的变量名继续跳过，而所有人都以为端点一直是通的。恒跑的守门断言读它。
 */
export const smokeState = { attempted: false };

/** 每一条真的会联网的路径都必须先经过它。 */
function markLive(): void {
  smokeState.attempted = true;
}

/**
 * 端点线上的用量字段名。**刻意在断言侧重述一遍**：与传输层各写各的才验得出映射对不对。
 *
 * 缓存两项带着它们的层级（`prompt_tokens_details.` 前缀）——位置本身就是要记录的事实，
 * 抹掉层级就等于把"它藏在哪一层"这条实测结论丢了。
 */
export const WIRE_USAGE_NAMES: Readonly<Record<UsageField, string>> = {
  inputTokens: 'prompt_tokens',
  outputTokens: 'completion_tokens',
  cacheReadTokens: 'prompt_tokens_details.cached_tokens',
  cacheWriteTokens: 'prompt_tokens_details.cache_write_tokens',
};

/**
 * 本机配了 HTTP 代理就走隧道，否则用原生 `fetch`（见 `proxy-fetch.ts` 的实测说明）。
 *
 * 判据是环境而不是开关：这台机器直连该端点的 TLS 握手会被重置，而 Node 22 的
 * `fetch` 又不认 `https_proxy`，两者叠加的表现是一句毫无信息量的 `TypeError: fetch failed`。
 */
const proxyUrl = proxyUrlFromEnv();

export interface LiveTransportOptions {
  /** 声明该端点**确实不回传**的字段。冒烟的默认立场是「什么都不补」。 */
  readonly fillUsage?: readonly UsageField[];
  readonly onUsage?: (observation: UsageObservation) => void;
  readonly onRawEvent?: (raw: unknown) => void;
}

export function liveTransport(
  endpoint: SmokeEndpoint,
  options: LiveTransportOptions = {},
): ModelTransport {
  markLive();
  return createOpenAITransport({
    baseUrl: endpoint.baseUrl,
    apiKey: endpoint.apiKey,
    fillUsage: options.fillUsage ?? [],
    ...(proxyUrl === undefined ? {} : { fetch: tunnelFetch(proxyUrl) }),
    ...(options.onUsage === undefined ? {} : { onUsage: options.onUsage }),
    ...(options.onRawEvent === undefined ? {} : { onRawChunk: options.onRawEvent }),
  });
}

/**
 * 一条原始分块里出现过的**字段名**（而不是"事件类型"）。
 *
 * OpenAI 形状没有事件类型这一层：所有分块长得一样，区别在 `delta` 里出现了哪个字段。
 * 因此形态记录要记字段名——端点哪天把推理内容换个字段名发，这一列会立刻不同。
 */
function deltaFieldsOf(raw: unknown): readonly string[] {
  const chunk = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const names: string[] = [];
  if (chunk.usage !== undefined && chunk.usage !== null) {
    names.push('usage');
  }
  const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
  const choice = (choices[0] ?? {}) as Record<string, unknown>;
  if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
    names.push(`finish_reason:${String(choice.finish_reason)}`);
  }
  for (const key of Object.keys((choice.delta ?? {}) as object)) {
    names.push(`delta.${key}`);
  }
  return names;
}

/**
 * 把真实分块录成 fixture——**只在显式开了 `TOPOS_SMOKE_RECORD` 时**。
 *
 * 录制是证据：手写的期望值只能证明我们记得自己当初怎么想，证明不了端点当初怎么答。
 * 但它必须是一次显式动作，否则每跑一次冒烟就把 fixture 改一遍，回归也就名存实亡了。
 */
export function recordChunks(name: string, chunks: readonly unknown[]): void {
  if (process.env.TOPOS_SMOKE_RECORD !== '1' || chunks.length === 0) {
    return;
  }
  const file = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    '..',
    'integration',
    'fixtures',
    'endpoint',
    name,
  );
  fs.writeFileSync(
    file,
    `${JSON.stringify({ endpoint: 'openai 兼容层（云端）', recordedAt: '2026-08-14', chunks }, null, 2)}\n`,
  );
}

const NO_INPUT: ToolInputSchema = { type: 'object', properties: {} };

export interface ProbeTool extends Tool {
  /** 端点真的调用了几次。**0 就是「这趟没有发生工具往返」的证据。** */
  calls(): number;
}

/**
 * 极简真工具：不碰盘、不起进程，只回一个固定串。
 *
 * 冒烟要验的是**工具往返这条链路**（声明发出去、调用收回来、结果再发回去），
 * 工具自己干了什么与这条链路无关，干得越少这条用例越不容易因无关原因翻红。
 */
export function probeTool(output: string): ProbeTool {
  let calls = 0;
  return {
    name: 'Probe',
    description: '返回一个固定的探针字符串。无参数，调用它即可拿到结果。',
    inputSchema: NO_INPUT,
    calls: () => calls,
    async execute(): Promise<ToolResult> {
      calls += 1;
      return { ok: true, output };
    },
  };
}

export interface LiveRunOptions {
  readonly endpoint: SmokeEndpoint;
  readonly prompt: string;
  readonly tools?: readonly Tool[];
  readonly maxOutputTokens?: number;
  readonly fillUsage?: readonly UsageField[];
}

export interface LiveRun {
  readonly result: LoopRunResult;
  /** 宿主可见事件，顺序即宿主看到的顺序。 */
  readonly events: readonly AgentEvent[];
  /** 每次模型请求各一条：端点报了哪几项用量、传输层补了哪几项。 */
  readonly observations: readonly UsageObservation[];
  readonly records: readonly SessionEvent[];
  /** 端点实际发来的原始分块里出现过的**增量字段名**（去重排序），用来记录形态。 */
  readonly chunkTypes: readonly string[];
  /** 原始分块本身，供录制成 fixture。 */
  readonly rawChunks: readonly unknown[];
}

/**
 * 跑一次完整的运行，**且从组合根装起**。
 *
 * 不直接调 `runAgentLoop`：P3 的验收点恰恰是"那些零件真的被接上了"，
 * 绕开组合根就等于把冒烟降级成一次模型客户端的联调。
 *
 * 超时靠 `AbortSignal.timeout` 落在信号上，因此端点挂掉时运行会以「被中止」收尾——
 * 那会让断言报出一个与真实原因毫不相干的差异。所以这里先把中止翻译成一句
 * 「端点没回应」再抛，让网络问题一眼可辨。
 */
export async function runLive(options: LiveRunOptions): Promise<LiveRun> {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-smoke-')));
  const observations: UsageObservation[] = [];
  const rawTypes = new Set<string>();
  const rawChunks: unknown[] = [];
  const events: AgentEvent[] = [];
  const transport = liveTransport(options.endpoint, {
    ...(options.fillUsage === undefined ? {} : { fillUsage: options.fillUsage }),
    onUsage: (observation) => observations.push(observation),
    onRawEvent: (raw) => {
      rawChunks.push(raw);
      for (const name of deltaFieldsOf(raw)) {
        rawTypes.add(name);
      }
    },
  });
  const signal = AbortSignal.timeout(SMOKE_TIMEOUT_MS);
  // 沙箱用替身：真沙箱要起进程且各平台行为不同，而冒烟要验的是端点这条链路。
  const runtime = createProcessContext({ home, transport, sandbox: fakeSandbox() });

  try {
    const workspace = await openWorkspaceContext(runtime, { userId: 'u', workspaceId: 'w' });
    const session = openSessionContext(workspace, { sessionId: 'sess-smoke' });
    const run = beginRun(session, { runId: 'run-smoke', signal });
    fs.mkdirSync(workspace.scope.root, { recursive: true });

    const agent = createAgent(run, {
      modelName: options.endpoint.model,
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      events: (event) => events.push(event),
      maxTurns: 4,
      ...(options.tools === undefined ? {} : { tools: options.tools }),
      ...(options.maxOutputTokens === undefined
        ? {}
        : { maxOutputTokens: options.maxOutputTokens }),
    });
    const result = await agent.start({ input: [{ type: 'user.message', text: options.prompt }] });
    if (signal.aborted) {
      throw new Error(
        `端点 ${options.endpoint.baseUrl}/chat/completions 在 ${SMOKE_TIMEOUT_MS}ms 内没有回应。` +
          '这是网络或端点的问题，不是断言失败。',
      );
    }
    const records = (await session.log.records()).map((record) => record.value);
    return { result, events, observations, records, chunkTypes: [...rawTypes].sort(), rawChunks };
  } finally {
    runtime.dispose();
    fs.rmSync(home, { recursive: true, force: true });
  }
}
