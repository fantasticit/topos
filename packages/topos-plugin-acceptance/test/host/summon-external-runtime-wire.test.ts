/**
 * **召唤一位外部运行方式的自建 Agent 之后，活真的跑在那个运行时上**（C8-4 Wire：真宿主 +
 * 真团队插件 + 真外部 Agent 插件，自宿主 `summon-external-runtime.test.ts` 迁入）。
 *
 * 链路：`summon.select` → 平台召唤改选 `transition` → 团队插件（召唤目录的提供方）按档案的运行方式
 * 经成员运行时槽找到外部 Agent 插件 → `adoptSession` 绑定会话 → 此后每一句由外部 Agent 插件的
 * 会话输入认领。宿主一个字都不认识外部运行时。
 *
 * 判据落在「那个命令行收到了什么」与「主模型一次都没被调用」两头：只判前者，一份两边都跑的实现
 * 也能过；只判后者，一份什么都不跑的实现也能过。措辞不进断言。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type {
  ModelStreamChunk,
  ModelTransport,
  TransportRequest,
  WorkspaceContext,
} from '@topos/core';
import {
  readExternalBinding,
  readExternalConfig,
  removeExternalProfile,
} from '@topos/plugin-external-agent';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { dispatchControl } from '@/control.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { isHostError } from '@/errors.js';
import { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { summonFactsOf } from '@/run-wiring-summon.js';
import type { WiringInput } from '@/run-wiring-types.js';
import { readSessionSummon, writeSessionSummon } from '@/session-summon.js';
import { mixedSupervisor, promptBody } from '../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../fixtures/external-poll.js';
import { SAMPLE_PROFILE } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const PROVIDER = '@topos/plugin-team';
const INSTRUCTIONS = '你是砚舟：只改动被点名的文件，改完逐条列出动过的行。';
const USER_TEXT = '把这次接口变更过一遍';

const EXTERNAL_PROFILE = {
  id: 'ws-cli-reviewer',
  displayName: '接口契约审阅者',
  description: '审阅接口契约与变更影响面',
  instructions: INSTRUCTIONS,
  expert: 'cli-contract-reviewer',
  tools: [],
  runtime: { kind: 'local-cli', provider: 'claude', command: 'claude' },
};
const CODEX_PROFILE = {
  ...EXTERNAL_PROFILE,
  id: 'ws-codex-reviewer',
  expert: 'codex-contract-reviewer',
  instructions: '你是另一位审阅者，只检查实现边界。',
  runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
};
const TOPOS_PROFILE = {
  ...EXTERNAL_PROFILE,
  id: 'ws-topos-reviewer',
  expert: 'topos-contract-reviewer',
  runtime: { kind: 'topos' },
};
const REMOTE_PROFILE = {
  ...EXTERNAL_PROFILE,
  id: 'ws-remote-reviewer',
  expert: 'remote-contract-reviewer',
  runtime: { kind: 'a2a', agentCardUrl: 'http://127.0.0.1:9/.well-known/agent.json' },
};

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-external-agent',
      '@topos/plugin-subagent',
      '@topos/plugin-team',
      '@topos/plugin-work',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

async function writeProfile(
  workspace: WorkspaceContext,
  profile: Record<string, unknown>,
): Promise<void> {
  const dir = path.join(workspace.scope.paths.dir, 'agents');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${String(profile.id)}.json`), JSON.stringify(profile));
}

/** 主模型那一侧的记账：会话交给外部运行时之后它该一条都不涨。 */
function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'summon-external-runtime',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

interface Rig {
  readonly host: ToposHost;
  readonly workspace: WorkspaceContext;
  readonly prompts: readonly string[];
  readonly requests: readonly TransportRequest[];
  call(method: string, params: Record<string, unknown>): Promise<unknown>;
  binding(): ReturnType<typeof readExternalBinding>;
  authorize(): Promise<void>;
}

let nextId = 0;

