/**
 * **会话控制端口的工具访问一半（`PluginSessionControl.tools`）。**
 *
 * 认领了一条会话的插件代这条会话的执行方列出并调用工具。宿主不另写一条执行路径：工具面照主运行
 * 那样装（同一份插件装配、同一份工具执行环境、同一份边界与审批策略、同一个应答通道），执行交给
 * core 的工具运行时——也就是平台循环执行工具的那一个分发函数。
 *
 * 宿主在这里只补几件中性的事：
 *
 *  - **可见的只有带归属、且所有者声明了开放的工具**。归属是 `Tool.owner`，由注册面按受信清单
 *    盖章；没有归属的是平台内置工具，它们的边界是平台沙箱加工作区守卫，而执行方有自己的沙箱与
 *    越界申请，两套并存，模型会挑松的那一套。开放是所有者清单里这件工具声明的 `sessionAccess`：
 *    默认不开放，交不交给会话执行方由贡献这件工具的插件逐件决定。运行附件在运行期装配的工具
 *    （名字随运行而定，清单无法逐件列出）归属由插件运行层按对象记账，开放看所有者清单的
 *    `runToolSessionAccess`。判据都不读任何插件标识，也不按工具名分支；不可见的工具按名字调用
 *    同样按「工具不存在」结算。
 *  - **请求方由端口身份盖章**，进审批卡与两本审计账。
 *  - **同一会话一次只出一张卡**：与越界申请共用认领上的那条队尾。
 *  - **执行中的工具向用户提问走真实的提问通道**（`plugin-session-ask.ts`）：同一条队尾、认发起方
 *    信号撤卡、槽记进认领，收场与收回认领时撤下；认领不再可用时判不可用、不出卡。
 *  - **归属与代次复核**：认领收回、换绑、插件停用或换代之后，清单为空，调用以取消结算且不执行；
 *    放行落定后再核一次，不成立即改判取消。
 *  - **无人值守不提供工具访问**：端口这一层拿不到预先批准对象，也就没有对应的可写集合收窄。
 *
 * 平台不为这类调用发工具帧：工具行由认领者自己呈现，审批卡是请求帧，不构成重复。
 */
import { randomUUID } from 'node:crypto';

import {
  beginRun,
  createToolRuntime,
  openSessionContext,
  settleCleanup,
  toolRuntimeRefusal,
  type AgentConfig,
  type BlobStore,
  type InputResponder,
  type PermissionResponder,
  type Tool,
  type ToolRuntime,
} from '@topos/core';
import {
  PluginSessionToolAccessUndeclaredError,
  type PluginSessionToolAccess,
  type PluginSessionToolAccessOptions,
  type PluginSessionToolDescriptor,
  type PluginSessionToolOutcome,
} from '@topos/plugin-node-api';
import type {
  ActivePluginRunContributions,
  PluginContributionGenerationSnapshot,
} from '@topos/plugin-runtime';

import { execConfigOf } from './host-command-config.js';
import { hostPermissionResponder } from './permission-responder.js';
import { claimCardJournal, claimInputResponder } from './plugin-session-ask.js';
import { sessionToolImagesOf } from './plugin-session-tool-images.js';
import {
  generationActive,
  type PermissionClaim,
  type PluginPermissionScope,
} from './plugin-session-permission.js';
import { activateScopedPluginRun, toolEnvironmentOf } from './run-assembly.js';
import { runtimeAccessOf } from './run-driver.js';
import { runWiringOf } from './run-wiring.js';

/** 认领打开的一份工具运行时；收回认领时关闭。 */
interface RuntimeEntry {
  readonly opened: Promise<OpenedRuntime>;
  close(): void;
}

interface OpenedRuntime {
  readonly runtime: ToolRuntime;
  /** 这份装配的工具写图像附件的那个对象库；收图时按定位符取图交给认领者。 */
  readonly blobs: BlobStore;
  close(): Promise<void>;
}

/** 认领记录里与工具访问有关的那一格；由会话控制端口持有。 */
export interface ToolAccessClaim extends PermissionClaim {
  /** 本认领打开的工具运行时（按装配选项各一份）；收回认领时逐个关闭。 */
  readonly toolRuntimes: Map<string, RuntimeEntry>;
}

