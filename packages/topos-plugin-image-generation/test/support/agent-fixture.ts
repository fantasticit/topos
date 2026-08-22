/*
 * **core 的夹具的一份副本**（源头：`packages/topos-core/test/`，本包这一份照
 * `@topos/plugin-artifact/test/support/` 那一份裁剪）。
 *
 * 为什么是副本而不是引过去：core 的夹具用 `@/` 指自己的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合（运行时按别名换路径），
 * `tsc` 不能：类型检查里 `@/store` 会解析到本包，当场一堆"没有这个导出"。
 *
 * **代价如实说**：源头变了这份副本会漂移，而没有任何东西会报错——它甚至可能继续绿着，
 * 只是测的不再是生产里那条链。这是本仓已经记在账上的一笔债（`topos-pluggable-core`
 * 的「收口后新增的账」），本文件让它**又大了一号**：六个插件包各有一份，这是第七份。
 * 正确的收口是把这类夹具下沉成一个可发布的测试工具包。
 *
 * 裁剪掉的：非流式降级、截断、失败工具、遥测与退避采集。本包只要一条路——
 * **模型调一次工具，然后收尾**。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  beginRun,
  createAgent,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type Agent,
  type AgentConfig,
  type ProcessContext,
  type RunContext,
  type SessionContext,
  type WorkspaceContext,
} from '@core/composition/index';
import type { ConfinedArgv, SandboxSeam } from '@core/exec/index';
import type {
  ModelCallResponse,
  ModelStreamChunk,
  ModelTransport,
  ModelUsage,
  TransportRequest,
} from '@core/model/types';
import type { AgentEvent } from '@core/protocol/events';
import type { ModelVisibleEvent } from '@core/session/types';
import type { ProcessRunner, ProcessRunResult } from '@core/tools/ports';

const USAGE: ModelUsage = {
  inputTokens: 10,
  outputTokens: 4,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** 一次尝试里模型吐出来的东西。脚本用尽后重复最后一项。 */
export interface ScriptedAttempt {
  readonly chunks?: readonly ModelStreamChunk[];
  readonly response?: ModelCallResponse;
}

export interface ScriptedCall {
  readonly callId: string;
  readonly name: string;
  readonly input?: unknown;
}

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

/** 一次「调工具」的响应。 */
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

/** 起始输入：一条用户消息。 */
export function userInput(text: string): readonly ModelVisibleEvent[] {
  return [{ type: 'user.message', text }];
}

export interface FakeTransport extends ModelTransport {
  readonly requests: readonly TransportRequest[];
}

/** 不联网的传输层：按脚本吐分块，脚本用尽后重复最后一项。 */
function createFakeTransport(attempts: readonly ScriptedAttempt[]): FakeTransport {
  const requests: TransportRequest[] = [];
  let cursor = 0;
  return {
    id: 'fake',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      const attempt = attempts[Math.min(cursor, attempts.length - 1)] ?? {};
      cursor += 1;
      for (const chunk of attempt.chunks ?? []) {
        yield chunk;
      }
    },
  };
}

/** 只报告事实的假沙箱：真沙箱要起进程，且各平台行为不同。 */
function fakeSandbox(): SandboxSeam {
  return {
    confine(argv: readonly string[]): ConfinedArgv {
      return {
        backend: 'fake',
        argv: ['fake-confine', ...argv],
        enforcement: 'full',
        denialSignatures: ['Operation not permitted'],
        runnerFailureRules: [],
      };
    },
  };
}

function fakeRunner(): ProcessRunner {
  return {
    async run(): Promise<ProcessRunResult> {
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, outputTruncated: false };
    },
  };
}

export interface AgentFixture {
  readonly run: RunContext;
  /** 宿主可见事件，按到达顺序。组合根递给 `AgentConfig.events` 的就是它。 */
  readonly events: readonly AgentEvent[];
  /** 工作区根（沙箱边界）。 */
  readonly workspaceRoot: string;
  /** 读回工作区里的一个文件；不存在即 `undefined`。 */
  read(relative: string): Uint8Array | undefined;
  agent(config: Partial<AgentConfig>): Agent;
  cleanup(): Promise<void>;
}

/**
 * **从组合根装起**，四层作用域一个不落：`createProcessContext → openWorkspaceContext →
 * openSessionContext → beginRun → createAgent`。
 *
 * 三处替身，各有理由：沙箱接缝、子进程运行器（都要起进程且各平台行为不同）、
 * 传输层（不联网）。**其余一律用真的**：真目录、真日志、真提示词装配、真边界解析
 * ——它们正是接线容易错的地方。
 */
export async function makeAgentFixture(
  attempts: readonly ScriptedAttempt[],
): Promise<AgentFixture> {
  // mkdtemp 之后必须 realpath：macOS 的 tmpdir 本身是软链，不解析的话工作区根
  // 与工具解析出来的路径差一个前缀，边界判定测的就不是边界了。
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-vision-e2e-')));
  const events: AgentEvent[] = [];
  const runtime: ProcessContext = createProcessContext({
    home,
    sandbox: fakeSandbox(),
    runner: fakeRunner(),
    searchRunner: fakeRunner(),
    transport: createFakeTransport(attempts),
  });
  const workspace: WorkspaceContext = await openWorkspaceContext(runtime, {
    userId: 'u1',
    workspaceId: 'w1',
  });
  const session: SessionContext = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });

  return {
    run,
    events,
    workspaceRoot: workspace.scope.root,
    read(relative) {
      const at = path.join(workspace.scope.root, relative);
      return fs.existsSync(at) ? new Uint8Array(fs.readFileSync(at)) : undefined;
    },
    agent(config: Partial<AgentConfig>): Agent {
      return createAgent(run, {
        modelName: 'topos-test-model',
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        events: (event) => events.push(event),
        // 退避基数归零 + 假睡眠：单测里绝不真的等，否则这条用例的成败取决于运气。
        retry: { baseDelayMs: 0, sleep: async () => {} },
        ...config,
      });
    },
    async cleanup(): Promise<void> {
      run.dispose();
      workspace.dispose();
      runtime.dispose();
      await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    },
  };
}
