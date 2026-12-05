/**
 * S4 接线：会话输入认领的一句 → 任务执行按任务与轮次向会话输入取工具端口 → 带进这一轮
 * （`ProviderTurn.tools`）→ 适配器在 `run` 里列出并调用 → 平台会话控制端口上的工具访问收到调用。
 *
 * 组合根不给会话输入（命令行）时这一轮没有端口。两款真实适配器的传输不在本片，这里用假适配器。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PluginSessionEngineSelection } from '@topos/plugin-contract';
import type {
  PluginSessionAnswer,
  PluginSessionControl,
  PluginSessionInputContext,
  PluginSessionRef,
  PluginSessionToolDescriptor,
} from '@topos/plugin-node-api';

import { createDirectSubmitter } from '@/direct.js';
import type { ProviderAdapter, ProviderToolResult, ProviderTurn } from '@/ports.js';
import { createExternalManager } from '@/task-manager.js';
import type { ExternalTask } from '@/task-types.js';
import { toolRowId } from '@/tool-activity.js';
import type { ExternalHostFacade } from '@/node/host-runtime.js';
import { createExternalSessionInputs, withSessionInputs } from '@/node/session-input/index.js';

import { fakeToolAccess, fakeToolsEntry } from '@test/fixtures/engine/fake-tool-access.js';
import { managerFixture } from '@test/manager-fixture.js';
import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

const SESSION: PluginSessionRef = { sessionId: 'parent', workspaceId: 'workspace' };
const CODEX: PluginSessionEngineSelection = {
  engineId: 'codex',
  ref: 'codex:gpt-test',
  permission: 'ask-outside',
};
const DESCRIPTORS: readonly PluginSessionToolDescriptor[] = [
  {
    name: 'page_open',
    description: '打开一个页面',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
  },
];

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

interface Observed {
  readonly turn: ProviderTurn;
  readonly descriptors?: readonly PluginSessionToolDescriptor[];
  readonly result?: ProviderToolResult;
}

async function rig(options: { sessionInputs: boolean }) {
  const fixture = await ownerSessionFixture('engine-tools-wire');
  const docs = fixture.owner.workspace.process.docs;
  const access = fakeToolAccess(DESCRIPTORS);
  const entry = fakeToolsEntry(access);
  const owned = new Set<string>();
  /** 平台收回认领之后会话由平台占着，插件接管不回来。 */
  let revoked = false;
  const control: PluginSessionControl = {
    adopt: (session) => {
      if (revoked) {
        throw new Error('会话已被平台占用');
      }
      owned.add(session.sessionId);
    },
    owns: (session) => owned.has(session.sessionId),
    setPhase: () => undefined,
    // 首句的引擎授权卡：本用例一律同意。
    ask: async (): Promise<PluginSessionAnswer> => ({
      outcome: 'answered',
      choiceId: 'authorize-task',
    }),
    askPermission: async () => {
      throw new Error('本用例不申请权限');
    },
    tools: entry.tools,
    onStop: () => () => undefined,
    publishQueue: () => undefined,
    settled: async (session) => void owned.delete(session.sessionId),
  };
  const observed: Observed[] = [];
  // 假适配器：有端口就列出工具并调用一件，把结果带回用例。
  const adapter: ProviderAdapter = {
    async run(turn) {
      if (turn.tools === undefined) {
        observed.push({ turn });
        return { status: 'completed', sessionId: 'native-1' };
      }
      const descriptors = await turn.tools.descriptors();
      const result = await turn.tools.invoke(
        'page_open',
        { url: 'http://127.0.0.1:8080/' },
        { callId: 'native-call-1', signal: turn.signal },
      );
      observed.push({ turn, descriptors, result });
      return { status: 'completed', sessionId: 'native-1' };
    },
  };
  // 运行时门面晚于会话输入创建（两者互相引用，生产也是按需取）。
  const late: { runtime?: ExternalHostFacade } = {};
  const inputs = createExternalSessionInputs({
    userId: 'local',
    docs,
    control,
    files: undefined,
    runtime: () => late.runtime!,
  });
  // 与生产同一处拼接（`withSessionInputs`）：有会话输入才把工具端口接进任务执行。
  const wired = withSessionInputs(
    {} as Parameters<typeof withSessionInputs>[0],
    options.sessionInputs ? inputs : undefined,
  );
  const base = managerFixture();
  const manager = createExternalManager({
    ...base.options,
    docs,
    adapters: { codex: adapter, claude: adapter },
    notify: wired.notify,
    ...(wired.toolsFor === undefined ? {} : { toolsFor: wired.toolsFor }),
  });
  base.connect(manager.executor);
  const submitter = createDirectSubmitter(manager);
  const submitted: Promise<ExternalTask>[] = [];
  late.runtime = {
    ready: Promise.resolve(),
    openSession: async () => fixture.owner,
    listTasks: async () => [],
    submit: (...args: Parameters<typeof submitter>) => {
      const task = submitter(...args);
      submitted.push(task);
      return task;
    },
  } as unknown as ExternalHostFacade;
  cleanup = async () => {
    await manager.dispose();
    await fixture.close();
  };

  /** 平台对一句输入做的事：问认领 → 记下认领 → 确认送出。 */
  const say = async (id: string, preapproved: boolean) => {
    const claim = await inputs.claim({
      session: SESSION,
      input: { id, text: '打开页面', at: 1, preapproved, engine: CODEX },
      fromQueue: false,
      phase: 'idle',
      backlog: false,
      turn: { runId: `run-${id}` },
      transformInput: async (value: string) => value,
    } satisfies PluginSessionInputContext);
    if (claim.kind !== 'claimed') {
      throw new Error(`这一句没有被认领：${claim.kind}`);
    }
    control.adopt(SESSION);
    claim.start();
    const index = submitted.length - 1;
    return async () => {
      const task = await submitted[index]!;
      await manager.wait(task.id, SESSION.sessionId);
      return manager.repository.get(task.id, SESSION.sessionId, SESSION.workspaceId);
    };
  };
  /** 平台在这一轮途中收回认领（例如用户在别处接管了会话）。 */
  const revoke = () => {
    revoked = true;
    owned.delete(SESSION.sessionId);
  };
  return { access, entry, observed, say, control, revoke, toolsFor: wired.toolsFor };
}

