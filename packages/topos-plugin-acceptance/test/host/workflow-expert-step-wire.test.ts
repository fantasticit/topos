/**
 * **流程里 `[专家:x]` 那一步，推进之后真的派出了专家、结论真的回来了。**
 *
 * 此前这一格是空的：实例化把该步指派给子代理信封，而子代理插件为这个派发键登记的
 * 执行体一被调用就抛错，于是推进到进行中之后那一项被派发层回滚成 `failed`，从来没有
 * 一位专家被派出。每一环（实例化、派发层、执行体、账本）都有自己的单测，但单测证明
 * 不了它们在真机上接上了——判据因此落在**真的跑一轮之后**：树上那一步落成 `done`，
 * 而专家的结论出现在主会话随后发给模型的请求里。
 */
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import {
  applyWorkOperation,
  createWorkStore,
  workRootOf,
  type WorkStore,
} from '@topos/plugin-work';
import { SUBAGENT_DISPATCH_CHOICES, subagentParamsOf } from '@topos/plugin-subagent';
import { WORKFLOW_FILE_NAME, workflowRootOf } from '@topos/plugin-workflow/node';

import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'workflow-expert-step';
const USER_TEXT = '按评审流程走一遍';
/** 预制包里一位派得动的专家。 */
const EXPERT = 'requirement-analyst';
const STEP_TITLE = '审一遍结算模块的退款路径';
const CONCLUSION = '退款路径有一处重复扣款。';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const WORKFLOW = [
  '---',
  'name: review',
  'description: 评审一个模块',
  '---',
  '',
  `# ${STEP_TITLE} [专家:${EXPERT}]`,
  '',
].join('\n');

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-subagent', '@topos/plugin-work', '@topos/plugin-workflow']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function openWorkTree(workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>): WorkStore {
  const events = workspace.process.storage.createEventStore(workRootOf(workspace.scope.dir));
  return createWorkStore({
    session: { sessionId: SESSION_ID, streamId: `session-${SESSION_ID}`, store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
}

function call(name: string, input: unknown, id: string): readonly ModelStreamChunk[] {
  return [
    { type: 'tool_call_start', callId: id, name },
    { type: 'tool_call_input_delta', callId: id, partialJson: JSON.stringify(input) },
    { type: 'tool_call_end', callId: id },
    { type: 'stop', reason: 'tool_use' },
  ];
}

/**
 * 主会话：建流程 → 推进那一步 → 等专家 → 收尾。子会话（看不到用户那句话）交回结论。
 *
 * 推进那一步要它的标识：模型从注入的工作项视图里读到它，这里由替身直接读同一棵树。
 */
function createTransport(tree: () => WorkStore): ModelTransport & {
  readonly parentRequests: TransportRequest[];
} {
  const parentRequests: TransportRequest[] = [];
  let turn = 0;
  return {
    id: 'workflow-expert-step',
    parentRequests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: `m${String(Math.random())}` };
      if (!JSON.stringify(request.messages).includes(USER_TEXT)) {
        yield { type: 'text_delta', text: CONCLUSION };
        yield { type: 'stop', reason: 'end_turn' };
        yield { type: 'usage', usage: USAGE };
        return;
      }
      parentRequests.push(request);
      const current = turn;
      turn += 1;
      if (current === 0) {
        yield* call('workflow_start', { name: 'review' }, 'start');
      } else if (current === 1) {
        const step = (await tree().load()).find(
          (one) => subagentParamsOf(one.assignee)?.expert === EXPERT,
        );
        yield* call('work_update', { id: step?.id ?? 'missing', status: 'in_progress' }, 'push');
      } else if (current === 2) {
        yield* call('subagent_wait', {}, 'wait');
      } else {
        yield { type: 'text_delta', text: '流程走完了' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 跑到主会话空闲；派发前的确认题一律答「开始执行」。 */
async function runToIdle(host: ToposHost): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let running = false;
    const listener = (envelope: AgentEnvelope): void => {
      const frame = (envelope.type === 'frame' ? envelope.frame : undefined) as
        { kind?: string; id?: string } | undefined;
      if (frame?.kind === 'request' && frame.id !== undefined) {
        const requestId = frame.id;
        queueMicrotask(() => {
          host.answerRequest(SESSION_ID, requestId, {
            type: 'input',
            outcome: 'answered',
            choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
          });
        });
      }
      if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
        return;
      }
      if (envelope.phase === 'running') {
        running = true;
      } else if (running && envelope.phase === 'idle') {
        stop();
        resolve();
      } else if (running && envelope.phase === 'error') {
        stop();
        reject(new Error('流程专家步骤纵切运行失败。'));
      }
    };
    const stop = host.onEnvelope(listener);
    host.attach(listener, SESSION_ID);
    void host.submit(SESSION_ID, USER_TEXT, 'workspace-write');
  });
}

describe('流程里的专家步骤在真机上真的派出并回填', () => {
  it('推进到进行中 → 专家被派出 → 那一步完成、结论回到主会话', async () => {
    let tree: WorkStore | undefined;
    const transport = createTransport(() => {
      if (tree === undefined) {
        throw new Error('工作项树还没打开');
      }
      return tree;
    });
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        const workspace = await host.workspaceOf('w1');
        await workspace.process.docs.write(
          path.join(workflowRootOf(workspace.scope.dir), 'review', WORKFLOW_FILE_NAME),
          WORKFLOW,
        );
        tree = openWorkTree(workspace);
        await host.createSession(SESSION_ID, 'w1');

        await runToIdle(host);

        const step = (await tree.load()).find(
          (one) => subagentParamsOf(one.assignee)?.expert === EXPERT,
        );
        expect(
          step?.status,
          `该步收尾状态是 ${String(step?.status)}；原因 ${step?.terminalReason ?? '(无)'}`,
        ).toBe('done');
        const delivered = transport.parentRequests
          .slice(3)
          .some((request) => JSON.stringify(request.messages).includes(CONCLUSION));
        expect(delivered).toBe(true);
      },
      {
        transport,
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );
  }, 60_000);
});
