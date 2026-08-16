import { openBlackboard, type WorkspaceContext } from '@topos/core';

import { listNamedDirs } from './assets.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';

/** 与 `listNamedDirs` 对齐的字面量；core 不转出 `TEAM_FILE_NAME`。 */
const TEAM_FILE_NAME = 'TEAM.md';

export async function handleTeam(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  if (method === 'team.list') {
    /*
     * **扫目录，不走 `workspace.teams.list()`。**
     *
     * 那个来源叠了包自带团队，并且是给模型准备的。界面要看得见坏模板才能去修，
     * 也不得把内置团队混进工作区自己的那一份。
     */
    const names = await listNamedDirs(
      host.process.docs,
      workspace.scope.paths.teams,
      TEAM_FILE_NAME,
    );
    return { names: [...names] };
  }
  return readBlackboard(workspace, params);
}

async function readBlackboard(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{
  topics: string[];
  entries: { seq: number; by: string; topic: string; content: string; at: number }[];
}> {
  const team = requiredString(params, 'team');
  // 与工具面同一处：换一条盘路径，界面读到的就不是成员写下的那块黑板。
  const store = workspace.process.storage.createEventStore(workspace.scope.paths.work);
  const blackboard = openBlackboard({ team, store });
  const query = queryOf(params);
  const [topics, posted] = await Promise.all([blackboard.topics(), blackboard.read(query)]);
  return {
    topics: [...topics],
    entries: posted.map((entry) => ({
      seq: entry.seq,
      by: entry.by,
      topic: entry.topic,
      content: entry.content,
      at: entry.at,
    })),
  };
}

function queryOf(params: Record<string, unknown>): {
  topic?: string;
  by?: string;
  sinceSeq?: number;
  limit?: number;
} {
  const topic = optionalString(params, 'topic');
  const by = optionalString(params, 'by');
  const sinceSeq = optionalNumber(params, 'sinceSeq');
  const limit = optionalNumber(params, 'limit');
  return {
    ...(topic === undefined ? {} : { topic }),
    ...(by === undefined ? {} : { by }),
    ...(sinceSeq === undefined ? {} : { sinceSeq }),
    ...(limit === undefined ? {} : { limit }),
  };
}

function optionalNumber(params: Record<string, unknown>, field: string): number | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new HostError('INVALID_PARAMS', `${field} 必须是数字。`, { rpcCode: -32602 });
  }
  return value;
}

function failWorkspace(): never {
  throw new HostError('NO_WORKSPACE', '没有选中的工作区。');
}
