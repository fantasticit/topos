/**
 * **把「用户放进工作区的那些文件」接到宿主上。**
 *
 * 做成一个 port 而不是往每一层加四个 props，与 `SessionQueuePort` / `SummonPort`
 * 同一模式：`App → AppShell → ComposerDock → AppComposer → FilePicker` 这条链上每一层
 * 只多认识一个名字。**没连上后台服务、或者还没打开工作区时返回 `undefined`**，
 * 那一档选择器里那一组整个不出现——摆一组永远空着的候选比不摆更糟。
 *
 * ## 每次打开选择器都重新问一次，不缓存
 *
 * 这条直接决定用户会不会觉得「还是坏的」。他这次遇到的正是「我明明放进去了」：
 * 文件是在**文件管理器里**放进去的，应用这一侧没有任何事件会知道这件事——没有监视
 * 接缝，也不该为这一件事引一个。于是唯一说得通的时机就是**他打开选择器那一下**：
 * 那是一次明确的用户动作，而列一遍目录很便宜——本机量过：100 份 2.2ms、500 份 12.3ms、
 * 5000 份 115ms（最后这档已经触发截断，只回 500 行）。
 *
 * 换个说法：缓存能省下的那点开销，代价是把这个缺陷原样保留一半。
 *
 * ## 重新问的时候**不清空手上那一份**
 *
 * 状态落到 `loading`，但上一次的行还摆着。清空的话，每次打开选择器都会先闪一下
 * 「这里还没有文件」——而那正是这次要消灭的那句误导。
 */
import { useCallback, useMemo, useRef, useState } from 'react';

import type { HostBridge } from './host-bridge.js';
import type { WorkspaceFileListing, WorkspaceFileRow } from './workspace-files.js';

/**
 * 这一组候选此刻处在哪一档。
 *
 * **`failed` 必须与「空表」分得开**：读不出来时画一片正常的空白，用户没有任何办法
 * 分辨「这里确实没有文件」和「这个功能坏了」——那正是本次缺陷最难受的那一半。
 */
export type WorkspaceFilesStatus = 'loading' | 'ready' | 'failed';

export interface WorkspaceFilesPort {
  readonly files: readonly WorkspaceFileRow[];
  readonly truncated: boolean;
  readonly status: WorkspaceFilesStatus;
  /** 选择器被打开了。**每一次都重新问一遍宿主**，理由见文件头。 */
  readonly onOpen: () => void;
}

/**
 * 手上这一份，**连同它属于谁**。
 *
 * ## 出处为什么必须存在状态里，而不是靠一个 effect 去作废
 *
 * 「换了工作区就把上一份忘掉」写成 `useEffect(..., [bridge, workspaceId])` 是错的，
 * 而且错得没有任何一处报错：React 里**子组件的 effect 先于父组件的 effect 执行**。
 * 于是工作区标识刚落下来的那一次提交里，次序是——输入框那边先看见「选择器开着而
 * 且现在问得动了」并发出请求，随后这一层的清空 effect 才跑，把刚发出去的那一次
 * 一并作废。**这一档是本次开发中真撞上的**：当时的现象是选择器只剩一条「正在读取」的
 * 提示、一行候选都没有，而 `workspace.files` 从未出现在宿主收到的调用里。
 *
 * 把出处放进状态、在渲染时比对，就没有这个次序问题：没有 effect，也就没有谁先谁后。
 */
interface FilesState {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly files: readonly WorkspaceFileRow[];
  readonly truncated: boolean;
  readonly status: WorkspaceFilesStatus;
}

const NOTHING_YET: FilesState = {
  bridge: undefined,
  workspaceId: '',
  files: [],
  truncated: false,
  status: 'loading',
};

function sameScope(
  state: FilesState,
  bridge: HostBridge | undefined,
  workspaceId: string,
): boolean {
  return state.bridge === bridge && state.workspaceId === workspaceId;
}