export type PluginToolAccessScope = Omit<PluginPermissionScope, 'claim'> & {
  readonly claim: ToolAccessClaim;
};

const SANDBOX_MODES = ['read-only', 'workspace-write', 'danger-full-access'] as const;

const IMAGE_INPUT = Object.freeze(['text', 'image'] as const);

/**
 * 给运行附件的提问通道不接：本期没有需要它的附件，回不可用。主运行里三处是同一个通道；
 * 有附件要在会话工具访问里提问时，换成下面 `ask` 那一个即可。
 */
const NO_INPUT_CHANNEL: InputResponder = async () => ({ outcome: 'unavailable' });

function invalid(field: string): never {
  throw new TypeError(`会话工具访问的 ${field} 不合法。`);
}

function validated(options: PluginSessionToolAccessOptions): void {
  if (typeof options !== 'object' || options === null) {
    invalid('options');
  }
  if (!SANDBOX_MODES.includes(options.sandboxMode)) {
    invalid('sandboxMode');
  }
  const name = options.requester?.name;
  if (typeof name !== 'string' || name.trim() === '') {
    invalid('requester');
  }
  if (options.imageInput !== undefined && typeof options.imageInput !== 'boolean') {
    invalid('imageInput');
  }
}

function declared(scope: PluginToolAccessScope): boolean {
  const manifest = scope.host.pluginContributions?.manifestOf(scope.plugin);
  return manifest?.declares.sessionToolAccess === true;
}

function descriptorOf(tool: Tool): PluginSessionToolDescriptor {
  return Object.freeze({
    name: tool.name,
    description: tool.description,
    inputSchema: Object.freeze({ ...tool.inputSchema }),
    ...(tool.kind === undefined ? {} : { kind: tool.kind }),
    ...(tool.uiPresentation === undefined ? {} : { presentation: tool.uiPresentation }),
  });
}

/** 这一份装配里，各所有者在自己的受信清单上声明的开放。 */
interface OfferedTools {
  /** 逐件声明了 `sessionAccess` 的工具名，按所有者。 */
  readonly named: ReadonlyMap<string, ReadonlySet<string>>;
  /** 声明了 `runToolSessionAccess` 的所有者：它的运行附件在运行期装配的工具整体开放。 */
  readonly runOwners: ReadonlySet<string>;
}

/** 读的是与工具面同一份代次快照里的清单；清单不可得的所有者没有条目。 */
function offeredToolsOf(generation: PluginContributionGenerationSnapshot): OfferedTools {
  const named = new Map<string, ReadonlySet<string>>();
  const runOwners = new Set<string>();
  for (const plugin of generation.plugins) {
    const declares = generation.registry?.manifestOf(plugin)?.declares;
    const tools = declares?.tools ?? [];
    named.set(
      plugin.id,
      new Set(tools.filter((tool) => tool.sessionAccess === true).map((tool) => tool.id)),
    );
    if (declares?.runToolSessionAccess === true) {
      runOwners.add(plugin.id);
    }
  }
  return { named, runOwners };
}

/**
 * 对认领者可见的判据，都不读工具对象自报的任何字段：
 *
 *  - 由某个插件的运行附件在运行期装配的工具（归属由插件运行层按对象记账）：该插件的清单声明了
 *    运行期工具开放才可见。这类工具一律走这一条，自报的归属不作数；
 *  - 其余工具：注册面盖过归属章，且所有者的清单为这件工具声明了开放。
 */
function offeredOnly(
  offered: OfferedTools,
  runToolOwnerOf: (tool: Tool) => string | undefined,
): (tools: readonly Tool[]) => readonly Tool[] {
  return (tools) =>
    tools.filter((tool) => {
      const runOwner = runToolOwnerOf(tool);
      if (runOwner !== undefined) {
        return offered.runOwners.has(runOwner);
      }
      return tool.owner !== undefined && offered.named.get(tool.owner)?.has(tool.name) === true;
    });
}

