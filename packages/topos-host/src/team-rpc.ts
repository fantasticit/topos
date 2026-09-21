import type { ExpertDisplay, ExpertName, WorkspaceContext } from '@topos/core';
import { expertDisplayOf, parseExpertConfig } from '@topos/core';
import {
  blackboardReaderOf,
  openBlackboard,
  openBlackboardCursors,
  teamDisplayOf,
  parseTeamConfig,
  serializeTeamConfig,
  type BlackboardCursor,
  type TeamConfig,
  type TeamDisplay,
} from '@topos/plugin-team';
import { TEAM_FILE_NAME } from '@topos/plugin-team/node';

import { listNamedDirs } from './assets.js';
import { saveTeamAvatar } from './avatar-upload.js';
import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { asRecord, optionalString, requiredString } from './json-rpc.js';
import { readSessionSummon } from './session-team.js';
import { applySummon } from './summon.js';
import { teamNotFoundMessage, teamSourceOf } from './team-source.js';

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
    const summoned = await readSessionSummon(
      workspace,
      requiredString(params, 'sessionId'),
      host.env,
    );
    return {
      /*
       * `null` 而不是缺席：界面要能把"不带团队"画成一个选中项，
       * 而"这个字段没有"在 JSON 里与"值是空"是同一种形态。
       *
       * **召唤了一位专家时这里也是 `null`**，因为那时确实没有团队（互斥，D4）。
       * 这一条是给旧界面留的门：它只认得团队，而"带着专家"这件事它说不出口——
       * 报一个专家名给它，它会把那个名字当团队去 `team.read`，然后画一张打不开的卡。
       * 界面要看得见另一半，走 `summon.current`。
       */
      name: summoned?.kind === 'team' ? summoned.id : null,
    };
  }
  if (method === 'team.select') {
    return selectTeam(host, workspace, params);
  }
  if (method === 'team.save') {
    return saveTeam(workspace, params);
  }
  if (method === 'team.read') {
    return readTeam(workspace, params);
  }
  return readBlackboard(workspace, params);
}

async function saveTeam(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ name: string }> {
  const raw = asRecord(params.config, 'Agent 小队配置');
  const name = requiredString(raw, 'name');
  const pending = params.avatar;
  const upload = pending === undefined ? undefined : asRecord(pending, '头像数据');
  const savedAvatar =
    upload === undefined
      ? optionalString(raw, 'avatar')
      : (
          await saveTeamAvatar(
            workspace,
            name,
            requiredString(upload, 'mediaType'),
            requiredString(upload, 'bytes'),
          )
        ).avatar;
  const prepared = { ...raw };
  delete prepared.avatar;
  if (savedAvatar !== undefined) {
    prepared.avatar = savedAvatar;
  }
  const config = parseTeamConfig(serializeTeamConfig(prepared as unknown as TeamConfig), name);
  const source = teamSourceOf(workspace);
  if (source.save === undefined) {
    throw new HostError(
      'TEAM_READ_ONLY',
      '当前工作空间不能保存 Agent 小队。请切换到可写工作空间后重试。',
    );
  }
  await source.save(name, config);
  return { name };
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
): Promise<{ names: string[]; builtin: string[]; displays: ListedTeamDisplay[] }> {
  const names = await listNamedDirs(host.process.docs, workspace.scope.paths.teams, TEAM_FILE_NAME);
  const own = new Set(names);
  const source = teamSourceOf(workspace);
  const all = await source.list();
  return {
    names: [...names],
    builtin: all.filter((name) => !own.has(name)),
    displays: await teamDisplaysOf(source, [...new Set([...names, ...all])]),
  };
}

/** 清单里一个团队的展示面。**两栏都可缺席**——团章坏掉时只剩名字。 */
interface ListedTeamDisplay {
  readonly name: string;
  readonly displayName?: string;
  readonly description?: string;
}

/**
 * 每个团队叫什么、一句话是什么。
 *
 * **与专家那一档同一条路数**（`listExpertsForUi`）：清单上写的必须是团队自己声明的
 * 名字，而不是它的目录名。少了这一份，`/` 里团队那一分区就是一排 `gpt-researcher-team`
 * 这样的标识，而同一份清单里专家那几行有中文名——一类有名字、一类只有标识。
 *
 * **解析不出来的那一个只报名字，不整份塌掉、也不让它消失**（与 `describedList` 同一条
 * 裁决）：一份坏掉的团章正是用户最需要看见、以便去修的那一个。
 *
 * `experts` 不递进去：`teamDisplayOf` 只在主理人那一行用它，而这份清单不列成员——
 * 为一份清单去把整个专家目录读一遍不划算（那条降级写在 `teamDisplayOf` 自己的注释里）。
 */
