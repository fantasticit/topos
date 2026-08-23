/*
 * **core 的夹具的一份副本**（源头：`packages/topos-core/test/`）。
 *
 * 为什么是副本而不是引过去：core 的夹具用 `@/` 指自己的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合（运行时按别名换路径），
 * `tsc` 不能：类型检查里 `@/store` 会解析到本包，当场一堆"没有这个导出"。
 *
 * **代价如实说**：源头变了这份副本会漂移，而没有任何东西会报错——它甚至可能继续绿着，
 * 只是测的不再是生产里那条链。正确的收口是把这类夹具下沉成一个可发布的测试工具包；
 * 在那之前，改 core 的组合根或它的夹具时要顺手看一眼这里。这笔账记在
 * `openspec/changes/topos-pluggable-core/tasks.md` 的「收口后新增的账」里，**还在变大**。
 */
/**
 * 循环测试的共用夹具。
 *
 * 三条原则：
 *
 *  1. **假传输层不联网**（复用 `test/model/support.ts` 的那一个）。真端点冒烟属 tasks 7.2。
 *  2. **会话日志用真的**。循环最要紧的性质是"模型历史严格由日志投影"，
 *     把日志换成内存数组就等于把被测的那条性质抹掉。
 *  3. **工具用替身且可编排**。沙箱不可用、命令失败、并发时序这些形态在真机上
 *     不可复现，只有替身能确定地造出来。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createModelClient, type ModelClient } from '@core/model/client';
import { createNodePathResolver } from '@core/node/path-resolver';
import { createNodeWorkspaceFs } from '@core/node/workspace-fs';
import { createLocalBlobStore } from '@core/store';
import { createReadLedger } from '@core/tools/ledger';
import type { ToolContext } from '@core/tools/types';
import type { ModelStreamChunk, ModelTransport, ModelUsage } from '@core/model/types';
import type { AgentEvent } from '@core/protocol/events';
import { createRegistry, type ToposRegistry } from '@core/registry/index';
import { openSessionLog, type SessionLog } from '@core/session/log';
import type { ModelVisibleEvent, SessionEvent } from '@core/session/types';
import { createLocalEventStore } from '@core/store/local/event-store';
import type { Tool, ToolErrorCode, ToolInputSchema, ToolResult } from '@core/tools/types';

import { createFakeTransport, type FakeTransport, type ScriptedAttempt } from './model.js';

const USAGE: ModelUsage = {
  inputTokens: 10,
  outputTokens: 4,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** 一次「说完就收尾」的响应。 */
export function textStep(text: string): ScriptedAttempt {
  return {
    chunks: [
      { type: 'message_start', messageId: 'm-1' },
      { type: 'text_delta', text },
      { type: 'stop', reason: 'end_turn' },
      { type: 'usage', usage: USAGE },
    ],
  };
}

export interface ScriptedCall {
  readonly callId: string;
  readonly name: string;
  readonly input?: unknown;
}

/** 一次「调工具」的响应。可一次给多个调用，用来测并行。 */
export function toolStep(calls: readonly ScriptedCall[]): ScriptedAttempt {
  const chunks: ModelStreamChunk[] = [{ type: 'message_start', messageId: 'm-1' }];
  for (const call of calls) {
    chunks.push({ type: 'tool_call_start', callId: call.callId, name: call.name });
    if (call.input !== undefined) {
      chunks.push({
        type: 'tool_call_input_delta',
        callId: call.callId,
        partialJson: JSON.stringify(call.input),
      });
    }
    chunks.push({ type: 'tool_call_end', callId: call.callId });
  }
  chunks.push({ type: 'stop', reason: 'tool_use' }, { type: 'usage', usage: USAGE });
  return { chunks };
}

/** 一次「输出被长度上限截断」的响应。 */
export function truncatedStep(text: string): ScriptedAttempt {
  return {
    chunks: [
      { type: 'text_delta', text },
      { type: 'stop', reason: 'max_output_tokens' },
      { type: 'usage', usage: USAGE },
    ],
  };
}

const ANY_SCHEMA: ToolInputSchema = { type: 'object', properties: {} };

export interface FakeTool extends Tool {
  /** 每次执行拿到的入参，按序。**空数组就是「这个工具压根没被执行」的证据**。 */
  readonly inputs: unknown[];
  readonly startedAt: number[];
  readonly finishedAt: number[];
}

export interface FakeToolOptions {
  readonly name: string;
  /** 返回给模型的结果；给函数即可按调用次数变化。 */
  readonly reply?: ToolResult | ((call: number, input: unknown) => ToolResult) | undefined;
  /** 执行耗时（毫秒），用来观察并行与串行的时序差异。 */
  readonly delayMs?: number | undefined;
  /** 为真时 `execute` 抛异常，复现「工具自己写坏了」。 */
  readonly throws?: boolean | undefined;
}