async function withRig(run: (rig: Rig) => Promise<void>, holdFirst = false): Promise<void> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-summon-runtime-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), holdFirst);
  const transport = recordingTransport();
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    transport,
    processSupervisor: fixture.supervisor,
    pluginContributions: plugins.host.registry,
  });
  installPluginCatalog(host, plugins.host.catalog);
  try {
    await host.upsertModel(SAMPLE_PROFILE, 'secret-key');
    await host.selectModel('p1');
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    await host.createSession('s1', 'w1');
    await run({
      host,
      workspace: await host.workspaceOf('w1'),
      prompts: fixture.prompts,
      requests: transport.requests,
      call: (method, params) => {
        nextId += 1;
        return dispatchControl(host, { jsonrpc: '2.0', id: nextId, method, params });
      },
      binding: () =>
        readExternalBinding(host.process.docs, 's1', { userId: host.userId, workspaceId: 'w1' }),
      async authorize() {
        await pollExternal(() => host.requests.list('s1').length).toBe(1);
        host.requests.answer('s1', host.requests.list('s1')[0]!.id, {
          type: 'input',
          outcome: 'answered',
          choiceId: 'authorize-task',
        });
      },
    });
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    // 「取消召唤要把在飞那条掐掉」那条留着一条任务日志的最后一次落盘：给删除留重试余地。
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

const selectParams = (id: string) => ({
  workspaceId: 'w1',
  sessionId: 's1',
  provider: PROVIDER,
  id,
});

/** 领域码在 `data.code`，`error.code` 是 JSON-RPC 的数字码。 */
function failureOf(reply: unknown): { code?: string; message?: string } {
  const error = (reply as { error?: { message?: string; data?: { code?: string } } }).error;
  return {
    ...(error?.data?.code === undefined ? {} : { code: error.data.code }),
    ...(error?.message === undefined ? {} : { message: error.message }),
  };
}

function wiringInputOf(host: ToposHost, workspace: WorkspaceContext): WiringInput {
  return { host, workspace, sessionId: 's1' } as unknown as WiringInput;
}

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('召唤外部运行方式的自建 Agent：交给外部 Agent 插件执行', () => {
  it('这一句跑在那个命令行上、带着它的行为指令，而主模型一次都没被调用', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);

      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      await rig.host.submit('s1', USER_TEXT, 'read-only');
      await rig.authorize();
      await pollExternal(() => rig.prompts.length).toBe(1);

      const prompt = promptBody(rig.prompts[0]!);
      expect(prompt).toContain(INSTRUCTIONS);
      expect(prompt).toContain(USER_TEXT);
      expect(prompt.indexOf(INSTRUCTIONS)).toBeLessThan(prompt.indexOf(USER_TEXT));
      expect(rig.requests).toHaveLength(0);
    });
  });

  it('绑定会话里的文件引用形成交付副本，外部运行时不收到内部 mention 文法', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      const source = path.join(rig.workspace.scope.root, 'uploads', 'input.txt');
      await mkdir(path.dirname(source), { recursive: true });
      await writeFile(source, 'BOUND_REFERENCE_CONTENT');
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));

      await rig.host.submit('s1', '参考 @file{uploads/input.txt|input.txt} 完成检查', 'read-only');
      await rig.authorize();
      await pollExternal(() => rig.prompts.length).toBe(1);

      const prompt = promptBody(rig.prompts[0]!);
      expect(prompt).not.toContain('@file{');
      const match = /"path":("(?:[^"\\]|\\.)*")/u.exec(prompt);
      expect(match).not.toBeNull();
      expect(await readFile(JSON.parse(match![1]!) as string, 'utf8')).toBe(
        'BOUND_REFERENCE_CONTENT',
      );
    });
  });

  it('绑的是「Agent 运行时」那一档里的那一条；取消召唤之后解绑', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      const bound = await rig.binding();

      await rig.call('summon.clear', { workspaceId: 'w1', sessionId: 's1' });

      expect(bound?.agent).toBe('claude');
      expect(bound?.instructions).toBe(INSTRUCTIONS);
      expect(bound?.project).toBe(rig.workspace.scope.root);
      expect(await rig.binding()).toBeUndefined();
    });
  });

  it('取消召唤之后下一句回到主模型', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      await rig.host.submit('s1', USER_TEXT, 'read-only');
      await rig.authorize();
      await pollExternal(() => rig.prompts.length).toBe(1);
      await pollExternal(() => rig.host.sessions.require('s1').phase).toBe('idle');

      await rig.call('summon.clear', { workspaceId: 'w1', sessionId: 's1' });
      await rig.host.submit('s1', '换回主模型', 'read-only');

      await pollExternal(() => rig.requests.length).toBe(1);
      expect(rig.prompts).toHaveLength(1);
    });
  });

  it('重复召唤同一位时不动那条绑定，外部会话的续接不被清掉', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      await rig.host.submit('s1', USER_TEXT, 'read-only');
      await rig.authorize();
      await pollExternal(async () => (await rig.binding())?.taskId).toBeTypeOf('string');
      const before = await rig.binding();

      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));

      expect((await rig.binding())?.taskId).toBe(before?.taskId);
    });
  });

  it('同一会话并发选择两位时，最终召唤状态与外部绑定属于同一位', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await writeProfile(rig.workspace, CODEX_PROFILE);

      const outcomes = await Promise.all([
        rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id)),
        rig.call('summon.select', selectParams(CODEX_PROFILE.id)),
      ]);
      const summoned = await readSessionSummon(rig.workspace, 's1');
      const binding = await rig.binding();

      expect(outcomes.map(failureOf)).toEqual([{}, {}]);
      expect(binding?.summoned).toBe(summoned?.id);
      expect(binding?.agent).toBe(summoned?.id === CODEX_PROFILE.id ? 'codex' : 'claude');
    });
  });

  it('切换绑定的 clear 与 bind 之间收到输入时等待转换，不会落到主模型', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await writeProfile(rig.workspace, CODEX_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      const docs = rig.host.process.docs as typeof rig.host.process.docs & {
        runExclusive: NonNullable<(typeof rig.host.process.docs)['runExclusive']>;
        delete(key: string): Promise<boolean>;
      };
      const originalExclusive = docs.runExclusive.bind(docs);
      const originalDelete = docs.delete.bind(docs);
      const cleared = barrier();
      const continueBinding = barrier();
      const routeWaiting = barrier();
      let submissionLocks = 0;
      docs.runExclusive = (key, task) => {
        if (key.includes('/submissions/')) {
          submissionLocks += 1;
          if (submissionLocks === 2) {
            routeWaiting.release();
          }
        }
        return originalExclusive(key, task);
      };
      docs.delete = async (key) => {
        const removed = await originalDelete(key);
        if (key.includes('/sessions/') && key.endsWith('/k-s1.json')) {
          cleared.release();
          await continueBinding.promise;
        }
        return removed;
      };

      const selecting = rig.call('summon.select', selectParams(CODEX_PROFILE.id));
      await cleared.promise;
      const submitting = rig.host.submit('s1', USER_TEXT, 'read-only');
      await routeWaiting.promise;

      expect(rig.requests).toHaveLength(0);
      continueBinding.release();
      await selecting;
      await submitting;
      await pollExternal(() => rig.host.requests.list('s1').length).toBe(1);
      expect(rig.requests).toHaveLength(0);
    });
  });

  it('档案在锁外预检查后被移除时，转换锁内重新校验并拒绝悬空引用', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      const docs = rig.host.process.docs as typeof rig.host.process.docs & {
        runExclusive: NonNullable<(typeof rig.host.process.docs)['runExclusive']>;
      };
      const originalExclusive = docs.runExclusive.bind(docs);
      const entered = barrier();
      const proceed = barrier();
      docs.runExclusive = (key, task) => {
        if (key.startsWith('summon-transitions/')) {
          entered.release();
          return proceed.promise.then(() => originalExclusive(key, task));
        }
        return originalExclusive(key, task);
      };

      const selecting = rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      await entered.promise;
      await rm(path.join(rig.workspace.scope.paths.dir, 'agents', `${EXTERNAL_PROFILE.id}.json`));
      proceed.release();

      expect(failureOf(await selecting).code).toBe('SUMMON_NOT_FOUND');
      expect(await readSessionSummon(rig.workspace, 's1')).toBeUndefined();
      expect(await rig.binding()).toBeUndefined();
    });
  });

  it('召唤状态写入失败时恢复旧绑定，不留下半次转换', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await writeProfile(rig.workspace, CODEX_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      const docs = rig.host.process.docs as typeof rig.host.process.docs & {
        write(key: string, value: string): Promise<void>;
      };
      const originalWrite = docs.write.bind(docs);
      let rejected = false;
      docs.write = async (key, value) => {
        if (
          !rejected &&
          key.endsWith(path.join('s1', 'summon.json')) &&
          value.includes(CODEX_PROFILE.id)
        ) {
          rejected = true;
          throw new Error('故障注入：状态写入失败');
        }
        await originalWrite(key, value);
      };

      const reply = await rig.call('summon.select', selectParams(CODEX_PROFILE.id));

      expect(failureOf(reply).message).toContain('状态写入失败');
      expect((await readSessionSummon(rig.workspace, 's1'))?.id).toBe(EXTERNAL_PROFILE.id);
      expect(await rig.binding()).toMatchObject({ summoned: EXTERNAL_PROFILE.id, agent: 'claude' });
    });
  });

  it('取消召唤时把在飞的那条外部任务一起掐掉', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, CODEX_PROFILE);
      await rig.call('summon.select', selectParams(CODEX_PROFILE.id));
      await rig.host.submit('s1', USER_TEXT, 'read-only');
      await rig.authorize();
      const runtime = externalRuntimeFor(rig.host);
      await pollExternal(async () => (await runtime.listTasks('s1'))[0]?.status).toBe('running');

      await rig.call('summon.clear', { workspaceId: 'w1', sessionId: 's1' });

      await pollExternal(async () => (await runtime.listTasks('s1'))[0]?.status).toBe('cancelled');
    }, true);
  });

  it('换成内置运行方式的那一位：解绑，由主模型带着人格作答', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await writeProfile(rig.workspace, TOPOS_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));

      await rig.call('summon.select', selectParams(TOPOS_PROFILE.id));
      const facts = await summonFactsOf(wiringInputOf(rig.host, rig.workspace), []);

      expect(await rig.binding()).toBeUndefined();
      expect(facts.persona?.body).toBe(INSTRUCTIONS);
    });
  });
});