export function useWorkspaceFiles(
  bridge: HostBridge | undefined,
  workspaceId: string,
): WorkspaceFilesPort | undefined {
  const [state, setState] = useState<FilesState>(NOTHING_YET);
  /*
   * **第几次问。** 出处（`sameScope`）分得开"换了工作区"，分不开**同一个工作区里
   * 先后发出的两次**——那两次的 scope 一模一样。
   *
   * 少了这个号会怎样，由用例钉着（`composer-workspace-files.test.tsx` 那条「先发的慢
   * 应答回来时不覆盖后发的快应答」，去掉这个号它就红）。对应到用户那边是这条时序：
   * 按 `@`（请求 A，目录大、走得慢）→ 关掉 → 去文件管理器拖进一份新文件 → 再按 `@`
   * （请求 B，快）→ B 先回、新文件出现在清单上 → A 随后回来、`sameScope` 判真、把
   * **不含那份新文件**的旧清单写回去。用户刚看见的那一行当着他的面消失，而状态一直是
   * `ready`，没有任何一处说得出发生了什么。
   *
   * 只认最后发出去的那一次；早发晚归的一律丢弃。
   */
  const seqRef = useRef(0);
  const onOpen = useCallback(() => {
    if (bridge === undefined || workspaceId === '') {
      return;
    }
    const scope = { bridge, workspaceId };
    seqRef.current += 1;
    const seq = seqRef.current;
    // 同一个工作区就把上一份行留着（见文件头），换了工作区才清空。
    setState((previous) =>
      sameScope(previous, bridge, workspaceId)
        ? { ...previous, status: 'loading' }
        : { ...NOTHING_YET, ...scope },
    );
    /* 出处对得上、而且是最后发出去的那一次，才许写回去。两个条件缺一不可。 */
    const settle = (next: (previous: FilesState) => FilesState) => {
      if (seq !== seqRef.current) {
        return;
      }
      setState((previous) =>
        sameScope(previous, bridge, workspaceId) ? next(previous) : previous,
      );
    };
    void loadWorkspaceFiles(bridge, workspaceId).then(
      (listing) => {
        settle(() => ({ ...scope, ...listing, status: 'ready' }));
      },
      () => {
        settle((previous) => ({ ...previous, status: 'failed' }));
      },
    );
  }, [bridge, workspaceId]);
  return useMemo(() => {
    if (bridge === undefined || workspaceId === '') {
      return undefined;
    }
    // **别人家的那一份不算数**：还没为这个工作区问过，就是"还没读到"，不是"空的"。
    const mine = sameScope(state, bridge, workspaceId) ? state : NOTHING_YET;
    return { files: mine.files, truncated: mine.truncated, status: mine.status, onOpen };
  }, [bridge, workspaceId, state, onOpen]);
}

/**
 * 问宿主要一次清单。
 *
 * **失败一律抛，不吞成空表。** 这与 `host-commands.ts` 里 `loadAllArtifacts` 那条
 * 「拉不回来给空表」刻意相反：那一格空着的后果是资料库少一页，而这一格空着会被
 * 选择器画成一片正常的「这里还没有文件」。调用方据此把「读不出来」摆成一条明确的提示。
 */
export async function loadWorkspaceFiles(
  bridge: HostBridge,
  workspaceId: string,
): Promise<WorkspaceFileListing> {
  const reply = await bridge.call('workspace.files', { workspaceId });
  if (typeof reply !== 'object' || reply === null) {
    throw new Error('后台服务返回的工作区文件清单无法解析。');
  }
  const raw = reply as { files?: unknown; truncated?: unknown };
  return {
    files: Array.isArray(raw.files) ? raw.files.flatMap(workspaceFileRowOf) : [],
    truncated: raw.truncated === true,
  };
}

/**
 * 认不出来的那一行**整条丢掉**，不补默认值——半份记录进选择器就是一条指不到东西的路径。
 *
 * **只取 `path` 与 `name`。** 应答里还有 `bytes` 与 `modifiedAt`，但次序在宿主就排完了、
 * 选择器一行也只画名字与路径：解析下来没有任何一处读的字段，就是下一个人以为
 * 「有人在用」的那种账。要用它的那天再解析。
 */
function workspaceFileRowOf(raw: unknown): WorkspaceFileRow[] {
  if (typeof raw !== 'object' || raw === null) {
    return [];
  }
  const row = raw as Record<string, unknown>;
  const path = typeof row.path === 'string' ? row.path : '';
  const name = typeof row.name === 'string' ? row.name : '';
  return path === '' || name === '' ? [] : [{ path, name }];
}