/**
 * 审批卡挂到认领的队尾：与越界申请、别的工具调用按到达顺序一张一张出。轮到时闸门已经不等了
 * （超时、撤回）就不出卡——出了也只会是一张没人认的卡。
 */
function queued(claim: PermissionClaim, responder: PermissionResponder): PermissionResponder {
  return (request, context) => {
    const turn = claim.permissionTail.then(() =>
      context.withdrawn?.aborted === true
        ? ({ type: 'permission', decision: 'cancelled' } as const)
        : responder(request, context),
    );
    claim.permissionTail = turn.catch(() => undefined);
    return turn;
  };
}

/** 逐项对应主运行的装配（`run-driver.ts` 的 `startRun`），只是没有模型、没有循环。 */
async function openRuntime(
  scope: PluginToolAccessScope,
  options: PluginSessionToolAccessOptions,
  usable: () => boolean,
): Promise<OpenedRuntime> {
  const { host, plugin, session, claim } = scope;
  const { sessionId } = session;
  const workspace = await host.workspaceOf(session.workspaceId);
  const runId = randomUUID();
  const sessionCtx = openSessionContext(workspace, { sessionId });
  const run = beginRun(sessionCtx, { runId });
  let pluginRun: ActivePluginRunContributions | undefined;
  const close = (): Promise<void> =>
    settleCleanup([() => pluginRun?.close(), () => run.dispose(), () => sessionCtx.dispose()], {
      message: 'Host 会话工具访问的运行层未能完整释放。',
    });
  try {
    const journal = host.journalOf(sessionId, runId);
    const exec = execConfigOf(host, workspace.scope.root, options.sandboxMode);
    const submit = { sessionId, sandboxMode: options.sandboxMode };
    // 工具从本次装配的配置里取的提问通道：与审批卡共用认领的队尾，收场时随认领撤下。
    const ask = claimInputResponder(host, sessionId, claim, journal, usable);
    const { wiring, enabledPluginIds, pluginGeneration, writableRootsByMode } = await runWiringOf({
      host,
      run,
      workspace,
      env: exec.env,
      submit,
      journal,
      ask,
    });
    const access = runtimeAccessOf(host, workspace.scope.root, submit, writableRootsByMode);
    const boundary = access.boundary;
    const base: Partial<AgentConfig> = {
      ...wiring,
      ...toolEnvironmentOf(host, sessionId, options.sandboxMode, exec),
      ...access,
      // 执行方的模型收图：工具按主模型收图装配（`ToolContext.imageInput`），图随结局交出。
      ...(options.imageInput === true ? { modelInputModalities: IMAGE_INPUT } : {}),
      approvalPolicy: host.security.policyFor({
        workspaceId: session.workspaceId,
        session: sessionCtx.log,
        unattended: false,
        requester: { owner: plugin.id, name: options.requester.name },
      }),
      ...(boundary === undefined ? {} : { boundaryForTools: () => boundary }),
      permission: queued(
        claim,
        hostPermissionResponder(
          host,
          sessionId,
          claimCardJournal(host, sessionId, claim, () => journal),
          { parked: (id) => claim.asks.add(id) },
        ),
      ),
      ask,
    };
    pluginRun = await activateScopedPluginRun(
      host,
      workspace.workspaceId,
      sessionId,
      runId,
      {
        run,
        config: base,
        environment: host.env,
        input: NO_INPUT_CHANNEL,
        // 运行附件自己发的事件照主运行那样转成帧；工具帧不在其中（分发时不给事件出口）。
        events: (event) => host.emitFrame(sessionId, journal.event(event)),
      },
      enabledPluginIds,
      pluginGeneration,
    );
    pluginGeneration.assertCurrent();
    const attached = pluginRun.config as AgentConfig;
    const scoped = pluginRun;
    const config: AgentConfig = {
      ...attached,
      toolFinalizers: [
        ...(attached.toolFinalizers ?? []),
        offeredOnly(offeredToolsOf(pluginGeneration), (tool) => scoped.runToolOwnerOf(tool)),
      ],
    };
    const runtime = createToolRuntime(run, config);
    await pluginRun.ready({ tools: runtime.tools }, config);
    pluginGeneration.assertCurrent();
    return { runtime, blobs: workspace.process.blobs, close };
  } catch (error) {
    await settleCleanup([close], {
      primary: error,
      message: 'Host 会话工具访问装配失败，且运行层未能完整释放。',
    });
    throw error;
  }
}

