/**
 * **召唤一位外部运行方式的自建 Agent 之后，活真的跑在那个运行时上。**
 *
 * ## 这一条推翻的是 D10
 *
 * `topos-agent-identity` 的 D10 原本让外部运行方式的自建档案"也照拼人格"，代价写在
 * 它的已知口子里：**只有 `instructions` 当人格用，运行方式本身不生效**。用户那句原话
 * 是判据——「外部 agent，我只需要它能按照给定指令运行完成任务即可，**任务必须是由指定
 * 的 agent 运行时完成**」。
 *
 * ## 判据为什么落在「那个命令行收到了什么」上
 *
 * 只断言「盘上有一条绑定」是不够的：一份把绑定写好、却没有任何人读它的实现照样能过，
 * 而那正是本仓明写的那一类事故（有实现、有用例、有导出，全仓零调用者）。因此第一条
 * 用例把假 `claude` 架在进程监督器上（`mixedSupervisor`），两头都判：
 *
 *  - **那个命令行真的收到了这一句**，且它前面带着这位 Agent 的行为指令；
 *  - **主模型一次都没被调用**——它正是"顶着人设作答"那条错路的唯一出口。
 *
 * 少任何一头都盖不住那条错路：只判前者，一份两边都跑的实现也能过；只判后者，
 * 一份什么都不跑的实现也能过。
 *
 * ## 措辞不进断言
 *
 * 拒绝那几句要满足 `rules/user-facing-copy.md` 的三段式，但用例**不许断具体文案**
 * （`topos/no-presentation-assertion`）。守得住的是结构：三段都在、互不相同、
 * 拼起来就是抛出去的那一句，且它点名的是出问题的那一位。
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
import { externalAgentPlugin } from '@topos/plugin-external-agent';
import {
  summonProviderContribution,
  type PluginRegistrar,
  type RegistrationHandle,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { isHostError } from '@/errors.js';
import { ToposHost } from '@test/test-host.js';
import { summonFactsOf as summonOf } from '@/run-wiring-summon.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import type { WiringInput } from '@/run-wiring-types.js';
import { writeSessionSummon, readSessionSummon } from '@/session-summon.js';
import {
  remoteRuntimeCopy,
  runtimeNotRoutedCopy,
  runtimeProfileOf,
  runtimeUnavailableCopy,
  summonRuntimeMessage,
  type ExternalSummonProfile,
  type SummonRuntimeCopy,
} from '@/summon-external-runtime.js';

import { mixedSupervisor, promptBody } from './external-conversation-fixture.js';
import { pollExternal } from './external-poll.js';
import { SAMPLE_PROFILE } from './support.js';
import { summonProviderFixtureEntry, TEST_PLUGIN_CATALOG } from './capability-fixture.js';

/** 这一位的行为指令。**取一句谁也不会顺手写出来的**，免得撞上正文里别处的字。 */
const INSTRUCTIONS = '你是砚舟：只改动被点名的文件，改完逐条列出动过的行。';
/** 用户发出去的那一句，同理取一句独一无二的。 */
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

async function writeProfile(
  workspace: WorkspaceContext,
  profile: Record<string, unknown>,
): Promise<void> {
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.dir, 'agents', `${String(profile.id)}.json`),
    JSON.stringify(profile),
  );
}

/**
 * 主模型那一侧的记账。**这条会话绑上之后它该一条都不涨**——涨了就说明主模型仍在
 * 顶着这位 Agent 的人设作答，正是这一刀要消掉的那件事。
 */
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
}

let nextId = 0;

/**
 * 一台宿主：假 `claude` 架在进程监督器上，主模型换成记账用的传输层。
 *
 * **不走 `withHost`**：那个夹具没有交出 `processSupervisor` 这一格，而本组用例
 * 要验的恰恰是"命令行那一侧收到了什么"。其余几样（临时家目录、收场顺序）照抄
 * `external-conversation.test.ts` 那一串。
 */
