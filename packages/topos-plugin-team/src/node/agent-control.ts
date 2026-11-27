import { stat } from 'node:fs/promises';
import path from 'node:path';

import { parseExpertConfig, type WorkspaceContext } from '@topos/core';
import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { parseAgentProfile, type AgentProfile } from '../agent-profile.js';
import { createNodeTeamSource, teamsDirOf } from './source.js';
import { createNodeAgentProfileSource, type AgentProfileSource } from './agent-profile-source.js';
import { probeA2aAgent } from './a2a-agent.js';
import { saveAgentAvatar } from './avatar-storage.js';
import { controlWorkspaceOf } from './control-workspace.js';
import { clearDefinitionReferences, mutateDefinition } from './definition-reference-store.js';

export const AGENT_CONTROL_METHODS = [
  'team.agents.list',
  'team.agents.save',
  'team.agents.remove',
  'team.agents.probe',
] as const;

function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, { rpcCode: -32602 });
  }
  return value;
}

function sourceOf(workspace: WorkspaceContext): AgentProfileSource {
  return createNodeAgentProfileSource({ dir: path.join(workspace.scope.paths.dir, 'agents') });
}

async function assertWorkdir(profile: AgentProfile): Promise<void> {
  const declared = [
    ...(profile.workdir === undefined ? [] : [profile.workdir]),
    ...(profile.extraDirs ?? []),
  ];
  for (const dir of declared) {
    const found = await stat(dir).catch(() => undefined);
    if (found === undefined || !found.isDirectory()) {
      throw new ControlError(
        'AGENT_WORKDIR_MISSING',
        `目录 ${dir} 在本机不存在，或不是一个目录。请确认路径无误，或先在本机创建它。`,
      );
    }
  }
}

function expertBodyOf(profile: AgentProfile): string {
  const body = `${JSON.stringify(
    {
      name: profile.expert,
      description: profile.description,
      displayName: profile.displayName,
      displayDescription: profile.description,
      tools: profile.runtime.kind === 'topos' ? profile.tools : [],
      mode: profile.writable ? 'workspace-write' : 'read-only',
    },
    null,
    2,
  )}\n`;
  parseExpertConfig(body, profile.expert);
  return body;
}

async function saveAgent(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ profile: AgentProfile }> {
  const raw = asRecord(params.profile, 'Agent 档案');
  const id = requiredString(raw, 'id');
  const upload = params.avatar === undefined ? undefined : asRecord(params.avatar, '头像数据');
  const avatar =
    upload === undefined
      ? optionalString(raw, 'avatar')
      : await saveAgentAvatar(workspace, id, upload);
  const prepared = { ...raw };
  delete prepared.avatar;
  if (avatar !== undefined) {
    prepared.avatar = avatar;
  }
  const profile = parseAgentProfile(JSON.stringify(prepared), id);
  await assertWorkdir(profile);
  if ((await sourceOf(workspace).load(id)) === null) {
    await clearDefinitionReferences(workspace, id);
  }
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.experts, `${profile.expert}.json`),
    expertBodyOf(profile),
  );
  await sourceOf(workspace).save(profile);
  return { profile };
}

async function teamsUsingExpert(workspace: WorkspaceContext, expert: string): Promise<string[]> {
  const source = createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) });
  const names = await source.list();
  const referenced = await Promise.all(
    names.map(async (name) => {
      const team = await source.load(name);
      return team !== null &&
        (team.leader === expert || team.members.some((member) => member.expert === expert))
        ? name
        : undefined;
    }),
  );
  return referenced.filter((name): name is string => name !== undefined);
}

async function removeAgent(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ id: string; removed: true }> {
  const id = requiredString(params, 'id');
  const source = sourceOf(workspace);
  const profile = await source.load(id);
  if (profile === null) {
    throw new ControlError(
      'AGENT_NOT_FOUND',
      `无法删除 Agent ${id}：配置可能已被移除。请刷新目录后重试。`,
    );
  }
  const references = await teamsUsingExpert(workspace, profile.expert);
  if (references.length > 0) {
    throw new ControlError(
      'AGENT_IN_USE',
      `Agent ${profile.displayName} 仍被以下小队使用：${references.join('、')}。请先编辑这些小队并移除该成员，再重试。`,
    );
  }
  const expertStillUsed = (await source.listProfiles()).some(
    (other) => other.id !== id && other.expert === profile.expert,
  );
  await clearDefinitionReferences(workspace, id);
  await source.remove(id);
  if (!expertStillUsed) {
    await workspace.process.docs.delete(
      path.join(workspace.scope.paths.experts, `${profile.expert}.json`),
    );
  }
  return { id, removed: true };
}

export async function handleAgentControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await controlWorkspaceOf(context, params);
  if (method === 'team.agents.list') {
    return { profiles: await sourceOf(workspace).listProfiles() };
  }
  if (method === 'team.agents.save') {
    const id = requiredString(asRecord(params.profile, 'Agent 档案'), 'id');
    return mutateDefinition(workspace, id, () => saveAgent(workspace, params));
  }
  if (method === 'team.agents.remove') {
    return mutateDefinition(workspace, requiredString(params, 'id'), () =>
      removeAgent(workspace, params),
    );
  }
  const tokenEnv = optionalString(params, 'bearerTokenEnv');
  const token = tokenEnv === undefined ? undefined : context.environment?.[tokenEnv];
  if (tokenEnv !== undefined && token === undefined) {
    throw new ControlError(
      'AGENT_CREDENTIAL_MISSING',
      `无法验证远程 Agent：环境变量 ${tokenEnv} 未设置。请在启动应用的环境中设置后重试。`,
    );
  }
  return probeA2aAgent(fetch, requiredString(params, 'agentCardUrl'), token);
}

export const agentControl = controlContribution(AGENT_CONTROL_METHODS, handleAgentControl);
