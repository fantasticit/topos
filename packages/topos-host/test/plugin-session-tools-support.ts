/**
 * 会话工具访问用例的中性夹具：三个示例插件，平台一个都不认识。
 *
 * - 甲：认领会话输入，清单声明了会话工具访问；
 * - 乙：贡献三件示例工具（一件有外部副作用、要审批；一件只读、执行中一直等到被取消；这两件在
 *   清单里声明了对会话工具访问开放。第三件只读、没有声明开放）；
 * - 丙：认领会话输入，清单**没有**声明会话工具访问。
 *
 * 按需再给乙加一件只读的提问工具（声明开放）：执行中经本次装配的提问通道向用户提问一次。
 */
import { expect } from 'vitest';

import type {
  InputRequest,
  InputResponder,
  PermissionRequest,
  SecurityAuditEvent,
  Tool,
  ToolExtensionContext,
  ToolResult,
} from '@topos/core';
import {
  sessionInputContribution,
  type PluginIdentity,
  type PluginLifecycleContribution,
  type PluginSessionControl,
  type PluginSessionToolAccessOptions,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';

import { provisionModel } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

export const CLAIMER: PluginIdentity = {
  id: '@fixture/claimer-a',
  version: '0.0.1',
  generation: 1,
};
export const PROVIDER: PluginIdentity = {
  id: '@fixture/provider-b',
  version: '0.0.1',
  generation: 1,
};
export const UNDECLARED: PluginIdentity = {
  id: '@fixture/claimer-c',
  version: '0.0.1',
  generation: 1,
};
export const PROVIDER_KEY = 'provider-b';
export const SESSION = { sessionId: 's1', workspaceId: 'w1' };
export const ACCESS: PluginSessionToolAccessOptions = {
  sandboxMode: 'workspace-write',
  requester: { name: '示例执行方甲', product: 'seed-a' },
};
export const GATED_TOOL = 'example_b';
export const WAITING_TOOL = 'example_wait';
/** 乙没有声明对会话工具访问开放的那一件。 */
export const CLOSED_TOOL = 'example_closed';
/** 提问工具：入参 `q` 为 `DETACHED` 时提问不带调用信号，为 `LATE` 时等 `openLate()` 之后再问（也不带）。 */
export const ASKING_TOOL = 'example_ask';
export const DETACHED = 'detached';
export const LATE = 'late';
export const ASK_REQUEST: InputRequest = { type: 'input', prompt: '示例问题' };
const SCHEMA = {
  type: 'object',
  properties: { q: { type: 'string' } },
} as const;

function claimerManifest(plugin: PluginIdentity, declared: boolean) {
  return syntheticPluginManifest({
    id: plugin.id,
    key: plugin.id.split('/')[1]!,
    protocol: '1.16',
    lifecycles: [{ id: 'main' }],
    declares: {
      sessionInputs: [{ id: 'main' }],
      ...(declared ? { sessionToolAccess: true } : {}),
    },
  });
}

export interface ToolAccessFixture {
  readonly registry: ReturnType<typeof createPluginContributionRegistry>;
  readonly catalog: ReturnType<typeof syntheticPluginCatalog>;
  readonly controls: Map<string, PluginSessionControl>;
  /** 示例工具乙收到的入参，按执行顺序。 */
  readonly executed: unknown[];
  /** 等待型工具开始执行的次数。 */
  readonly waiting: { started: number };
  /** 甲的运行作用域开关次数（每开一份工具运行时开一次）。 */
  readonly runScopes: { opened: number; closed: number };
  /** 提问工具开始执行的次数，与它从提问通道拿到的结局（按到达顺序）。 */
  readonly asking: { started: number; answers: Awaited<ReturnType<InputResponder>>[] };
  /** 放行 `LATE` 那一次提问。 */
  openLate(): void;
  /** 下一句由谁认领；缺省是甲。 */
  claimBy(plugin: PluginIdentity): void;
  /** 认领者 `start` 里要做的事。 */
  onStart(run: () => void): void;
}

function providerTools(fixture: Pick<ToolAccessFixture, 'executed' | 'waiting'>): Tool[] {
  return [
    {
      name: GATED_TOOL,
      description: '示例工具乙',
      inputSchema: SCHEMA,
      security: { effect: 'external' },
      execute: async (input): Promise<ToolResult> => {
        fixture.executed.push(input);
        return { ok: true, output: '完成' };
      },
    },
    {
      name: WAITING_TOOL,
      description: '示例工具丙',
      inputSchema: SCHEMA,
      security: { effect: 'read' },
      execute: (_input, context): Promise<ToolResult> => {
        fixture.waiting.started += 1;
        return new Promise((resolve) => {
          context.signal?.addEventListener('abort', () => resolve({ ok: false, output: '' }), {
            once: true,
          });
        });
      },
    },
    {
      // 工具对象自报开放不作数：平台只认所有者清单上的声明。
      ...({ sessionAccess: true } as object),
      name: CLOSED_TOOL,
      description: '示例工具丁',
      inputSchema: SCHEMA,
      security: { effect: 'read' },
      execute: async (input): Promise<ToolResult> => {
        fixture.executed.push(input);
        return { ok: true, output: '完成' };
      },
    },
  ];
}

/** 提问工具：从本次装配的配置里取提问通道（与主运行里插件工具取通道的路一致）。 */
function askingTool(
  fixture: Pick<ToolAccessFixture, 'asking'>,
  ask: InputResponder | undefined,
  late: Promise<void>,
): Tool {
  return {
    name: ASKING_TOOL,
    description: '示例工具戊',
    inputSchema: SCHEMA,
    security: { effect: 'read' },
    execute: async (input, context): Promise<ToolResult> => {
      fixture.asking.started += 1;
      const mode = (input as { q?: string }).q;
      if (mode === LATE) {
        await late;
      }
      const signal = mode === DETACHED || mode === LATE ? undefined : context.signal;
      const answer =
        ask === undefined
          ? { outcome: 'unavailable' as const }
          : await ask(ASK_REQUEST, { signal });
      fixture.asking.answers.push(answer);
      return { ok: answer.outcome === 'answered', output: answer.value ?? '' };
    },
  };
}

export interface ToolAccessFixtureOptions {
  /** 乙是否在场；缺省在场。 */
  readonly provider?: boolean;
  /** 乙激活时注册面是否拿到了它的清单；缺省拿到。 */
  readonly providerManifest?: boolean;
  /** 乙是否另带提问工具；缺省不带。 */
  readonly asker?: boolean;
}

export async function toolAccessFixture(
  options: ToolAccessFixtureOptions = {},
): Promise<ToolAccessFixture> {
  const registry = createPluginContributionRegistry();
  const controls = new Map<string, PluginSessionControl>();
  let claimant = CLAIMER.id;
  let start: () => void = () => undefined;
  let openLate: () => void = () => undefined;
  const late = new Promise<void>((resolve) => {
    openLate = resolve;
  });
  const fixture: ToolAccessFixture = {
    registry,
    catalog: [],
    controls,
    executed: [],
    waiting: { started: 0 },
    runScopes: { opened: 0, closed: 0 },
    asking: { started: 0, answers: [] },
    openLate: () => openLate(),
    claimBy: (plugin) => {
      claimant = plugin.id;
    },
    onStart: (run) => {
      start = run;
    },
  };
  const manifests = [claimerManifest(CLAIMER, true), claimerManifest(UNDECLARED, false)];
  for (const [index, plugin] of [CLAIMER, UNDECLARED].entries()) {
    const lifecycle: PluginLifecycleContribution = {
      openUser(context) {
        if (context.sessionControl !== undefined) {
          controls.set(plugin.id, context.sessionControl);
        }
        return { close() {} };
      },
      openRun() {
        const counted = plugin.id === CLAIMER.id ? 1 : 0;
        fixture.runScopes.opened += counted;
        return {
          close() {
            fixture.runScopes.closed += counted;
          },
        };
      },
    };
    registry.beginActivation(plugin, manifests[index]);
    registry.register(plugin, 'lifecycle', 'main', lifecycle);
    registry.register(
      plugin,
      'session-input',
      'main',
      sessionInputContribution({
        claim: async () =>
          claimant === plugin.id
            ? { kind: 'claimed', start: () => start() }
            : { kind: 'unclaimed' },
      }),
    );
    await registry.completeActivation(plugin);
  }
  if (options.provider !== false) {
    const ids = [GATED_TOOL, WAITING_TOOL, CLOSED_TOOL, ...(options.asker ? [ASKING_TOOL] : [])];
    const manifest = syntheticPluginManifest({
      id: PROVIDER.id,
      key: PROVIDER_KEY,
      protocol: '1.16',
      declares: {
        tools: ids.map((id) => (id === CLOSED_TOOL ? { id } : { id, sessionAccess: true })),
      },
    });
    manifests.push(manifest);
    const toolExtension = ({ config }: ToolExtensionContext) => [
      ...providerTools(fixture),
      ...(options.asker ? [askingTool(fixture, config.ask, late)] : []),
    ];
    registry.beginActivation(PROVIDER, options.providerManifest === false ? undefined : manifest);
    for (const [index, id] of ids.entries()) {
      registry.register(PROVIDER, 'tool', id, { toolExtension }, manifest.declares.tools[index]);
    }
    await registry.completeActivation(PROVIDER);
  }
  return Object.assign(fixture, { catalog: syntheticPluginCatalog(manifests) });
}

/** 建工作区与会话，并让当前认领者认领一句；之后会话控制端口上的调用都在认领中。 */
export async function claimed(host: ToposHost, fixture: ToolAccessFixture, by = CLAIMER) {
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await provisionModel(host);
  await host.createSession('s1', 'w1');
  fixture.claimBy(by);
  await host.submit('s1', '交给认领者', 'workspace-write');
  return fixture.controls.get(by.id)!;
}

export function hostOptions(fixture: ToolAccessFixture) {
  return { pluginContributions: fixture.registry, pluginCatalog: fixture.catalog };
}

export function pending(host: ToposHost): readonly PermissionRequest[] {
  return host.requests
    .list('s1')
    .flatMap(({ request }) => (request.type === 'permission' ? [request] : []));
}

/**
 * 等审批卡出现。出卡要走真实的装配与磁盘读写，而调用方可能已经换上了假的定时器：
 * `vi.waitFor` 在假定时器下靠推进假时间轮询，真实的读写还没做完它就把自己的时限推完了。
 * 所以这里按真实时间、用不被替换的 `setImmediate` 让出，不碰任何定时器。
 */
export async function parked(host: ToposHost, count = 1) {
  const deadline = performance.now() + 15_000;
  while (host.requests.list('s1').length !== count && performance.now() < deadline) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  expect(host.requests.list('s1')).toHaveLength(count);
  return host.requests.list('s1');
}

/** 选卡上第一个满足条件的允许候选；缺省是「允许一次」。 */
export function allow(
  host: ToposHost,
  id: string,
  pick: (candidate: NonNullable<PermissionRequest['candidates']>[number]) => boolean = (one) =>
    one.scope === 'call',
): boolean {
  const request = host.requests.get(id)?.request as PermissionRequest | undefined;
  const candidate = request?.candidates?.find((one) => one.action === 'allow' && pick(one));
  return host.answerRequest('s1', id, {
    type: 'permission',
    decision: 'allowed-once',
    candidateId: candidate?.id ?? 'missing',
  });
}

export async function auditOf(host: ToposHost): Promise<readonly SecurityAuditEvent[]> {
  return [...(await host.security.audit.query()).items].sort((a, b) => a.at - b.at);
}

const never = new AbortController().signal;

export function callOptions(callId: string, signal: AbortSignal = never) {
  return { callId, signal };
}