async function withRig(
  run: (rig: Rig) => Promise<void>,
  /** 让第一条任务**停在跑着的状态**：验"取消召唤要把在飞那条掐掉"时用它。 */
  holdFirst = false,
): Promise<void> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-summon-runtime-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), holdFirst);
  const transport = recordingTransport();
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    transport,
    processSupervisor: fixture.supervisor,
    pluginContributions: externalWithProfiles(),
  });
  installPluginCatalog(host, [...TEST_PLUGIN_CATALOG, summonProviderFixtureEntry(PROFILES)]);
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
    });
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    /*
     * **重试不是洁癖，是这一份夹具里有一条故意还活着的外部任务。**
     *
     * 「重复召唤不清掉续接」那条要的正是一条在飞的任务，而 `closePluginDataScopes()`
     * 停得掉那个进程、停不住它那条任务日志的最后一次落盘。于是 `rm -rf` 撞上
     * `ENOTEMPTY`——`force` 只压 `ENOENT`，压不住这一个。满负载跑全仓时露过一次头。
     *
     * **更深的那一层修法是让 `closePluginDataScopes()` 等到日志真的落完**，那属于产品
     * 而不是这份夹具；在那之前，这几下重试挡住的是一次与被测的事情毫无关系的红。
     */
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
}

/**
 * 一个**合成**的召唤目录提供方：按标识读工作区里写下的档案（`agents/<id>.json`），内置运行方式
 * 交人格、外部运行方式交接管请求。平台用例据它验证宿主的接管胶水，不点名任何真实插件。
 */
const PROFILES = '@fixture/profiles';

function externalWithProfiles() {
  const registry = createPluginContributionRegistry();
  const external = { id: '@topos/plugin-external-agent', version: '0.0.1', generation: 1 };
  const scope = { kind: 'process' as const, id: external.id, epoch: 1 };
  const registrar: PluginRegistrar = {
    plugin: external,
    manifest: {} as never,
    register(kind, id, value): RegistrationHandle {
      const revoke = registry.register(external, kind, id, value);
      return { plugin: external, scope, contributionKind: kind, contributionId: id, revoke };
    },
  };
  void externalAgentPlugin.activate(registrar);
  registry.register(
    { id: PROFILES, version: '1.0.0', generation: 1 },
    'summon-provider',
    'main',
    summonProviderContribution({
      list: () => [],
      async resolve({ workspace }, id) {
        const raw = await workspace.process.docs.read(
          path.join(workspace.scope.paths.dir, 'agents', `${id}.json`),
        );
        if (raw === null) {
          return undefined;
        }
        const profile = JSON.parse(raw) as typeof EXTERNAL_PROFILE & {
          runtime: { kind: string; provider?: string; command?: string };
        };
        if (profile.runtime.kind === 'topos') {
          return {
            persona: {
              source: id,
              name: profile.expert,
              description: profile.description,
              tools: [],
              body: profile.instructions,
            },
          };
        }
        return {
          runtimeBinding: {
            kind: profile.runtime.kind,
            ...(profile.runtime.provider === undefined
              ? {}
              : { provider: profile.runtime.provider }),
            ...(profile.runtime.command === undefined ? {} : { command: profile.runtime.command }),
            instructions: profile.instructions,
            displayName: profile.displayName,
          },
        };
      },
    }),
  );
  return registry;
}

function selectParams(id: string): Record<string, unknown> {
  return { workspaceId: 'w1', sessionId: 's1', provider: PROFILES, id };
}

/** **领域码在 `data.code`**，`error.code` 是 JSON-RPC 的数字码（恒 -32000）。 */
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

