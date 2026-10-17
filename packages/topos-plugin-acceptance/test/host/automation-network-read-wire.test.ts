/**
 * **定时任务的「允许读取网页」端到端成立**（`topos-automation-network-read` tasks 3.1）。
 *
 * 走真路径：任务文档 → 调度循环 → `createAutomationDispatch` → `host.submit`（第五参是预批准）
 * → 真 `defaultDriver` → 组合根装出来的闸门 → 宿主的审批策略。**宿主源码零改动**，这份用例
 * 就是那句话的证据：开关真的一路走到了策略。
 *
 * 那件网络工具是一个**中性的探针**（夹具插件贡献，自报 `effect: 'external'`、
 * `networkAccess: 'read'`、目标是 `network`），不依赖任何真实的网页插件、不出网。
 * 判据落在「探针到底执行了几次」与审计里那条审批记录的来源上，不看文案。
 *
 * 覆盖：开启 + 标准模式放行（来源 `task-preapproval`）；未开启被拒；严格模式仍拒；
 * 声明非只读的同形工具不放行；该任务派出的子代理继承同一判定（预批准经 `...base` 继承）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, Tool, TransportRequest } from '@topos/core';
import { startScheduleLoop } from '@topos/plugin-automation/node';
import type { AutomationTask } from '@topos/plugin-automation';
import { createAutomationDispatch } from '@topos/plugin-automation/node/dispatch';
import { automationStoreFor } from '@topos/plugin-automation/node/host-state';
import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import { toolExtensionContribution, type ToposPluginModule } from '@topos/plugin-node-api';
import subagentPlugin from '@test-plugin/subagent';
import workPlugin from '@test-plugin/work';

import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import type { AgentEnvelope } from '@/types.js';

import { builtinPlus } from '@host-test/expert-package-fixture.js';
import { startRuntimePlugins, type RuntimePluginFixture } from '@host-test/runtime-plugins.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const T0 = Date.UTC(2026, 9, 16, 1, 0, 0);
const AUTO_SESSION = `auto-morning-${String(T0)}`;
const PROBE = 'probe_fetch';
const PROBE_OWNER = '@fixture/network-probe';
const TIMEOUT_MS = 60_000;
/** 子代理用的专家：工具面点名了探针（缺省工具面不含任何插件工具）。 */
const PROBE_EXPERT = 'probe-reader';

/** 探针的执行次数。工具真的被调用一次，这里就多一。 */
interface Probe {
  readonly runs: () => number;
}

