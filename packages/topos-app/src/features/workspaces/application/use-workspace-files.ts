import type { WorkspaceService } from '@/features/workspaces/model/workspaces-service.js';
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

import type { WorkspaceFileRow } from '../model/workspace-files.js';
import { mergeWorkspaceRows, useWorkspaceFileSearch } from './use-workspace-file-search.js';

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
  /** `@` 的针变了：在整个工作区里检索，结果并进 `files`（`use-workspace-file-search.ts`）。 */
  readonly onSearch: (query: string) => void;
}

/**
 * 手上这一份，**连同它属于谁**。
 *
 * ## 出处为什么必须存在状态里，而不是靠一个 effect 去作废
 *
 * 「换了工作区就把上一份忘掉」写成 `useEffect(..., [service, workspaceId])` 是错的，
 * 而且错得没有任何一处报错：React 里**子组件的 effect 先于父组件的 effect 执行**。
 * 于是工作区标识刚落下来的那一次提交里，次序是——输入框那边先看见「选择器开着而
 * 且现在问得动了」并发出请求，随后这一层的清空 effect 才跑，把刚发出去的那一次
 * 一并作废。**这一档是本次开发中真撞上的**：当时的现象是选择器只剩一条「正在读取」的
 * 提示、一行候选都没有，而 `workspace.files` 从未出现在宿主收到的调用里。
 *
 * 把出处放进状态、在渲染时比对，就没有这个次序问题：没有 effect，也就没有谁先谁后。
 */
interface FilesState {
  readonly service: WorkspaceService | undefined;
  readonly workspaceId: string;
  readonly files: readonly WorkspaceFileRow[];
  readonly truncated: boolean;
  readonly status: WorkspaceFilesStatus;
}

const NOTHING_YET: FilesState = {
  service: undefined,
  workspaceId: '',
  files: [],
  truncated: false,
  status: 'loading',
};

function sameScope(
  state: FilesState,
  service: WorkspaceService | undefined,
  workspaceId: string,
): boolean {
  return state.service === service && state.workspaceId === workspaceId;
}

export function useWorkspaceFiles(
  service: WorkspaceService | undefined,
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
    if (service === undefined || workspaceId === '') {
      return;
    }
    const scope = { service, workspaceId };
    seqRef.current += 1;
    const seq = seqRef.current;
    // 同一个工作区就把上一份行留着（见文件头），换了工作区才清空。
    setState((previous) =>
      sameScope(previous, service, workspaceId)
        ? { ...previous, status: 'loading' }
        : { ...NOTHING_YET, ...scope },
    );
    /* 出处对得上、而且是最后发出去的那一次，才许写回去。两个条件缺一不可。 */
    const settle = (next: (previous: FilesState) => FilesState) => {
      if (seq !== seqRef.current) {
        return;
      }
      setState((previous) =>
        sameScope(previous, service, workspaceId) ? next(previous) : previous,
      );
    };
    void service.loadWorkspaceFiles(workspaceId).then(
      (listing) => {
        settle(() => ({ ...scope, ...listing, status: 'ready' }));
      },
      () => {
        settle((previous) => ({ ...previous, status: 'failed' }));
      },
    );
  }, [service, workspaceId]);
  const { found, onSearch } = useWorkspaceFileSearch(service, workspaceId);
  return useMemo(() => {
    if (service === undefined || workspaceId === '') {
      return undefined;
    }
    // **别人家的那一份不算数**：还没为这个工作区问过，就是"还没读到"，不是"空的"。
    const mine = sameScope(state, service, workspaceId) ? state : NOTHING_YET;
    return {
      files: mergeWorkspaceRows(mine.files, found),
      truncated: mine.truncated,
      status: mine.status,
      onOpen,
      onSearch,
    };
  }, [service, workspaceId, state, onOpen, found, onSearch]);
}