function barrier(): {
  readonly promise: Promise<void>;
  readonly release: () => void;
} {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('召唤：外部运行方式的自建 Agent', () => {
  it('这一句跑在那个命令行上、带着它的行为指令，而主模型一次都没被调用', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);

      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      await rig.host.submit('s1', USER_TEXT, 'read-only');
      /*
       * **第一条任务要用户当场授权**，与「在会话里固定一个引擎」那条路逐字同形
       * （`external-agent.test.ts`）——这一刀没有、也不该有绕开授权的口子。
       */
      await pollExternal(() => rig.host.requests.list('s1').length).toBe(1);
      rig.host.requests.answer('s1', rig.host.requests.list('s1')[0]!.id, {
        type: 'input',
        outcome: 'answered',
        choiceId: 'authorize-task',
      });
      await pollExternal(() => rig.prompts.length).toBe(1);

      const prompt = promptBody(rig.prompts[0]!);
      // 「按照给定指令运行完成任务」：指令与任务都得真的送到那个进程里。
      expect(prompt).toContain(INSTRUCTIONS);
      expect(prompt).toContain(USER_TEXT);
      expect(prompt.indexOf(INSTRUCTIONS)).toBeLessThan(prompt.indexOf(USER_TEXT));
      /*
       * **这一条才是 D10 被推翻的证据。** 上面三条在"两边都跑"的实现下同样成立，
       * 而那种实现与原来那条错路只差一次多余的计费。
       */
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
      await pollExternal(() => rig.host.requests.list('s1').length).toBe(1);
      rig.host.requests.answer('s1', rig.host.requests.list('s1')[0]!.id, {
        type: 'input',
        outcome: 'answered',
        choiceId: 'authorize-task',
      });
      await pollExternal(() => rig.prompts.length).toBe(1);

      const prompt = promptBody(rig.prompts[0]!);
      expect(prompt).not.toContain('@file{');
      const match = /"path":("(?:[^"\\]|\\.)*")/u.exec(prompt);
      expect(match).not.toBeNull();
      const delivered = JSON.parse(match![1]!) as string;
      expect(await readFile(delivered, 'utf8')).toBe('BOUND_REFERENCE_CONTENT');
    });
  });

  it('取消召唤之后解绑，绑定文档不再存在', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      const bound = await readExternalBinding(rig.host.process.docs, 's1', {
        userId: rig.host.userId,
        workspaceId: 'w1',
      });

      await rig.call('summon.clear', { workspaceId: 'w1', sessionId: 's1' });
      const after = await readExternalBinding(rig.host.process.docs, 's1', {
        userId: rig.host.userId,
        workspaceId: 'w1',
      });

      // 绑的是「Agent 运行时」那一档里的那条档案，不是自建档案自己的标识。
      expect(bound?.agent).toBe('claude');
      expect(bound?.instructions).toBe(INSTRUCTIONS);
      // 没填工作目录时就在工作区根上干活——与团队成员那条路同一条缺省。
      expect(bound?.project).toBe(rig.workspace.scope.root);
      /*
       * 不解绑的现象是这条会话再也回不到主模型：`routeExternalInput` 只看绑定在不在，
       * 界面上那枚芯片撤没撤它一个字都读不到。
       */
      expect(after).toBeUndefined();
    });
  });

  /**
   * **再选一次同一位不许把上下文清掉。**
   *
   * 解绑会连 `taskId` 一起丢掉，而外部那一侧的会话续接正是靠它。重复召唤把它清掉的
   * 现象是"它忘了刚才说过的话"，而屏幕上没有一处说得出发生了什么。
   */
  it('重复召唤同一位时不动那条绑定，外部会话的续接不被清掉', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      await rig.host.submit('s1', USER_TEXT, 'read-only');
      await pollExternal(() => rig.host.requests.list('s1').length).toBe(1);
      rig.host.requests.answer('s1', rig.host.requests.list('s1')[0]!.id, {
        type: 'input',
        outcome: 'answered',
        choiceId: 'authorize-task',
      });
      const scope = { userId: rig.host.userId, workspaceId: 'w1' };
      await pollExternal(
        async () => (await readExternalBinding(rig.host.process.docs, 's1', scope))?.taskId,
      ).toBeTypeOf('string');
      const before = await readExternalBinding(rig.host.process.docs, 's1', scope);

      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      const after = await readExternalBinding(rig.host.process.docs, 's1', scope);

      expect(after?.taskId).toBe(before?.taskId);
    });
  });

  it('同一会话并发选择两位时，最终召唤状态与外部绑定属于同一位', async () => {
    await withRig(async (rig) => {
      const second = {
        ...EXTERNAL_PROFILE,
        id: 'ws-codex-reviewer',
        expert: 'codex-contract-reviewer',
        instructions: '你是另一位审阅者，只检查实现边界。',
        runtime: { kind: 'local-cli' as const, provider: 'codex' as const, command: 'codex' },
      };
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await writeProfile(rig.workspace, second);
      const docs = rig.host.process.docs as typeof rig.host.process.docs & {
        runExclusive: NonNullable<(typeof rig.host.process.docs)['runExclusive']>;
      };
      const originalExclusive = docs.runExclusive.bind(docs);
      let transitionCalls = 0;
      docs.runExclusive = (key, task) => {
        if (key.startsWith('summon-transitions/')) {
          transitionCalls += 1;
        }
        return originalExclusive(key, task);
      };

      const outcomes = await Promise.allSettled([
        rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id)),
        rig.call('summon.select', selectParams(second.id)),
      ]);
      const summoned = await readSessionSummon(rig.workspace, 's1');
      const binding = await readExternalBinding(rig.host.process.docs, 's1', {
        userId: rig.host.userId,
        workspaceId: 'w1',
      });

      expect(outcomes.every((outcome) => outcome.status === 'fulfilled')).toBe(true);
      expect(transitionCalls).toBe(2);
      expect(binding?.summoned).toBe(summoned?.id);
      expect(binding?.agent).toBe(summoned?.id === second.id ? 'codex' : 'claude');
    });
  });

  it('切换绑定的 clear 与 bind 之间收到输入时等待转换，不会落到主模型', async () => {
    await withRig(async (rig) => {
      const second = {
        ...EXTERNAL_PROFILE,
        id: 'ws-codex-reviewer',
        expert: 'codex-contract-reviewer',
        instructions: '你是另一位审阅者，只检查实现边界。',
        runtime: { kind: 'local-cli' as const, provider: 'codex' as const, command: 'codex' },
      };
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await writeProfile(rig.workspace, second);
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

      const selecting = rig.call('summon.select', selectParams(second.id));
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
      const transitionEntered = barrier();
      const continueTransition = barrier();
      docs.runExclusive = (key, task) => {
        if (key.startsWith('summon-transitions/')) {
          transitionEntered.release();
          return continueTransition.promise.then(() => originalExclusive(key, task));
        }
        return originalExclusive(key, task);
      };

      const selecting = rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      await transitionEntered.promise;
      await rm(path.join(rig.workspace.scope.paths.dir, 'agents', `${EXTERNAL_PROFILE.id}.json`));
      continueTransition.release();
      const reply = await selecting;

      expect(failureOf(reply).code).toBe('SUMMON_NOT_FOUND');
      expect(await readSessionSummon(rig.workspace, 's1')).toBeUndefined();
      expect(
        await readExternalBinding(rig.host.process.docs, 's1', {
          userId: rig.host.userId,
          workspaceId: 'w1',
        }),
      ).toBeUndefined();
    });
  });

  it('召唤状态写入失败时恢复旧绑定，不留下半次转换', async () => {
    await withRig(async (rig) => {
      const second = {
        ...EXTERNAL_PROFILE,
        id: 'ws-codex-reviewer',
        expert: 'codex-contract-reviewer',
        instructions: '只检查实现边界。',
        runtime: { kind: 'local-cli' as const, provider: 'codex' as const, command: 'codex' },
      };
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await writeProfile(rig.workspace, second);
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
          value.includes(second.id)
        ) {
          rejected = true;
          throw new Error('故障注入：状态写入失败');
        }
        await originalWrite(key, value);
      };

      const reply = await rig.call('summon.select', selectParams(second.id));
      const summoned = await readSessionSummon(rig.workspace, 's1');
      const binding = await readExternalBinding(rig.host.process.docs, 's1', {
        userId: rig.host.userId,
        workspaceId: 'w1',
      });

      expect(failureOf(reply).message).toContain('状态写入失败');
      expect(summoned?.id).toBe(EXTERNAL_PROFILE.id);
      expect(binding?.summoned).toBe(EXTERNAL_PROFILE.id);
      expect(binding?.agent).toBe('claude');
    });
  });

  it('改召唤一支小队时同样解绑，不会继续把话发给上一位', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));

      await rig.call('summon.clear', { workspaceId: 'w1', sessionId: 's1' });
      const after = await readExternalBinding(rig.host.process.docs, 's1', {
        userId: rig.host.userId,
        workspaceId: 'w1',
      });

      expect(after).toBeUndefined();
    });
  });

  /**
   * **只删账不掐进程等于把那个命令行留在用户机器上跑着。**
   *
   * 它会继续改文件、继续烧配额，且它的帧仍旧往这条会话上落——而界面上那枚芯片已经
   * 不在了。进程的主人只有一个，掐它的入口也只能有一个。
   *
   * 这一条用 `codex` 那一路：夹具只有它认 `holdFirst`（`claude` 那一支当场就收场，
   * 于是"在飞"这个前提根本构造不出来）。
   */
  it('取消召唤时把在飞的那条外部任务一起掐掉', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, {
        ...EXTERNAL_PROFILE,
        id: 'ws-codex-reviewer',
        expert: 'codex-contract-reviewer',
        runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
      });
      await rig.call('summon.select', selectParams('ws-codex-reviewer'));
      await rig.host.submit('s1', USER_TEXT, 'read-only');
      await pollExternal(() => rig.host.requests.list('s1').length).toBe(1);
      rig.host.requests.answer('s1', rig.host.requests.list('s1')[0]!.id, {
        type: 'input',
        outcome: 'answered',
        choiceId: 'authorize-task',
      });
      const runtime = externalRuntimeFor(rig.host);
      await pollExternal(async () => (await runtime.listTasks('s1'))[0]?.status).toBe('running');

      await rig.call('summon.clear', { workspaceId: 'w1', sessionId: 's1' });

      await pollExternal(async () => (await runtime.listTasks('s1'))[0]?.status).toBe('cancelled');
    }, true);
  });

  it('内置运行方式的那一位一个字都不改：不绑定，仍由主模型带着人格作答', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, TOPOS_PROFILE);

      await rig.call('summon.select', selectParams(TOPOS_PROFILE.id));
      const binding = await readExternalBinding(rig.host.process.docs, 's1', {
        userId: rig.host.userId,
        workspaceId: 'w1',
      });
      const facts = await summonOf(wiringInputOf(rig.host, rig.workspace), []);

      expect(binding).toBeUndefined();
      expect(facts.persona?.body).toBe(INSTRUCTIONS);
    });
  });

  it('那一档里没有可用的运行时时当场拒，且这次召唤一个字都没落盘', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      /* 把那一档清空：这正是"用户还没配过任何运行时"的形态。 */
      const listed = await readExternalConfig(rig.host.process.docs);
      for (const profile of listed.profiles) {
        await removeExternalProfile(rig.host.process.docs, profile.id);
      }

      const reply = await rig.call('summon.select', selectParams(EXTERNAL_PROFILE.id));
      const summoned = await readSessionSummon(rig.workspace, 's1');
      const binding = await readExternalBinding(rig.host.process.docs, 's1', {
        userId: rig.host.userId,
        workspaceId: 'w1',
      });

      expect(failureOf(reply).code).toBe('SUMMON_RUNTIME_UNAVAILABLE');
      expect(failureOf(reply).message).toContain(EXTERNAL_PROFILE.displayName);
      /*
       * **拒了就不许留痕**：落了盘再抛的话，这条会话会停在一个界面上挂着芯片、
       * 而每一句都报错的状态上，而用户此刻能做的只有新建会话。
       */
      expect(summoned).toBeUndefined();
      expect(binding).toBeUndefined();
    });
  });

  it('远程 Agent 服务今天召唤不进对话，如实拒，不退回主模型', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, REMOTE_PROFILE);

      const reply = await rig.call('summon.select', selectParams(REMOTE_PROFILE.id));
      const summoned = await readSessionSummon(rig.workspace, 's1');

      expect(failureOf(reply).code).toBe('SUMMON_RUNTIME_UNSUPPORTED');
      expect(summoned).toBeUndefined();
    });
  });

  /**
   * **装配那一侧的兜底。** 走到 `summonOf` 只有一种含义：这条会话没绑上外部运行时
   * （这一刀之前召唤好的旧会话就是这个形状）。继续跑下去正是要推翻的那件事。
   */
  it('没绑上就走到装配时，拒而不是拼一份让主模型顶替的人格', async () => {
    await withRig(async (rig) => {
      await writeProfile(rig.workspace, EXTERNAL_PROFILE);
      // 绕开 `summon.select`，直接落一条旧会话那样的召唤记录。
      await writeSessionSummon(rig.workspace, 's1', {
        provider: PROFILES,
        id: EXTERNAL_PROFILE.id,
      });

      const failure = await summonOf(wiringInputOf(rig.host, rig.workspace), []).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(isHostError(failure)).toBe(true);
      expect((failure as { code?: string }).code).toBe('SUMMON_RUNTIME_NOT_BOUND');
      expect(String((failure as Error).message)).toContain(EXTERNAL_PROFILE.displayName);
    });
  });
});