function probeManifest(): ToposPluginManifest {
  return parseToposPluginManifest(
    JSON.stringify({
      name: PROBE_OWNER,
      version: '0.0.1',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'network-probe',
          title: 'network-probe',
          description: 'network probe fixture',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [
            {
              id: PROBE,
              title: '网络探针',
              icon: { kind: 'symbol', name: 'puzzle' },
              presentation: { kind: 'descriptor', version: 1, tone: 'cyan' },
            },
          ],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
}

/** 中性的网络取用探针。`declaredRead` 为假时是同形但**没声明只读**的一件。 */
function probeFixture(declaredRead: boolean): { fixture: RuntimePluginFixture; probe: Probe } {
  let count = 0;
  const tool: Tool = {
    name: PROBE,
    description: '取一份网络资源（测试探针，不出网）',
    inputSchema: { type: 'object', properties: {} },
    security: {
      effect: 'external',
      ...(declaredRead ? { networkAccess: 'read' as const } : {}),
      target: () => ({ kind: 'network', protocol: 'https', host: 'docs.test', port: 443 }),
    },
    execute: async () => {
      count += 1;
      return { ok: true, output: '取到了' };
    },
  };
  return {
    probe: { runs: () => count },
    fixture: {
      manifest: probeManifest(),
      activate(registrar) {
        registrar.register(
          'tool',
          PROBE,
          toolExtensionContribution(() => [tool]),
        );
      },
    },
  };
}

function realPlugin(directory: string, module: ToposPluginModule): RuntimePluginFixture {
  const file = path.resolve(import.meta.dirname, '../../..', directory, 'package.json');
  return {
    manifest: parseToposPluginManifest(readFileSync(file, 'utf8')),
    activate: (registrar) => {
      void module.activate(registrar);
    },
  };
}

/** 主运行一开口就调探针，随后闭嘴。 */
function probingTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'probing',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        yield { type: 'tool_call_start', callId: 'c1', name: PROBE };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

const isChild = (request: TransportRequest): boolean =>
  !(request.tools ?? []).some((tool) => tool.name === 'subagent_start');

/**
 * 主运行派一个子代理；子代理一开口就调探针。`childDone` 在子代理拿到探针结果、开口说
 * 第二句时兑现——无论探针被放行还是被拒，那一句都会到来，因此它是一个确定的收尾点。
 */
function delegatingTransport(): ModelTransport & { readonly childDone: Promise<void> } {
  let parentTurn = 0;
  let childTurn = 0;
  let done = (): void => undefined;
  const childDone = new Promise<void>((resolve) => {
    done = resolve;
  });
  return {
    id: 'delegating',
    childDone,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const child = isChild(request);
      const current = child ? childTurn++ : parentTurn++;
      yield { type: 'message_start', messageId: `${child ? 'c' : 'p'}${String(current)}` };
      if (current === 0) {
        const [name, input] = child
          ? [PROBE, {}]
          : ['subagent_start', { expert: PROBE_EXPERT, task: '查一份公开资料' }];
        yield { type: 'tool_call_start', callId: child ? 'k1' : 'p1', name };
        yield {
          type: 'tool_call_input_delta',
          callId: child ? 'k1' : 'p1',
          partialJson: JSON.stringify(input),
        };
        yield { type: 'tool_call_end', callId: child ? 'k1' : 'p1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        if (child) {
          done();
        }
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function taskOf(networkRead: boolean): AutomationTask {
  return {
    taskId: 'morning',
    name: '行业动态晨报',
    enabled: true,
    workspaceId: 'w1',
    prompt: '查一份公开资料并整理',
    approvedMode: 'read-only',
    networkRead,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'once', atEpochMs: T0 },
  };
}

/** 盯住定时任务那条会话跑完，同时记下它问出去的题（无人值守下应为零）。 */
function watch(host: ToposHost): { readonly asked: string[]; readonly settled: Promise<void> } {
  const asked: string[] = [];
  let started = false;
  let done = (): void => undefined;
  const settled = new Promise<void>((resolve) => {
    done = resolve;
  });
  const listener = (envelope: AgentEnvelope): void => {
    if (envelope.type === 'status' && envelope.sessionId === AUTO_SESSION) {
      if (envelope.phase === 'running') {
        started = true;
      } else if (started && (envelope.phase === 'idle' || envelope.phase === 'error')) {
        done();
      }
    }
    const frame = envelope.type === 'frame' ? envelope.frame : undefined;
    const asking = frame as { kind?: string; id?: string } | undefined;
    if (asking?.kind === 'request' && asking.id !== undefined) {
      asked.push(asking.id);
    }
  };
  host.onEnvelope(listener);
  host.attach(listener, AUTO_SESSION);
  return { asked, settled };
}

async function fireTask(host: ToposHost, task: AutomationTask, settled: Promise<void>) {
  const store = automationStoreFor(host);
  await store.writeTask(task);
  const loop = startScheduleLoop({
    store,
    now: () => T0,
    dispatch: createAutomationDispatch(createPluginPlatformContext(host)),
    tickIntervalMs: 30_000,
    schedule: () => () => undefined,
    onRoundComplete: () => undefined,
  });
  try {
    await loop.tick();
    await settled;
  } finally {
    loop.stop();
  }
}

/** 审计里来源为「任务预批准」的审批记录条数。 */
async function preapprovedRecords(host: ToposHost): Promise<number> {
  const { items } = await host.security.audit.query();
  return items.filter(
    (one) => one.type === 'approval.resolved' && one.decisionSource === 'task-preapproval',
  ).length;
}

interface Outcome {
  readonly runs: number;
  readonly preapproved: number;
  readonly asked: number;
}

async function runTask(options: {
  readonly networkRead: boolean;
  readonly mode?: 'strict' | undefined;
  readonly declaredRead?: boolean | undefined;
}): Promise<Outcome> {
  const { fixture, probe } = probeFixture(options.declaredRead ?? true);
  const plugins = await startRuntimePlugins([fixture]);
  try {
    return await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        if (options.mode !== undefined) {
          await host.security.writeSettings(undefined, 'user', { mode: options.mode });
        }
        const watched = watch(host);
        await fireTask(host, taskOf(options.networkRead), watched.settled);
        return {
          runs: probe.runs(),
          preapproved: await preapprovedRecords(host),
          asked: watched.asked.length,
        };
      },
      {
        transport: probingTransport(),
        pluginCatalog: plugins.runtime.catalog,
        pluginContributions: plugins.runtime.registry,
      },
    );
  } finally {
    await plugins.dispose();
  }
}

describe('定时任务的「允许读取网页」：无人值守的只读网络取用', () => {
  it(
    '开启 + 标准模式：放行，审计记来源「任务预批准」，没有问任何人',
    async () => {
      expect(await runTask({ networkRead: true })).toEqual({ runs: 1, preapproved: 1, asked: 0 });
    },
    TIMEOUT_MS,
  );

  it(
    '未开启：被拒，不执行',
    async () => {
      expect(await runTask({ networkRead: false })).toEqual({ runs: 0, preapproved: 0, asked: 0 });
    },
    TIMEOUT_MS,
  );

  it(
    '严格模式下开启也被拒',
    async () => {
      expect(await runTask({ networkRead: true, mode: 'strict' })).toEqual({
        runs: 0,
        preapproved: 0,
        asked: 0,
      });
    },
    TIMEOUT_MS,
  );

  it(
    '同形但没声明只读的网络工具：开启也不放行',
    async () => {
      expect(await runTask({ networkRead: true, declaredRead: false })).toEqual({
        runs: 0,
        preapproved: 0,
        asked: 0,
      });
    },
    TIMEOUT_MS,
  );
});

/** 种一个只有一位专家的包，它的工具面是 `Read` 与探针。 */
function plantProbeExpert(home: string): string {
  const root = path.join(home, 'expert-fixtures', PROBE_EXPERT);
  mkdirSync(path.join(root, 'agents'), { recursive: true });
  writeFileSync(
    path.join(root, 'expert.json'),
    JSON.stringify({
      name: PROBE_EXPERT,
      version: '1.0.0',
      expertType: 'agent',
      agentName: PROBE_EXPERT,
      agents: './agents/',
    }),
  );
  writeFileSync(
    path.join(root, 'agents', `${PROBE_EXPERT}.md`),
    [
      '---',
      `name: ${PROBE_EXPERT}`,
      'description: 查阅公开资料',
      `tools: Read, ${PROBE}`,
      '---',
      '',
      '你查阅公开资料。',
      '',
    ].join('\n'),
  );
  return root;
}

async function runDelegated(networkRead: boolean): Promise<number> {
  const { fixture, probe } = probeFixture(true);
  const plugins = await startRuntimePlugins([
    realPlugin('topos-plugin-work', workPlugin),
    realPlugin('topos-plugin-subagent', subagentPlugin),
    fixture,
  ]);
  const transport = delegatingTransport();
  let planted = '';
  try {
    return await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        const watched = watch(host);
        await fireTask(host, taskOf(networkRead), watched.settled);
        await transport.childDone;
        return probe.runs();
      },
      {
        transport,
        pluginCatalog: plugins.runtime.catalog,
        pluginContributions: plugins.runtime.registry,
        seed: (home) => {
          planted = plantProbeExpert(home);
        },
        expertPackages: builtinPlus(() => [{ id: PROBE_EXPERT, root: planted }]),
      },
    );
  } finally {
    await plugins.dispose();
  }
}

describe('该任务派出的子代理继承同一判定', () => {
  it(
    '开启：子代理调用同一件只读网络工具也被放行；未开启：被拒',
    async () => {
      expect([await runDelegated(true), await runDelegated(false)]).toEqual([1, 0]);
    },
    TIMEOUT_MS * 2,
  );
});