async function teamDisplaysOf(
  source: { load(name: string): Promise<TeamConfig | null> },
  names: readonly string[],
): Promise<ListedTeamDisplay[]> {
  return Promise.all(
    names.map(async (name) => {
      const config = await source.load(name).catch(() => null);
      if (config === null) {
        return { name };
      }
      const display = teamDisplayOf(config);
      return {
        name,
        ...(display.displayName === undefined ? {} : { displayName: display.displayName }),
        ...(display.displayDescription === undefined
          ? {}
          : { description: display.displayDescription }),
      };
    }),
  );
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
    throw new HostError('TEAM_NOT_FOUND', teamNotFoundMessage(name, available));
  }
  /*
   * **落的是判别联合那一支**（`topos-expert-market` D4）：这个字段现在也装得下
   * 「带着一位专家」，而选团队自然就把专家清掉了——互斥不是一条要记得写的规则，
   * 是这个字段只有一个位置。
   */
  await applySummon(
    host,
    workspace,
    sessionId,
    name === undefined ? undefined : { kind: 'team', id: name },
  );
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
): Promise<{ body: string | null; config?: TeamConfig; display?: TeamDisplay }> {
  const name = requiredString(params, 'name');
  /*
   * **来源现在吐 `TeamConfig`，不吐原文**（`plugin-team` 的 `TeamSource`）：随仓预制的
   * 团队住在专家包里，它没有、也不该有一份 `TEAM.md` 形态的原文（口子 ⑭）。
   *
   * `body` 因此改成**团章**——这个字段本来就叫「一个团队的团章原文」，界面拿它当
   * markdown 渲染，而团章正是那份要给人读的东西。代价如实说：`<ws>/teams/` 里那份
   * `TEAM.md` 的 frontmatter 与成员行不再原样出现在卡片上，它们现在只经 `display`
   * 那一份结构化名单露出来；而一份**读不出来**的 `TEAM.md` 从「原文照给、名单缺席」
   * 变成整张卡打不开（`load` 会抛）。这一条记进报告。
   */
  const config = await teamSourceOf(workspace).load(name);
  if (config === null) {
    return { body: null };
  }
  const display = await teamDisplayFor(workspace, config);
  return { body: config.charter, config, display };
}

/**
 * 一份团队的**展示面**（`topos-expert-market` 第 7 步）：一张列得出人名与职业的名单。
 *
 * **解析那一步搬进来源了**（`TeamSource.load` 现在吐 `TeamConfig`），因此这里拿到的
 * 一定是一份读得懂的配置，不再有"解析不过就把名单省掉"这一档——读不出来的那一份
 * 在 `load` 那里就抛了，`readTeam` 上的注释记着这个代价。
 *
 * 专家展示面**只取这个团点到的那几位**，不是整份目录：主理人那一行的职业只能来自
 * 他用的那个专家（`TEAM.md` 那一路他只有一个专家名），而为了一行字去把整个专家目录
 * 读一遍，会让每次点开一张团队卡都变成一次全量扫描。
 *
 * **专家团包那一路查不到东西，那是对的**：包里的主理人与成员都不是
 * `<ws>/experts/*.json`，他们的人名与职业已经由清单的 `members[]` 直接落在
 * `TeamConfig` 上了（`teamFromExpertPackage`），`teamDisplayOf` 的回退链原样接住。
 */
export async function teamDisplayFor(
  workspace: WorkspaceContext,
  config: TeamConfig,
): Promise<TeamDisplay> {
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

/**
 * 一块黑板的当前内容，**外加团长读到哪儿**。
 *
 * ## 为什么送游标而不是送一个未读数
 *
 * 界面手里已经有全部记录（含 `seq`），未读数是它们与游标之间的一个减法。送算好的数
 * 会让同一件事有两处算法（这里一处、界面按主题分组时又一处），而两处迟早不一致。
 *
 * **送游标之后判据真的只有一份**：`@topos/plugin-team` 的 `unreadCountOf`，界面经
 * `@topos/plugin-team/cursor` 引的是同一个模块。这句话曾经是假的——界面那边另抄了
 * 一份实现，而它的注释声称"由宿主那条端到端用例守着"；那条用例用的是运行时这一份，
 * 把界面那份的判据从 `>` 改成 `>=` 照样全绿。**宿主自己不数未读**（它只搬运游标），
 * 所以这里不调用它，这一段说的是那两个消费者。
 *
 * ## 为什么读者恒是团长
 *
 * 这条控制面是**桌面界面**在用，而界面上坐着的是团长那一侧的人。成员的已读位置各有
 * 各的一份（`blackboardReaderOf`），把它们混进来只会让屏幕上那格被别人的阅读清掉——
 * 那正是游标按 `{team, reader}` 分开的理由。
 *
 * **读不到就是一份空游标**（一条都没读过），不是一次错误：一块从没被读过的黑板是
 * 正常状态，而为它报错会让整张卡打不开。
 */
async function readBlackboard(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{
  topics: string[];
  entries: { seq: number; by: string; topic: string; content: string; at: number }[];
  cursor: BlackboardCursor;
}> {
  const team = requiredString(params, 'team');
  // 与工具面同一处：换一条盘路径，界面读到的就不是成员写下的那块黑板。
  const store = workspace.process.storage.createEventStore(workspace.scope.paths.work, {
    recoverDuplicateSequences: ['blackboard'],
  });
  const blackboard = openBlackboard({ team, store });
  const cursors = openBlackboardCursors({
    docs: workspace.process.docs,
    root: workspace.scope.paths.work,
    team,
  });
  const query = queryOf(params);
  const [topics, posted, cursor] = await Promise.all([
    blackboard.topics(),
    blackboard.read(query),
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