describe('「Agent 运行时」那一档是唯一真相', () => {
  const runtime = { kind: 'local-cli', provider: 'claude', command: 'claude' } as const;

  it('命令被改过之后仍按厂家回到那一档上取当下那一份', () => {
    const picked = runtimeProfileOf(
      [
        { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
        {
          id: 'claude',
          name: 'Claude Code',
          provider: 'claude',
          command: '/opt/bin/claude',
          enabled: true,
        },
      ],
      runtime,
    );

    expect(picked?.command).toBe('/opt/bin/claude');
  });

  it('同一家配了两条时，命令完全相同的那一条赢', () => {
    const picked = runtimeProfileOf(
      [
        {
          id: 'claude-next',
          name: 'Claude Code',
          provider: 'claude',
          command: '/opt/bin/claude',
          enabled: true,
        },
        { id: 'claude', name: 'Claude Code', provider: 'claude', command: 'claude', enabled: true },
      ],
      runtime,
    );

    expect(picked?.id).toBe('claude');
  });

  it('停用的一条不算数——用户关掉它的意思就是这台机器上先别用它', () => {
    const picked = runtimeProfileOf(
      [
        {
          id: 'claude',
          name: 'Claude Code',
          provider: 'claude',
          command: 'claude',
          enabled: false,
        },
      ],
      runtime,
    );

    expect(picked).toBeUndefined();
  });
});

describe('拒绝那几句：三段俱全，且点名是哪一位', () => {
  const local: ExternalSummonProfile = {
    id: EXTERNAL_PROFILE.id,
    displayName: EXTERNAL_PROFILE.displayName,
    instructions: INSTRUCTIONS,
    runtime: { kind: 'local-cli', provider: 'claude', command: 'claude' },
  };
  const remote: ExternalSummonProfile = {
    ...local,
    runtime: { kind: 'a2a' },
  };

  it.each([
    ['运行时不可用', () => runtimeUnavailableCopy(local)],
    ['远程服务不支持', () => remoteRuntimeCopy(remote)],
    ['没接上运行时', () => runtimeNotRoutedCopy(local)],
  ])('%s', (_name, make: () => SummonRuntimeCopy) => {
    const copy = make();

    for (const segment of [copy.what, copy.why, copy.next]) {
      expect(segment.length).toBeGreaterThan(0);
    }
    // 三段各说一件事：合成两段的写法会让"下一步"被并进"为什么"里一起丢掉。
    expect(new Set([copy.what, copy.why, copy.next]).size).toBe(3);
    // 点名的必须是出问题的那一位：同时开着几条会话的用户才知道坏的是哪一条。
    expect(copy.what).toContain(EXTERNAL_PROFILE.displayName);
    expect(summonRuntimeMessage(copy)).toBe(`${copy.what}${copy.why}${copy.next}`);
  });
});