describe('会话工具端口从认领贯穿到平台', () => {
  it('认领的引擎会话：适配器列出的工具即平台清单，调用到达平台，调用标识是这一轮的工具行标识', async () => {
    const { access, entry, observed, say } = await rig({ sessionInputs: true });
    const settled = await say('i1', false);
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    expect(access.calls[0]).toMatchObject({
      name: 'page_open',
      input: { url: 'http://127.0.0.1:8080/' },
    });
    access.calls[0]!.settle('ok', '页面已打开');
    const task = await settled();

    expect(observed).toHaveLength(1);
    expect(observed[0]!.descriptors).toEqual(DESCRIPTORS);
    expect(observed[0]!.result).toEqual({
      content: [{ type: 'text', text: '页面已打开' }],
      isError: false,
    });
    expect(entry.requests).toHaveLength(1);
    expect(entry.requests[0]).toMatchObject({
      session: SESSION,
      options: { sandboxMode: 'workspace-write', unattended: false },
    });
    const turn = task.turns!.at(-1)!.id;
    expect(access.calls[0]!.callId).toBe(toolRowId(turn, 'native-call-1'));
  });

  it('下一句带着无人值守的预先批准：重新向平台取端口，并如实告诉平台', async () => {
    const { access, entry, say } = await rig({ sessionInputs: true });
    const first = await say('i1', false);
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    access.calls[0]!.settle('ok');
    await first();

    const second = await say('i2', true);
    await vi.waitFor(() => expect(access.calls).toHaveLength(2));
    access.calls[1]!.settle('rejected');
    await second();
    expect(entry.requests.map((request) => request.options.unattended)).toEqual([false, true]);
  });

  it('这一轮交还平台之后不留着它的值守记录：之后不经认领再取端口，按无人值守', async () => {
    const { access, entry, say, control, toolsFor } = await rig({ sessionInputs: true });
    const settled = await say('i1', false);
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    access.calls[0]!.settle('ok');
    const task = await settled();
    await vi.waitFor(() => expect(control.owns(SESSION)).toBe(false));

    // 没有新的认领（例如续跑）：上一轮「有人值守」的那一格不该还在。
    toolsFor!(task, 'later-turn');
    expect(entry.requests.map((request) => request.options.unattended)).toEqual([false, true]);
  });

  it('平台在这一轮途中收回了认领：这一轮收场时同样不留着它的值守记录', async () => {
    const { access, entry, say, control, revoke, toolsFor } = await rig({ sessionInputs: true });
    const settled = await say('i1', false);
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    revoke();
    access.calls[0]!.settle('ok');
    const task = await settled();
    expect(task.status).toBe('completed');
    expect(control.owns(SESSION)).toBe(false);

    toolsFor!(task, 'later-turn');
    expect(entry.requests.map((request) => request.options.unattended)).toEqual([false, true]);
  });

  it('组合根没有会话输入（命令行）：这一轮没有工具端口，也不向平台取', async () => {
    const { entry, observed, say } = await rig({ sessionInputs: false });
    const settled = await say('i1', false);
    await settled();
    expect(observed).toHaveLength(1);
    expect(observed[0]!.turn).not.toHaveProperty('tools');
    expect(entry.requests).toEqual([]);
  });
});
