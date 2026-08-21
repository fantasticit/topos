import type { ExpertDisplay, ExpertName, WorkspaceContext } from '@topos/core';
import { expertDisplayOf, parseExpertConfig } from '@topos/core';
import {
  openBlackboard,
  parseTeamConfig,
  teamDisplayOf,
  type TeamDisplay,
} from '@topos/plugin-team';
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
): Promise<{ body: string | null; display?: TeamDisplay }> {
  const name = requiredString(params, 'name');
  const body = await teamSourceOf(workspace).load(name);
  if (body === null) {
    return { body: null };
  }
  const display = await teamDisplayFor(workspace, body, name);
  return { body, ...(display === undefined ? {} : { display }) };
}

/**
 * 一份团队的**展示面**（`topos-expert-market` 第 7 步）：一张列得出人名与职业的名单。
 *
 * **原文与名单一起给，不是二选一。** 解析不过时 `display` 缺席而 `body` 照给——
 * 界面得看得见那份坏的才改得动它（与工作流那一路同一条裁决）。给一份空名单是最坏的
 * 选择：屏幕上会是"这个团一个人都没有"，而配置里明明写着四位。
 *
 * 专家展示面**只取这个团点到的那几位**，不是整份目录：主理人那一行的职业只能来自
 * 他用的那个专家（配置里他只有一个专家名），而为了一行字去把整个专家目录读一遍，
 * 会让每次点开一张团队卡都变成一次全量扫描。
 */
async function teamDisplayFor(
  workspace: WorkspaceContext,
  body: string,
  name: string,
): Promise<TeamDisplay | undefined> {
  let config;
  try {
    config = parseTeamConfig(body, name);
  } catch {
    return undefined;
  }
  const referenced = [...new Set([config.leader, ...config.members.map((one) => one.expert)])];
  const entries = await Promise.all(
    referenced.map(async (expert) => expertDisplayFor(workspace, expert)),
  );
  return teamDisplayOf(
    config,
    new Map(entries.filter((entry): entry is [ExpertName, ExpertDisplay] => entry !== undefined)),
  );
}

/**
 * 一位专家的展示面。**取不到就没有**——名单里那一行退回显示专家标识，
 * 而不是让整张团队卡打不开。团队引用了一个不存在的专家是一种真实状态
 * （`assertTeamExpertsExist` 在召集那一刻才报它），界面在那之前照样要画得出来。
 */
async function expertDisplayFor(
  workspace: WorkspaceContext,
  expert: ExpertName,
): Promise<[ExpertName, ExpertDisplay] | undefined> {
  const text = await workspace.experts.load(expert).catch(() => null);
  if (text === null) {
    return undefined;
  }
  try {
    return [expert, expertDisplayOf(parseExpertConfig(text, expert))];
  } catch {
    return undefined;
  }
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
