/**
 * 会话级团队选择的全部状态。从 `App.tsx` 抽出来是行数逼出来的，但这条线本来就该在：
 * 它自成一块（清单、当下带谁、还没落盘的那个选择），而 `App.tsx` 剩下的部分管的是壳。
 *
 * **入口只剩 `/` 里那一分区**（`+` 号那一档与页脚那一格已撤，见
 * `composer-team-removed.test.tsx`），但这一份仍然是团队清单的唯一出处：谁都不许自己
 * 再存一份——两份必然漂移，而漂移的表现是"这里看得见那里看不见"。
 *
 * ## 清单每次打开都重新取
 *
 * 不复用工作区打开时灌进来的 `live.teams`：模型可以在会话中途 `team_create` 出一个新
 * 团队，而一份开场缓存里没有它——用户刚让它建完，选择器里却找不到。当下带谁同理，
 * `team_start` 会在会话中途改它。
 *
 * ## 两个 state，不是一个
 *
 * `hostTeam` 是宿主报的"这条会话当下带谁"，`pendingTeam` 是用户在会话建出来之前选的
 * 那个（`undefined` = 没选过，`null` = 显式选了不带——后者要压过环境变量里那个初始值，
 * 因此与"没选过"必须分得开）。
 *
 * 合成一个的后果实测过：刷新一次清单会把宿主报的值写进同一个格子，随后那个"落盘"的
 * 副作用把它原样发回宿主——一次没有任何人要求的写入，而且它会盖掉用户同一时刻选的东西。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { flushPendingTeam, teamPickerProps } from './app-flows.js';
import type { HostBridge } from './host-bridge.js';
import type { TeamChoice } from './slash-picker.js';
import { currentTeam, listTeamOptions } from './host-commands.js';

export interface TeamPickerInput {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly sessionId: string | null;
  readonly onError: (error: unknown) => void;
}

export interface TeamPicker {
  readonly teamChoices: readonly TeamChoice[];
  /** 屏幕上标成"当前"的那个：还没落盘的选择优先，否则跟宿主报的走。 */
  readonly currentTeam: string | null;
  readonly onOpenTeams?: (() => void) | undefined;
  readonly onPickTeam?: ((name: string | null) => void) | undefined;
}

