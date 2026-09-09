import { assistantSessionNames } from './assistants/session-names.js';
/**
 * **把盘上的会话日志读回来**，供控制面的可观测性方法折叠。
 *
 * 折叠本身是 core 的纯函数（`@topos/core/observability`），签名只吃事件数组、不碰 IO
 * ——那是刻意的：聚合逻辑一旦和文件遍历长在一起，「连续天数怎么算」这种真正有内容的
 * 判断就只能靠造一棵临时目录树来测，而那种用例在算错的时候照样绿。
 *
 * 代价就是这个文件：**读日志、遍历工作区是宿主的活**。
 */
import { listSessionEntries, listWorkspaceIds, openSessionLog } from '@topos/core';
import type { SessionEntry } from '@topos/core';
/*
 * 两种派生会话的**标识格式与它的反向判定**，各自从拥有它的那个包引。
 *
 * 它们此前都在 `@topos/core`；两块外置之后格式跟着走了，而"任何一处把
 * `<ws>/sessions/` 列出来的地方都得分得清用户的对话与派生的日志"这条需求一字未变。
 * 抄一份字面量过来的话，改格式那天两端会悄悄不认——症状是用户的任务列表里凭空多出
 * 几条他没开过的对话。
 */
import { childSessionIdOf, isChildSessionId } from '@topos/plugin-subagent';
import { isMemberSessionId, memberSessionIdOf } from '@topos/plugin-team';
import type { ChildSessionLog, SessionRecords } from '@topos/core/observability';

import type { ToposHost } from './host.js';
import { readSessionSummon } from './session-team.js';
import type { HostSession } from './types.js';

/**
 * 一个工作区里盘上留下的全部会话（含子代理与成员那些派生的），**每条带着它是什么
 * 时候开的**。
 *
 * 与 {@link WorkspaceSessions} 的分工是"多带一位"：那一份只有标识，够统计遍历用；
 * 这一份多带 `createdAt`，因为**要摆给用户挑的清单必须排得出顺序**——会话标识是随机
 * uuid，字典序与时间毫无关系，用户照着第一条去找"刚才那次"会找到半年前的那一条。
 */
export interface WorkspaceSessionEntries {
  readonly workspaceId: string;
  readonly entries: readonly SessionEntry[];
  /** 语义与 {@link WorkspaceSessions.unreadable} 一字不差。 */
  readonly unreadable: boolean;
}

/** 一个工作区里盘上留下的全部会话（含子代理与成员那些派生的）。 */
export interface WorkspaceSessions {
  readonly workspaceId: string;
  readonly sessionIds: readonly string[];
  /**
   * 这个工作区**根本打不开**（被删了、清单坏了、所在卷没挂上）。
   *
   * 为真时 `sessionIds` 是空的，而那与「它真的一个会话都没有」是两回事：
   * 底下有几个会话在这种情形下**根本无从知道**。不把这一位转出去，遍历就只能
   * 在两种意思之间二选一，而消费者拿到的永远是偏小的那一个。
   */
  readonly unreadable: boolean;
}

/**
 * 两个派生记号**不在这里抄字面量**。
 *
 * 格式只在 core 里定义一次（`composition/subagent.ts` 与 `member.ts` 的注释都写着
 * 这件事）。抄一份过来的下场是改格式那天两端悄悄不认，而现象只是「子会话的 token
 * 忽然不算了」——一个不会报错、看着也完全正常的数字。
 *
 * 两侧都给空串，拿回来的就是纯记号本身；成员那一路多一个分隔用的 `.`，去掉它。
 */
const SUB_MARK = childSessionIdOf('', '');
const MEMBER_MARK = memberSessionIdOf('', '', '').slice(0, -1);

/** 这条会话是**派生**出来的（子代理 / 成员），不是用户开的对话。 */
export function isDerivedSessionId(sessionId: string): boolean {
  return isChildSessionId(sessionId) || isMemberSessionId(sessionId);
}

