import { connectorState } from './mcp-connectors/state.js';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { managedMcpClientFactory } from './connectors/managed-tools.js';
import type { InputResponder } from '@topos/core';
import type { McpServiceRequirement } from '@topos/core/protocol';
import { openMcpRuntime } from '@topos/plugin-mcp';

import type { ToposHost } from './host.js';
import { kernelExpertPackagesOf } from './kernel-plugins.js';
import { readSessionSummon } from './session-team.js';
import { summonedPackageOf } from './summon.js';
import { enabledCapabilitiesOf, readHostMcpConfig } from './run-host-tools.js';
import { drainAfterRun } from './run-queue.js';
import { serviceToolsAvailable, waitForMcpServices } from './mcp-setup.js';
import type { RunSubmit } from './types.js';

const activeSetups = new WeakMap<ToposHost, Set<() => void>>();

function reviewedKey(workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>, sessionId: string) {
  return join(workspace.scope.paths.sessions, sessionId, 'mcp-setup-reviewed.json');
}

/**
 * MCP 配置提示是任务级入口，不是逐轮闸门。用户已经配置或明确跳过之后，同一任务后续
 * 每轮都再问一次只会打断工作；标记落在会话目录，重启宿主后也仍然认得这次选择。
 */
async function mcpSetupReviewed(
  workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>,
  sessionId: string,
): Promise<boolean> {
  try {
    const raw = await workspace.process.docs.read(reviewedKey(workspace, sessionId));
    if (raw === null) {
      return false;
    }
    const value = JSON.parse(raw) as { version?: unknown; reviewed?: unknown };
    return value.version === 1 && value.reviewed === true;
  } catch (error) {
    process.stderr.write(`MCP 配置提示状态未能读取：${String(error)}\n`);
    return false;
  }
}

async function markMcpSetupReviewed(
  workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>,
  sessionId: string,
): Promise<void> {
  await workspace.process.docs.write(
    reviewedKey(workspace, sessionId),
    `${JSON.stringify({ version: 1, reviewed: true }, null, 2)}\n`,
  );
}

/** 偏好写盘失败不影响当前轮继续；最坏只是下一轮再次询问。 */
async function rememberMcpSetupReview(
  workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>,
  sessionId: string,
): Promise<void> {
  try {
    await markMcpSetupReviewed(workspace, sessionId);
  } catch (error) {
    process.stderr.write(`MCP 配置提示状态未能保存：${String(error)}\n`);
  }
}

/** 准备阶段尚无 RunContext，关闭宿主时由组合根显式收回等待。 */
export function stopMcpSetups(host: ToposHost): void {
  for (const stop of activeSetups.get(host) ?? []) {
    stop();
  }
  activeSetups.delete(host);
}

/** 配置等待不占运行名额；完成后仍走原队列的预算与串行约束。 */
export async function deferMcpSetup(host: ToposHost, submit: RunSubmit): Promise<boolean> {
  if (submit.mcpSetupComplete === true || submit.preapproval !== undefined) {
    return false;
  }
  const workspace = await host.workspaceOf(host.sessions.require(submit.sessionId).workspaceId);
  if (await mcpSetupReviewed(workspace, submit.sessionId)) {
    return false;
  }
  const ref = await readSessionSummon(workspace, submit.sessionId, host.env);
  if (ref === undefined) {
    return false;
  }
  const pkg = summonedPackageOf(await kernelExpertPackagesOf(host), ref);
  const services = pkg?.manifest.mcpServices ?? [];
  if (services.length === 0) {
    return false;
  }
  const controller = new AbortController();
  const { sessionId } = submit;
  const abort = (reason: string) => {
    controller.abort(reason);
    host.requests.dropSession(sessionId);
  };
  const stop = () => abort('宿主已关闭');
  const active = activeSetups.get(host) ?? new Set<() => void>();
  active.add(stop);
  activeSetups.set(host, active);
  host.sessions.bindAbort(sessionId, abort);
  host.emitStatus(sessionId, 'running');
  const journal = host.journalOf(sessionId, randomUUID());
  const ask: InputResponder = async (request) => {
    const id = randomUUID();
    // 先登记再广播，客户端收到后立即应答也不会丢失。
    const reply = host.requests.parkInput(sessionId, id, request);
    host.emitFrame(sessionId, journal.request(id, request));
    host.emitStatus(sessionId, 'needs-input');
    return reply;
  };
  const probe = async (service: McpServiceRequirement) => {
    const config = await readHostMcpConfig(host, await enabledCapabilitiesOf(host));
    const servers = config.servers.filter(
      (entry) => entry.id === service.serverId && entry.enabled,
    );
    if (servers.length === 0) {
      return false;
    }
    const runtime = await openMcpRuntime(
      { ...config, servers },
      {
        workspaceRoot: workspace.scope.root,
        clientFactory: managedMcpClientFactory(
          connectorState(host).registry,
          join(host.process.home, 'users', host.userId, 'integrations'),
          host.process.docs,
        ),
        environment: host.env,
        signal: controller.signal,
      },
    );
    try {
      return serviceToolsAvailable(
        service,
        runtime.tools.map((tool) => tool.name),
      );
    } finally {
      await runtime.close();
    }
  };
  // 异步拥有整个等待周期：提交 RPC 立即结束，不会被用户填写配置的时间拖到超时。
  void waitForMcpServices(services, { probe, ask, signal: controller.signal })
    .then(async () => {
      controller.signal.throwIfAborted();
      await rememberMcpSetupReview(workspace, sessionId);
      controller.signal.throwIfAborted();
      host.sessions.requeueFront(sessionId, {
        ...submit,
        id: submit.inputId ?? randomUUID(),
        mcpSetupComplete: true,
      });
      host.emitQueue(sessionId);
    })
    .catch((error: unknown) => {
      if (!controller.signal.aborted && host.sessions.get(sessionId) !== undefined) {
        host.emitStatus(sessionId, 'error', error instanceof Error ? error.message : String(error));
      }
    })
    .finally(() => {
      active.delete(stop);
      host.requests.dropSession(sessionId);
      host.dropJournal(sessionId);
      if (host.process.disposed || host.sessions.get(sessionId) === undefined) {
        return;
      }
      if (controller.signal.aborted) {
        host.emitStatus(sessionId, 'idle', undefined, true);
      }
      drainAfterRun(host, sessionId);
    });
  return true;
}