export function useTeamPicker(input: TeamPickerInput): TeamPicker {
  const { bridge, workspaceId, sessionId, onError } = input;
  const [teamChoices, setTeamChoices] = useState<readonly TeamChoice[]>([]);
  const [hostTeam, setHostTeam] = useState<string | null>(null);
  const [pendingTeam, setPendingTeam] = useState<string | null | undefined>(undefined);

  /*
   * **护栏住在 `refresh` 自己身上，不住在调用点上。**
   *
   * 此前只有下面那条自动刷新的效应挡着"还没落盘的选择在场时别问"，而 `onOpenTeams`
   * 走的是同一个 `refresh`、没有那道挡板——同一件事两份实现，其中一份漂移了。
   * `onOpenTeams` 触发得极易（`+` 菜单里那一档、输入框里敲一个 `/`），于是用户在会话
   * 建出来之前点的「不带团队」会被随手一个 `/` 顶回上一个团队。挪进来之后，两个调用点
   * 共用同一句话，再多一个调用点也不会漏。
   *
   * **两头都看**：发请求那一刻有待落的选择固然不能写，回话那一刻有也不能——那次读
   * 可能先于写被宿主处理（读到旧值）却晚于写才回话，把刚落下去的选择盖回去。这正是
   * 下面那条效应的注释里写死的竞态，只是换了个入口重演一遍。
   */
  const pendingRef = useRef<string | null | undefined>(pendingTeam);
  pendingRef.current = pendingTeam;

  const refresh = useCallback(
    async (host: HostBridge, workspace: string, session: string | null): Promise<void> => {
      const pendingAtCall = pendingRef.current;
      const [options, current] = await Promise.all([
        listTeamOptions(host, { workspaceId: workspace }),
        // 会话还没建出来时问不出"当前带谁"，那时屏幕上以本地选的为准。
        session === null
          ? Promise.resolve<string | null>(null)
          : currentTeam(host, { sessionId: session, workspaceId: workspace }),
      ]);
      setTeamChoices(options);
      const untouched = pendingAtCall === undefined && pendingRef.current === undefined;
      if (session !== null && untouched) {
        setHostTeam(current);
      }
    },
    [],
  );

  /*
   * **换了作用域就重新问一次"当下带谁"。**
   *
   * `currentTeam` 有一个**不经任何菜单**的消费者：黑板按它取（`App.tsx` 的
   * `useTeamBoardRefresh`）。而会话本来就可能带着团队（上次选的、环境变量里配的），
   * 只在打开 `/` 时才问的话，没敲过 `/` 的那条会话黑板就一直按"不带团队"取
   * ——读回来的是别人团里的结论，屏幕上看不出区别。
   *
   * `onError` 用 ref 拿：调用方每次渲染都新造一个（`reportTo(dispatchLive)`），
   * 进依赖数组就是"取一次 → setState → 重渲染 → 再取一次"的死循环。
   *
   * **还没落盘的选择在场时一次都不问。** 会话建出来那一刻两件事同时发生：这里去问
   * "当下带谁"，`flushPendingTeam` 去落用户刚选的那个。两次 RPC 谁先被处理没有保证，
   * 于是一次落在选择之前的读回来的是旧值，而它会盖掉刚落下去的选择——屏幕上用户
   * 选的团队自己消失，且没有任何一处报错。落完（`pendingTeam` 清掉）这条会重跑，
   * 那时问到的才是真相。
   */
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  useEffect(() => {
    /*
     * **工作区还没定下来时一次都不问。**
     *
     * 空的 `workspaceId` 发过去，宿主会拒 `workspaceId 必须是非空字符串`——那不是
     * 一次查询，是一次噪音，而它被 `catch` 吞掉之后与"这个工作区里没有团队"不可分辨。
     * 用户连着三次报「还是选不到团队」，最后这一次的根因就是它。
     */
    if (bridge === undefined || workspaceId === '' || pendingTeam !== undefined) {
      return;
    }
    void refresh(bridge, workspaceId, sessionId).catch((error: unknown) => {
      onErrorRef.current(error);
    });
  }, [bridge, workspaceId, sessionId, pendingTeam, refresh]);

  /*
   * 会话是在第一次发送时才建出来的，而"这次带谁"是在那之前选的。会话一出现就把它落下去
   * ——不落的话，用户选了团队而运行时一切照旧，且没有任何一处报错。**落完清掉待落标记**，
   * 否则每次别的 state 变都会再发一次。
   *
   * `onError` 走 ref，理由与上一个效应**一模一样**（那条注释里写着）：调用方每次渲染
   * 都新造一个闭包，进依赖数组就是一个环。这里的环还更凶——`onError` 会 dispatch 一次
   * 错误、整棵树重渲、闭包再换一个，而失败路径上 `pendingTeam` 从来不清，于是它自己
   * 给自己续燃料。实测一次落不下去的写在 300ms 内发了 5832 次 `team.select`。
   *
   * **不需要再加一个"这份已经试过了"的标记**：剩下的四个依赖恰好就是这次写的全部
   * 入参（连上谁、哪个空间、哪条会话、落哪个名字），任何一个变了都确实是另一次该发
   * 的写——换了 bridge 是换了一条连接，那次重发正是断线重连后唯一的补救。再加一个
   * 同键的标记只会与依赖数组重复一遍，且没有任何用例能把它与依赖数组区分开。
   *
   * **失败之后停在终点，不留一个永远重试的 `pendingTeam`**：报一次错，把本地那个
   * 选择撤掉。留着它有两笔账——那一格会一直显示一个其实没落下去的团队（运行时压根
   * 不带它），而上一个效应的护栏被它永久按住，从此再也问不出宿主的真相。撤掉之后
   * 屏幕回到宿主报的那个，用户既看得见"没成"，也看得见"那么现在带的是谁"。
   */
  useEffect(() => {
    if (pendingTeam === undefined || sessionId === null) {
      return;
    }
    void flushPendingTeam({ bridge, workspaceId, sessionId, chosen: pendingTeam })
      .then(() => {
        setHostTeam(pendingTeam);
        setPendingTeam(undefined);
      })
      .catch((error: unknown) => {
        onErrorRef.current(error);
        setPendingTeam(undefined);
      });
  }, [bridge, workspaceId, sessionId, pendingTeam]);

  return {
    teamChoices,
    /*
     * **`undefined` 才叫"没选过"**，`null` 是一个真的选择（显式不带团队）。写成
     * `pendingTeam ?? hostTeam` 的话这两者被 `??` 合成一类，而本文件开头的注释恰恰
     * 要求它们分得开——那份安全此前靠的是"`onPickTeam` 有会话时根本不碰 `pendingTeam`"
     * 这条没写在任何地方的巧合（见 `test/team-picker-explicit-none.test.tsx`）。
     */
    currentTeam: pendingTeam === undefined ? hostTeam : pendingTeam,
    ...teamPickerProps({
      bridge,
      workspaceId,
      sessionId,
      refresh,
      setHostTeam,
      setPendingTeam,
      onError,
    }),
  };
}