/**
 * 列出这个用户所有工作区里的会话。**沿用 `searchAllArtifacts` 那条跨工作区先例**：
 * 遍历，而不是另建一份用户级索引——另建意味着同一件事有两处记录，而它们迟早不一致。
 *
 * 单个工作区读不出来时不让整份总览塌掉，但**把这件事标出来**：静默跳过等于让消费者
 * 把「读不到」和「里面是空的」当成同一件事，而它拿到的永远是偏小的那个数字。
 */
export async function listAllSessions(host: ToposHost): Promise<readonly WorkspaceSessions[]> {
  return (await listAllSessionEntries(host)).map((group) => ({
    workspaceId: group.workspaceId,
    sessionIds: group.entries.map((entry) => entry.sessionId),
    unreadable: group.unreadable,
  }));
}

/**
 * 同上，但**每条会话带着它是什么时候开的**。
 *
 * `listAllSessions` 现在是它的一层薄壳，不是另一条遍历：两份各自 `try/catch` 的话，
 * "工作区打不开算不算一条"这个判断就有两个版本，而它们漂开时症状只是某个数字偏小。
 *
 * `listSessionEntries` 比 `listSessionIds` 多的那一次 `stat` 是本来就要付的——
 * 后者的实现就是前者再 `map` 一次（`composition/workspace.ts`）。
 */
export async function listAllSessionEntries(
  host: ToposHost,
): Promise<readonly WorkspaceSessionEntries[]> {
  const workspaceIds = await listWorkspaceIds(host.process, host.userId);
  const groups: WorkspaceSessionEntries[] = [];
  for (const workspaceId of workspaceIds) {
    try {
      const workspace = await host.workspaceOf(workspaceId);
      groups.push({
        workspaceId,
        entries: await listSessionEntries(workspace),
        unreadable: false,
      });
    } catch {
      groups.push({ workspaceId, entries: [], unreadable: true });
    }
  }
  return groups;
}

/**
 * 这条会话里**第一句用户说的话**，取不到即 `undefined`。
 *
 * ## 为什么它值得单独一个函数
 *
 * 会话标识是随机 uuid，`HostSession` 上没有标题这个字段。要摆一张让用户挑的清单，
 * 唯一认得出"哪条是哪条"的东西就是第一句话。
 *
 * ## 为什么不走 `records()`
 *
 * `records()` 会把整份日志**投影**上来。这里只要第一句，`SessionLog.read()` 交的是
 * `AsyncIterable`，找到就 `break`——省下的是投影与在内存里攒出整个数组那一份。
 * `ReplayCenter` 当初拒绝的是"为凑标题把每条都回放一遍"，提前收手让这件事便宜下来。
 *
 * **但它不是 O(1)。** 这里曾经写着"代价与日志长度无关"，那句话在当前的本地存储实现上
 * **是错的**：`readRecords` 第一行就 `await entryFor(stream).state`，而 `loadStream`
 * 会逐行扫完最后一片并对每行 `decodeLine`；全仓又没有任何地方配 `maxSegmentBytes`
 * （grep 零命中），所以"最后一片"就是整份日志。真实代价因此是
 * **O(这份日志的字节数)**，只是省掉了投影那一半。
 *
 * 那份 StreamState 按 stream 缓存在 `WorkspaceContext` 上，一个宿主进程只付一次；
 * 真要治，把标题缓存进会话目录比每次在列表里现读便宜得多。
 *
 * ## 为什么截断
 *
 * 用户可以粘一整篇文档进去当第一句。整句原样送出去，一张几十行的清单能把一次
 * RPC 撑到几 MB——而清单上那一行本来就只显示得下一小截。截到 {@link TITLE_LIMIT}
 * 个字符，**不补省略号**：那是显示层的事，多一个字符会让"这句话本身以点结尾"和
 * "被我们截过"分不开。
 */