function entryOf(
  scope: PluginToolAccessScope,
  options: PluginSessionToolAccessOptions,
  usable: () => boolean,
): RuntimeEntry {
  const opened = openRuntime(scope, options, usable);
  return {
    opened,
    close() {
      // 装到一半也要关：等它装完再释放，装配本身失败的那一支已经自己收过场。
      void opened.then((one) => one.close()).catch(() => undefined);
    },
  };
}

/** 无人值守：没有工具可列，调用一律按无人可问结算。 */
const UNATTENDED: PluginSessionToolAccess = Object.freeze({
  list: async () => [],
  call: async () => toolRuntimeRefusal('no-channel'),
});

/** 收回认领时关掉它打开的全部工具运行时。 */
export function closeToolRuntimes(claim: ToolAccessClaim): void {
  for (const entry of claim.toolRuntimes.values()) {
    entry.close();
  }
  claim.toolRuntimes.clear();
}

export function pluginSessionTools(
  scope: PluginToolAccessScope,
  options: PluginSessionToolAccessOptions,
): PluginSessionToolAccess {
  const { host, plugin, claim } = scope;
  if (!declared(scope)) {
    throw new PluginSessionToolAccessUndeclaredError(plugin.id);
  }
  validated(options);
  if (options.unattended === true) {
    return UNATTENDED;
  }
  const { name, product } = options.requester;
  const requester = { name, ...(product === undefined ? {} : { product }), owner: plugin.id };
  const imageInput = options.imageInput === true;
  const key = JSON.stringify([options.sandboxMode, name, product ?? null, imageInput]);
  const usable = (): boolean => scope.stillOwned() && generationActive(host, plugin);

  /** 这份认领此刻可用的运行时；认领已收回、换绑或插件这一代不在运行即 `undefined`。 */
  const runtimeNow = async (): Promise<OpenedRuntime | undefined> => {
    if (!usable()) {
      return undefined;
    }
    let entry = claim.toolRuntimes.get(key);
    if (entry === undefined) {
      entry = entryOf(scope, options, usable);
      claim.toolRuntimes.set(key, entry);
    }
    try {
      const opened = await entry.opened;
      return usable() ? opened : undefined;
    } catch (error) {
      // 装配失败不留在表里：下一次调用重新装。
      if (claim.toolRuntimes.get(key) === entry) {
        claim.toolRuntimes.delete(key);
      }
      throw error;
    }
  };

  return Object.freeze({
    async list(): Promise<readonly PluginSessionToolDescriptor[]> {
      const opened = await runtimeNow();
      return opened === undefined ? [] : opened.runtime.tools.map(descriptorOf);
    },
    async call(toolName, input, callOptions): Promise<PluginSessionToolOutcome> {
      if (typeof callOptions?.callId !== 'string' || callOptions.callId.trim() === '') {
        invalid('callId');
      }
      const opened = await runtimeNow();
      if (opened === undefined) {
        return toolRuntimeRefusal('cancelled');
      }
      // 停止与收回认领中止的是认领上的那个信号；与调用方自己的撤回合并。
      const signal = AbortSignal.any([callOptions.signal, claim.permissions.signal]);
      const outcome = await opened.runtime.call(
        { callId: callOptions.callId, name: toolName, input },
        { signal, requester, revalidate: () => !signal.aborted && usable() },
      );
      if (outcome.approval !== undefined) {
        claim.asks.delete(outcome.approval.approvalId);
      }
      const images = imageInput ? await sessionToolImagesOf(outcome.result, opened.blobs) : [];
      return {
        status: outcome.status,
        result: outcome.result,
        ...(images.length === 0 ? {} : { images }),
      };
    },
  } satisfies PluginSessionToolAccess);
}
