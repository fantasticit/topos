import { join } from 'node:path';

import type { InputResponder } from '@topos/core';
import type { PluginRunPreparation, PluginRunPreparationContext } from '@topos/plugin-node-api';

import { mcpIntegrationRoot } from './user-scope.js';
import { connectorRegistryOf, managedMcpClientFactory } from './managed-client.js';
import { readMcpConfig } from './manage.js';
import {
  MCP_EXPERT_EXTENSION_KEY,
  mcpServiceRequirementsOf,
  type McpServiceRequirement,
} from './requirements.js';
import { openMcpRuntime } from './runtime.js';

const MCP_SETUP_SURFACE_ID = 'setup-request';

function reviewedKey(context: PluginRunPreparationContext): string {
  return join(context.workspace.scope.paths.sessions, context.sessionId, 'mcp-setup-reviewed.json');
}

async function setupReviewed(context: PluginRunPreparationContext): Promise<boolean> {
  try {
    const raw = await context.workspace.process.docs.read(reviewedKey(context));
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

async function rememberSetupReview(context: PluginRunPreparationContext): Promise<void> {
  try {
    await context.workspace.process.docs.write(
      reviewedKey(context),
      `${JSON.stringify({ version: 1, reviewed: true }, null, 2)}\n`,
    );
  } catch (error) {
    process.stderr.write(`MCP 配置提示状态未能保存：${String(error)}\n`);
  }
}

/** 插件自行判断本轮是否需要等待服务配置；平台只调度返回的通用等待任务。 */
export async function planMcpRunPreparation(
  context: PluginRunPreparationContext,
): Promise<PluginRunPreparation | undefined> {
  if (!capabilityEnabled(context.environment.TOPOS_MCP) || (await setupReviewed(context))) {
    return undefined;
  }
  const selected = context.expertPackages.find(
    (entry) => entry.manifest.id === context.selectedExpertPackageId,
  );
  const services = mcpServiceRequirementsOf(selected?.manifest.extensions ?? {});
  if (services.length === 0) {
    return undefined;
  }
  return {
    async wait(): Promise<void> {
      await waitForMcpServices(services, {
        probe: (service) => probeService(context, service),
        ask: context.input,
        signal: context.signal,
      });
      await rememberSetupReview(context);
    },
  };
}

async function probeService(
  context: PluginRunPreparationContext,
  service: McpServiceRequirement,
): Promise<boolean> {
  const config = await readMcpConfig(context.workspace.process.docs);
  const servers = config.servers.filter((entry) => entry.id === service.serverId && entry.enabled);
  if (servers.length === 0) {
    return false;
  }
  const platform = {
    runtime: context.workspace.process,
    ...(context.extensionSlots === undefined ? {} : { extensionSlots: context.extensionSlots }),
  };
  const runtime = await openMcpRuntime(
    { ...config, servers },
    {
      workspaceRoot: context.workspace.scope.root,
      clientFactory: managedMcpClientFactory(
        platform,
        connectorRegistryOf(platform),
        mcpIntegrationRoot(context.workspace.process, context.workspace.userId),
      ),
      environment: context.environment,
      signal: context.signal,
    },
  );
  try {
    // 按服务器报告的工具名判，不按工具表：deferred 服务器在工具表里只有一件入口工具。
    return serviceToolsAvailable(
      service,
      runtime.servers.flatMap((server) => server.tools),
    );
  } finally {
    await runtime.close();
  }
}

/** 客户端只能报告已配置；是否真的可用始终由插件重新验证。 */
export async function waitForMcpServices(
  services: readonly McpServiceRequirement[],
  options: {
    readonly probe: (service: McpServiceRequirement) => Promise<boolean>;
    readonly ask: InputResponder;
    readonly signal: AbortSignal;
  },
): Promise<void> {
  for (const service of services) {
    options.signal.throwIfAborted();
    while (!(await options.probe(service))) {
      options.signal.throwIfAborted();
      const reply = await options.ask(
        {
          type: 'input',
          prompt: `此任务需要连接「${service.name}」。请配置服务地址或启动命令，连接通过后将自动继续原任务。也可暂时跳过，先完成不依赖此服务的部分。`,
          configuration: {
            pluginId: MCP_EXPERT_EXTENSION_KEY,
            surfaceId: MCP_SETUP_SURFACE_ID,
            payload: { service },
          },
          choices: [
            { id: 'ready', label: '已配置，检查并继续' },
            { id: 'skip', label: '暂时跳过' },
          ],
          allowCustom: false,
        },
        { signal: options.signal },
      );
      options.signal.throwIfAborted();
      if (reply.outcome !== 'answered' || reply.choiceId !== 'ready') {
        break;
      }
    }
  }
  options.signal.throwIfAborted();
}

export function serviceToolsAvailable(
  service: McpServiceRequirement,
  names: readonly string[],
): boolean {
  return service.toolPatterns.every((pattern) =>
    names.some((name) =>
      pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern,
    ),
  );
}

function capabilityEnabled(raw: string | undefined): boolean {
  if (raw === undefined) {
    return true;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized !== '0' && normalized !== 'false' && normalized !== 'off' && normalized !== '';
}
