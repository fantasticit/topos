import type { WorkspaceContext } from '@topos/core';
import { openBlackboard } from '@topos/plugin-team';
import { TEAM_FILE_NAME } from '@topos/plugin-team/node';

import { listNamedDirs } from './assets.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';
import { readSessionTeam, writeSessionTeam } from './session-team.js';
import { teamSourceOf } from './team-source.js';

export async function handleTeam(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  if (method === 'team.list') {
    return listTeams(host, workspace);
  }
  if (method === 'team.current') {
    return {
      // `null` 而不是缺席：界面要能把"不带团队"画成一个选中项，
      // 而"这个字段没有"在 JSON 里与"值是空"是同一种形态。
      name:
        (await readSessionTeam(workspace, requiredString(params, 'sessionId'), host.env)) ?? null,
    };
  }
  if (method === 'team.select') {
    return selectTeam(host, workspace, params);
  }
  if (method === 'team.read') {
    return readTeam(workspace, params);
  }
  return readBlackboard(workspace, params);
}

/**
 * 可选的团队分两份报，**不合成一份**。
 *
 * `names` 仍然是扫目录得到的那一份，一个字没变（原注释的理由继续成立：界面要看得见
 * 坏模板才能去修，也不该把内置团队混进工作区自己那一份），它的消费者不必跟着改。
 *
 * `builtin` 是新加的：选择器要的是"我能选什么"，而包自带的那几个是真的召集得起来的
 * ——不列出来，一个新工作区里选择器是空的，用户仍然测不到团队。合成一份就分不出
 * "这个团队在不在我的工作区里"，而那正是原来那条注释守着的东西。
 */
async function listTeams(
  host: ToposHost,
  workspace: WorkspaceContext,
): Promise<{ names: string[]; builtin: string[] }> {
  const names = await listNamedDirs(host.process.docs, workspace.scope.paths.teams, TEAM_FILE_NAME);
  const own = new Set(names);
  const all = await teamSourceOf(workspace).list();
  return { names: [...names], builtin: all.filter((name) => !own.has(name)) };
}

/**
 * 记下这条会话带哪个团队。`name` 为 `null` 即显式选"不带"。
 *
 * **不存在的团队当场拒**，并列出可选项：静默退回单人会话会让用户以为自己在带队，
 * 而黑板上一个字都不会有（`run-driver.ts` 那条注释早就预言过这件事）。
 *
 * 判定放在这里而不是 `session-team.ts`：那一层只管存取，而这里手边就有工作区。
 * 两处都判必然漂移出两套结论。
 */
async function selectTeam(
  host: ToposHost,
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ name: string | null }> {
  const sessionId = requiredString(params, 'sessionId');
  const raw = params.name;
  const name = typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : undefined;
  if (name !== undefined && (await teamSourceOf(workspace).load(name)) === null) {
    const listed = await listTeams(host, workspace);
    const available = [...listed.names, ...listed.builtin];
    throw new HostError(
      'TEAM_NOT_FOUND',
      `没有名为 ${name} 的团队。${
        available.length === 0
          ? '这个工作区里一个团队都没有登记。'
          : `可选的是：${available.join(' / ')}。`
      }`,
    );
  }
  await writeSessionTeam(workspace, sessionId, name);
  return { name: name ?? null };
}

/**
 * 一个团队的团章原文。
 *
 * 走 `teamSourceOf(workspace)`（**叠加过内置那一层**）而不是直接读工作区目录：只认工作区
 * 目录的话，一个新工作区里包自带的那几个团队每一张卡都点不开，而它们恰恰是用户
 * 唯一召集得起来的。
 *
 * **读不到给 `null`，不给空串**：空串会被上游当成"这个团队的团章是空的"，
 * 而那与"根本没有这个团队"是两件事，界面的下一步也不同。
 */
async function readTeam(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ body: string | null }> {
  return { body: await teamSourceOf(workspace).load(requiredString(params, 'name')) };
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