export function fakeTool(options: FakeToolOptions): FakeTool {
  const inputs: unknown[] = [];
  const startedAt: number[] = [];
  const finishedAt: number[] = [];
  let calls = 0;

  return {
    name: options.name,
    description: `替身工具 ${options.name}`,
    inputSchema: ANY_SCHEMA,
    inputs,
    startedAt,
    finishedAt,
    async execute(input: unknown): Promise<ToolResult> {
      inputs.push(input);
      startedAt.push(Date.now());
      calls += 1;
      if (options.delayMs !== undefined) {
        await new Promise<void>((resolve) => setTimeout(resolve, options.delayMs));
      }
      finishedAt.push(Date.now());
      if (options.throws === true) {
        throw new Error(`${options.name} 炸了`);
      }
      const reply = options.reply ?? { ok: true, output: `${options.name} 完成` };
      return typeof reply === 'function' ? reply(calls, input) : reply;
    },
  };
}

/** 一个只会以指定失败码失败的工具。三类分流的用例全靠它。 */
export function failingTool(name: string, code: ToolErrorCode): FakeTool {
  return fakeTool({ name, reply: { ok: false, code, output: `${name} 失败（${code}）` } });
}

export interface LoopFixture {
  readonly log: SessionLog;
  readonly model: ModelClient;
  readonly transport: FakeTransport;
  readonly registry: ToposRegistry;
  /** 宿主可见事件的收集处。**循环与模型客户端共用它**，顺序即宿主看到的顺序。 */
  readonly events: AgentEvent[];
  readonly sink: (event: AgentEvent) => void;
  /** 真实的工具执行上下文：工作区在临时区里，对象库刻意放在工作区之外。 */
  readonly toolContext: ToolContext;
  readonly workspaceRoot: string;
  /** 日志里已落盘的全部会话事件。 */
  records(): Promise<readonly SessionEvent[]>;
  /** 日志里带某个 `code` 的记账留痕条数。 */
  noticeCount(code: string): Promise<number>;
  cleanup(): Promise<void>;
}

export interface FixtureOptions {
  readonly sessionId?: string;
  /** false 表示端点根本没有流式接口——每次调用都是一次降级事实。 */
  readonly streaming?: boolean;
  /**
   * 换掉那个吃**归一后分块**的假传输层。
   *
   * 给它，用例就能从**端点线上的字节**一路验到运行终态：形状归一、终止原因判定、
   * 入参解析全都由产品代码真的跑一遍，而不是从一份已经归一好的分块开始——
   * 后者恰恰会把「端点回了个我们不认识的值」这类缺陷整段跳过去。
   */
  readonly transport?: ModelTransport;
}

export async function makeLoopFixture(
  attempts: readonly ScriptedAttempt[],
  options: FixtureOptions = {},
): Promise<LoopFixture> {
  // mkdtemp 之后必须再 realpath：macOS 的 tmpdir 自身是软链，不解析的话
  // 工作区根与工具解析出来的路径差一个前缀，边界判定测的就不是边界了。
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-loop-')));
  const workspaceRoot = path.join(root, 'ws');
  fs.mkdirSync(workspaceRoot, { recursive: true });

  const log = openSessionLog({
    store: createLocalEventStore<SessionEvent>({ root: path.join(root, 'log') }),
    sessionId: options.sessionId ?? 'sess-loop',
  });
  const transport = createFakeTransport({
    attempts,
    ...(options.streaming === undefined ? {} : { streaming: options.streaming }),
  });
  const events: AgentEvent[] = [];
  const sink = (event: AgentEvent): void => {
    events.push(event);
  };
  const model = createModelClient({ transport: options.transport ?? transport, events: sink });

  const records = async (): Promise<readonly SessionEvent[]> =>
    (await log.records()).map((record) => record.value);

  return {
    log,
    model,
    transport,
    registry: createRegistry(),
    events,
    sink,
    workspaceRoot,
    toolContext: {
      blobs: createLocalBlobStore({ root: path.join(root, 'blobs') }),
      fs: createNodeWorkspaceFs(),
      ledger: createReadLedger(),
      policy: { mode: 'workspace-write', workspaceRoot },
      resolver: createNodePathResolver(),
    },
    records,
    async noticeCount(code: string): Promise<number> {
      return (await records()).filter(
        (event) => event.type === 'session.notice' && event.code === code,
      ).length;
    },
    cleanup: async () => {
      // 被中止的运行会在后台继续写几笔日志，清理与它赛跑；清不掉不该让用例变红。
      await rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    },
  };
}

/** 起始输入：一条用户消息。 */
export function userInput(text: string): readonly ModelVisibleEvent[] {
  return [{ type: 'user.message', text }];
}

/** 非流式响应（用于「端点没有流式接口」的降级用例）。 */
export function completion(text: string): ScriptedAttempt {
  return {
    response: { text, stopReason: 'end_turn', usage: USAGE },
  };
}