export async function firstUserTextOf(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<string | undefined> {
  try {
    const workspace = await host.workspaceOf(workspaceId);
    for await (const stored of openSessionLog({ store: workspace.events, sessionId }).read()) {
      const event = stored.value;
      /*
       * **`typeof` 这一道不是多余的。** 解码不校验载荷，盘上一条 `text` 不是字符串的
       * `user.message`（手改过、或半行截断后拼回来的）会让 `.slice` 抛 `TypeError`
       * ——而它会被下面那个 `catch` 吞成"这条没有标题"，一个与"整份日志读不出来"
       * 完全同形、却指向另一回事的结局。挡在这里，它只是"这一条不算标题"，接着往下找。
       */
      if (event.type === 'user.message' && typeof event.text === 'string' && event.text !== '') {
        return event.text.slice(0, TITLE_LIMIT);
      }
    }
  } catch {
    // 读不出来就没有标题。**这一格缺席不该让整张清单塌掉**——用户仍然按标识挑得动。
    return undefined;
  }
  return undefined;
}

/** 清单上那一截摘要最多留多少个字符。理由见 {@link firstUserTextOf}。 */
const TITLE_LIMIT = 200;

/**
 * 给一张会话清单里的每一条**补上标题**（第一句用户说的话）。
 *
 * ## 为什么这一步值得付出 N 次读盘
 *
 * 它替下来的是**开场把每条会话都 `attach` 一遍**：宿主收到 attach 会把那条会话的整份
 * 日志投影成帧推给客户端，只为了让界面从转录里抠出一句话当标题。实测一个装了十一条
 * 会话的工作区，那条路推来两千零六十五帧、九百多 KB。
 *
 * **净账是赚的，但别把它当成免费的**：`firstUserTextOf` 省掉的是投影那一半，扫盘那一半
 * 照付（理由写在它自己头上）。老路径要付同一次扫盘，外加投影、外加两千条信封与同样多
 * 次界面重画。真正的代价点在于这一问**排在 `dispatch` 之前**：会话一多，任务列表画出来
 * 之前的空窗期会跟着变长。几百条会话的机器上值得再量一次。
 *
 * ## 为什么是串行
 *
 * 与同一条路上已有的那次逐条 IO 同量级（`restoredSessionsOf` 对每条 `await`
 * 一次归档判定）。全并发省下的那点时间换不回一台会话上千的机器上打爆文件句柄的风险，
 * 而这条路的调用频率是"打开一个工作区一次"。
 *
 * 取不到就**不写这一格**：缺席即"这条还没有标题"，界面摆占位文案（见 `HostSession.title`）。
 */
export async function titledSessions(
  host: ToposHost,
  workspaceId: string,
  sessions: readonly HostSession[],
): Promise<readonly HostSession[]> {
  const out: HostSession[] = [];
  const names = await assistantSessionNames(host);
  const workspace = await host.workspaceOf(workspaceId);
  for (const session of sessions) {
    const summon = await readSessionSummon(workspace, session.sessionId, host.env);
    const withSummon = summon === undefined ? session : { ...session, summon };
    const assistantName = names.get(session.sessionId);
    if (assistantName !== undefined) {
      out.push({ ...withSummon, title: assistantName.assistantName, ...assistantName });
      continue;
    }
    const title = await firstUserTextOf(
      host,
      session.workspaceId || workspaceId,
      session.sessionId,
    );
    out.push(title === undefined ? withSummon : { ...withSummon, title });
  }
  return out;
}

/**
 * 读一份会话日志，**读不出来就抛**。
 *
 * 这是"原始"的那一个。要不要容忍失败是**调用方的判断**，不是这一层的：`runInspect`
 * 点的就是这一条会话，吞掉错误只会把「日志坏了」说成「没有这次运行」；而全量统计
 * 那一路要的是接着扫下去，它自己套一层 `readSessionRecords`。
 */
export async function readSessionLog(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<SessionRecords> {
  const workspace = await host.workspaceOf(workspaceId);
  return await openSessionLog({ store: workspace.events, sessionId }).records();
}

/**
 * 读一份会话日志，**读不出来即 `undefined`**：一个坏掉的会话不该让整份统计消失。
 *
 * 回 `undefined` 而不是空数组，是因为这两件事**在数字上完全不同**：空数组会被
 * `foldStats` 老老实实折成 `sessions: 0`，于是一份读不出来的日志在总览里长得和
 * 「这个会话什么都没发生」一模一样——而后者是不存在的（日志在盘上就说明发生过）。
 * 调用方据此把它记进 `unreadable`，让界面说得出"下面的数字是下界"。
 */
export async function readSessionRecords(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<SessionRecords | undefined> {
  return await readSessionLog(host, workspaceId, sessionId).catch(() => undefined);
}

/**
 * `sessionId` 是不是 `parentId` 的**直接**孩子；是的话顺带把子代理标识抠出来。
 *
 * 判「直接」而不只是「前缀对得上」：孙子辈（`p--sub-a--sub-b`）的前缀同样以
 * `p--sub-` 打头，不排除的话它会既算作 `p` 的孩子、又算作 `p--sub-a` 的孩子，
 * 于是**同一份 token 被汇总两次**——而那个数字看着只是偏大，没有任何东西会报错。
 *
 * 成员那一路抠不出子代理标识（父日志里根本没有指向它的结构化链接，结论走黑板），
 * 因此按调用方担保归属，`inspectRun` 会把它标成 `attribution: 'caller'`。
 */
function directChildOf(
  sessionId: string,
  parentId: string,
): { readonly subagentId?: string } | undefined {
  if (!sessionId.startsWith(parentId) || sessionId.length === parentId.length) {
    return undefined;
  }
  const rest = sessionId.slice(parentId.length);
  for (const mark of [SUB_MARK, MEMBER_MARK]) {
    if (!rest.startsWith(mark)) {
      continue;
    }
    const tail = rest.slice(mark.length);
    if (tail.length === 0 || tail.includes(SUB_MARK) || tail.includes(MEMBER_MARK)) {
      return undefined;
    }
    return mark === SUB_MARK ? { subagentId: tail } : {};
  }
  return undefined;
}

/**
 * 把一次运行派出去的那些子会话**连同它们自己派出去的**一起读进来（design D4）。
 *
 * 不读的话，「含派出去的」那个数字就是假的：派了三个专家出去的那一轮，大头全在
 * 子会话里，只报父运行的 usage 等于在骗人。
 *
 * 递归层数不限，形状按 `ChildSessionLog` 交给 `inspectRun` ——**归属过滤在它那边**
 * （声明了 `subagentId` 的必须在这一段里被报告过），这里只负责把字节读上来。
 *
 * **子会话读不出来时按空日志算，且这件事今天报不出去**：`RunDetail.warnings` 的
 * issue 是 core 的闭集，宿主加不进去。后果是「含派出去的」那个数字会偏小而没有提示。
 * 让它往外抛更糟——父运行自己的数字明明是好的，整页却会空白。记在
 * `openspec/changes/topos-observability/tasks.md` 的已知口子里。
 */
export async function childLogsOf(
  host: ToposHost,
  workspaceId: string,
  parentSessionId: string,
  candidates: readonly string[],
): Promise<readonly ChildSessionLog[]> {
  const logs: ChildSessionLog[] = [];
  for (const sessionId of candidates) {
    const link = directChildOf(sessionId, parentSessionId);
    if (link === undefined) {
      continue;
    }
    logs.push({
      sessionId,
      records: (await readSessionRecords(host, workspaceId, sessionId)) ?? [],
      ...(link.subagentId === undefined ? {} : { subagentId: link.subagentId }),
      children: await childLogsOf(host, workspaceId, sessionId, candidates),
    });
  }
  return logs;
}
