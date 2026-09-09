import path from 'node:path';

import { parseExpertConfig } from '@topos/core';
import { parseAgentProfile, type AgentProfile } from '@topos/plugin-team';
import {
  createNodeAgentProfileSource,
  discoverLocalAgents,
  probeA2aAgent,
} from '@topos/plugin-team/node';

import { writeExpert } from './assets.js';
import { definedEnvironment } from './agent-delegate.js';
import { BRAND_NAME } from './brand.js';
import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { asRecord, optionalString, requiredString } from './json-rpc.js';

export const AGENT_METHODS = [
  'agent.list',
  'agent.save',
  'agent.local.discover',
  'agent.remote.probe',
] as const;

function sourceOf(workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>) {
  return createNodeAgentProfileSource({ dir: path.join(workspace.scope.paths.dir, 'agents') });
}

const WRITE_TOOLS = new Set(['Write', 'Edit']);

function expertModeOf(profile: AgentProfile): 'read-only' | 'workspace-write' {
  return profile.tools.some((tool) => WRITE_TOOLS.has(tool)) ? 'workspace-write' : 'read-only';
}

function normalizedProfileOf(profile: AgentProfile): AgentProfile {
  return { ...profile, tools: profile.tools.filter((tool) => tool !== 'apply_patch') };
}

async function listAgents(workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>) {
  const source = sourceOf(workspace);
  const profiles = await Promise.all((await source.list()).map((id) => source.load(id)));
  return { profiles: profiles.filter((profile): profile is AgentProfile => profile !== null) };
}

async function saveAgent(
  host: ToposHost,
  workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>,
  params: Record<string, unknown>,
) {
  const raw = asRecord(params.profile, 'Agent 档案');
  const id = requiredString(raw, 'id');
  const profile = normalizedProfileOf(parseAgentProfile(JSON.stringify(raw), id));
  const expertBody = `${JSON.stringify(
    {
      name: profile.expert,
      description: profile.description,
      displayName: profile.displayName,
      displayDescription: profile.description,
      tools: profile.tools,
      mode: expertModeOf(profile),
    },
    null,
    2,
  )}\n`;
  parseExpertConfig(expertBody, profile.expert);
  await writeExpert(host.process.docs, workspace.scope.paths, profile.expert, expertBody);
  await sourceOf(workspace).save(profile);
  return { profile };
}

async function probeRemote(host: ToposHost, params: Record<string, unknown>) {
  const tokenEnv = optionalString(params, 'bearerTokenEnv');
  const token = tokenEnv === undefined ? undefined : host.env[tokenEnv];
  if (tokenEnv !== undefined && token === undefined) {
    throw new HostError(
      'AGENT_CREDENTIAL_MISSING',
      `无法验证远程 Agent：环境变量 ${tokenEnv} 未设置。请在启动 ${BRAND_NAME} 的环境中设置后重试。`,
    );
  }
  return probeA2aAgent(fetch, requiredString(params, 'agentCardUrl'), token);
}

export async function handleAgent(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  if (method === 'agent.list') {
    return listAgents(workspace);
  }
  if (method === 'agent.save') {
    return saveAgent(host, workspace, params);
  }
  if (method === 'agent.local.discover') {
    return {
      candidates: await discoverLocalAgents({
        runner: host.process.runner,
        cwd: workspace.scope.root,
        env: definedEnvironment(host.env),
      }),
    };
  }
  return probeRemote(host, params);
}
