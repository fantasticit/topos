import { rm } from 'node:fs/promises';
import path from 'node:path';

import {
  expertDisplayOf,
  isSafePathSegment,
  parseExpertConfig,
  type ExpertDisplay,
  type ExpertName,
  type WorkspaceContext,
} from '@topos/core';
import {
  asRecord,
  ControlError,
  requiredString,
  type ControlContribution,
} from '@topos/core/plugin-control';
import { workRootOf } from '@topos/plugin-work';

import { teamDisplayOf } from '../display.js';
import {
  blackboardReaderOf,
  openBlackboardCursors,
  type BlackboardCursor,
} from '../blackboard-cursor.js';
import { openBlackboard } from '../blackboard.js';
import { parseTeamConfig } from '../parse.js';
import { serializeTeamConfig } from '../serialize.js';
import type { TeamConfig } from '../types.js';
import type { TeamControlHost } from './agent-control-host.js';
import { saveTeamAvatar } from './avatar-storage.js';
import { createNodeTeamSource, teamsDirOf } from './source.js';

export const TEAM_CONTROL_METHODS = [
  'team.save',
  'team.read',
  'team.remove',
  'team.blackboard.read',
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

async function workspaceOf(
  host: TeamControlHost,
  params: Record<string, unknown>,
): Promise<WorkspaceContext> {
  const id = optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId;
  if (id === undefined) {
    throw new ControlError('WORKSPACE_REQUIRED', '请先选择一个工作空间后重试。');
  }
  return host.workspaceOf(id);
}

async function saveTeam(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ name: string }> {
  const raw = asRecord(params.config, 'Agent 小队配置');
  const name = requiredString(raw, 'name');
  const upload = params.avatar === undefined ? undefined : asRecord(params.avatar, '头像数据');
  const avatar =
    upload === undefined
      ? optionalString(raw, 'avatar')
      : await saveTeamAvatar(workspace, name, upload);
  const prepared = { ...raw };
  delete prepared.avatar;
  if (avatar !== undefined) {
    prepared.avatar = avatar;
  }
  const config = parseTeamConfig(serializeTeamConfig(prepared as unknown as TeamConfig), name);
  const source = createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) });
  if (source.save === undefined) {
    throw new ControlError(
      'TEAM_READ_ONLY',
      '当前工作空间不能保存 Agent 小队。请切换到可写工作空间后重试。',
    );
  }
  await source.save(name, config);
  return { name };
}

async function readTeam(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{
  body: string | null;
  config?: TeamConfig;
  display?: ReturnType<typeof teamDisplayOf>;
}> {
  const name = requiredString(params, 'name');
  const config = await createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) }).load(name);
  return config === null
    ? { body: null }
    : {
        body: config.charter,
        config,
        display: teamDisplayOf(config, await expertDisplaysOf(workspace, config)),
      };
}

async function expertDisplaysOf(
  workspace: WorkspaceContext,
  config: TeamConfig,
): Promise<ReadonlyMap<ExpertName, ExpertDisplay>> {
  const names = new Set<ExpertName>([
    config.leader,
    ...config.members.map((member) => member.expert),
  ]);
  const entries = await Promise.all(
    [...names].map(async (name) => {
      const body = await workspace.experts.load(name).catch(() => null);
      if (body === null) {
        return undefined;
      }
      try {
        return [name, expertDisplayOf(parseExpertConfig(body, name))] as const;
      } catch {
        return undefined;
      }
    }),
  );
  return new Map(
    entries.filter((entry): entry is readonly [ExpertName, ExpertDisplay] => entry !== undefined),
  );
}

async function removeTeam(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ id: string; removed: true }> {
  const id = requiredString(params, 'id');
  if (!isSafePathSegment(id)) {
    throw new ControlError('INVALID_PARAMS', `小队名称不合法：${id}`, { rpcCode: -32602 });
  }
  const source = createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) });
  if ((await source.load(id)) === null) {
    throw new ControlError(
      'TEAM_NOT_FOUND',
      `无法删除 Agent 小队 ${id}：配置可能已被移除。请刷新目录后重试。`,
    );
  }
  await rm(path.join(teamsDirOf(workspace.scope.paths), id), { recursive: true });
  return { id, removed: true };
}

function optionalNumber(params: Record<string, unknown>, field: string): number | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是数字。`, { rpcCode: -32602 });
  }
  return value;
}

export async function readBlackboard(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{
  topics: string[];
  entries: { seq: number; by: string; topic: string; content: string; at: number }[];
  cursor: BlackboardCursor;
}> {
  const team = requiredString(params, 'team');
  const workRoot = workRootOf(workspace.scope.dir);
  const store = workspace.process.storage.createEventStore(workRoot, {
    recoverDuplicateSequences: ['blackboard'],
  });
  const blackboard = openBlackboard({ team, store });
  const cursors = openBlackboardCursors({
    docs: workspace.process.docs,
    root: workRoot,
    team,
  });
  const topic = optionalString(params, 'topic');
  const by = optionalString(params, 'by');
  const sinceSeq = optionalNumber(params, 'sinceSeq');
  const limit = optionalNumber(params, 'limit');
  const [topics, posted, cursor] = await Promise.all([
    blackboard.topics(),
    blackboard.read({
      ...(topic === undefined ? {} : { topic }),
      ...(by === undefined ? {} : { by }),
      ...(sinceSeq === undefined ? {} : { sinceSeq }),
      ...(limit === undefined ? {} : { limit }),
    }),
    cursors.read(blackboardReaderOf({ team, role: 'leader' })),
  ]);
  return {
    topics: [...topics],
    entries: posted.map((entry) => ({
      seq: entry.seq,
      by: entry.by,
      topic: entry.topic,
      content: entry.content,
      at: entry.at,
    })),
    cursor,
  };
}

export async function handleTeamControl(
  host: TeamControlHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await workspaceOf(host, params);
  if (method === 'team.save') {
    return saveTeam(workspace, params);
  }
  if (method === 'team.read') {
    return readTeam(workspace, params);
  }
  if (method === 'team.remove') {
    return removeTeam(workspace, params);
  }
  if (method === 'team.blackboard.read') {
    return readBlackboard(workspace, params);
  }
  throw new ControlError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
}

export const teamControl = {
  methods: TEAM_CONTROL_METHODS,
  handle: handleTeamControl,
} satisfies ControlContribution<TeamControlHost>;