describe('召唤外部运行方式的自建 Agent：召唤不动时明确拒绝，一个字都不落盘', () => {
  it('外部 Agent 插件停用时拒绝召唤，而不是安静地交主模型', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await writeDisabledCapabilities(rig.host.process.docs, new Set(['external-agent']));

      const reply = await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));

      expect(failureOf(reply).code).toBe('SUMMON_NEEDS_CAPABILITY');
      expect(failureOf(reply).message).toContain(EXTERNAL_PROFILE.displayName);
      expect(await readSessionSummon(rig.workspace, 's1')).toBeUndefined();
      expect(await rig.binding()).toBeUndefined();
    });
  });

  it('召唤之后外部 Agent 插件被停用：下一句不交主模型', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      await writeDisabledCapabilities(rig.host.process.docs, new Set(['external-agent']));

      const outcome = await rig.host.submit('s1', USER_TEXT, 'read-only').then(
        () => undefined,
        (error: unknown) => error,
      );
      await pollExternal(() => rig.host.sessions.require('s1').phase).toBe('idle');

      expect((outcome as { code?: string } | undefined)?.code).toBe('SUMMON_NOT_ROUTED');
      expect(rig.requests).toHaveLength(0);
      expect(rig.prompts).toHaveLength(0);
    });
  });

  it('召唤之后召唤提供方被停用：平台取消召唤并收回外部绑定，下一句按无召唤交主模型', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      expect(await rig.binding()).toMatchObject({ summoned: EXTERNAL_PROFILE.id });
      // 停用发生在宿主不在场时（只改了偏好）：下一次提交前平台补做取消。
      await writeDisabledCapabilities(rig.host.process.docs, new Set(['team']));

      await rig.host.submit('s1', USER_TEXT, 'read-only');
      await pollExternal(() => rig.requests.length).toBe(1);

      expect(rig.prompts).toHaveLength(0);
      expect(await rig.binding()).toBeUndefined();
      expect(await readSessionSummon(rig.workspace, 's1')).toBeUndefined();
    });
  });

  it('那一档里没有可用的运行时时当场拒', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      for (const profile of (await readExternalConfig(rig.host.process.docs)).profiles) {
        await removeExternalProfile(rig.host.process.docs, profile.id);
      }

      const reply = await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));

      expect(failureOf(reply).code).toBe('SUMMON_RUNTIME_UNAVAILABLE');
      expect(failureOf(reply).message).toContain(EXTERNAL_PROFILE.displayName);
      expect(await readSessionSummon(rig.workspace, 's1')).toBeUndefined();
      expect(await rig.binding()).toBeUndefined();
    });
  });

  it('远程 Agent 服务今天召唤不进对话，如实拒', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, REMOTE_PROFILE);

      const reply = await rig.call('summon.select', selectParams(REMOTE_PROFILE.id));

      expect(failureOf(reply).code).toBe('SUMMON_RUNTIME_UNSUPPORTED');
      expect(await readSessionSummon(rig.workspace, 's1')).toBeUndefined();
    });
  });

  it('没接上运行时就走到装配时，拒而不是拼一份让主模型顶替的人格', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      // 绕开 `summon.select`，直接落一条旧会话那样的召唤记录。
      await writeSessionSummon(rig.workspace, 's1', {
        provider: PROVIDER,
        id: EXTERNAL_PROFILE.id,
      });

      const failure = await summonFactsOf(wiringInputOf(rig.host, rig.workspace), []).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(isHostError(failure)).toBe(true);
      expect((failure as { code?: string }).code).toBe('SUMMON_NOT_ROUTED');
      expect(String((failure as Error).message)).toContain(EXTERNAL_PROFILE.displayName);
    });
  });
});
