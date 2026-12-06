import {
  digitSlotOf,
  shortcutMatches,
  type AppShortcuts,
} from '@/features/preferences/model/index.js';
import { byRecency } from '@/shared/lib/recency.js';
import { appMessage } from '@/shared/ui/app-statics.js';
import { openOverlayCount } from '@/shared/ui/overlay-registry.js';
import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  registerWindowShortcut,
  toggleFullscreen,
} from '../../platform/desktop/native-shortcuts.js';
import { DEFAULT_APPEARANCE, TYPE_SIZE_STEPS } from '../../shared/theme/appearance.js';
import type { AppAction, AppState } from '../composition/app-state.js';

export function adjacentSessionId(state: AppState, delta: number): string | undefined {
  const sessions = byRecency(state.sessions);
  const at = sessions.findIndex((session) => session.sessionId === state.currentSessionId);
  return sessions[at < 0 ? 0 : at + delta]?.sessionId;
}

const OVERLAY = '[role="dialog"],[role="alertdialog"]';

/**
 * **浮层开着的时候，应用快捷键让位给浮层。**
 *
 * 主判据是应用自己的那本账（`overlay-registry.ts`）——浮层的开合是应用发起的，不经过
 * 动画，也不用去猜 antd 把节点收起来时挂了什么标记。从前问 DOM 的两种问法都不成立：
 * 「文档里有没有 `role="dialog"`」会把「开过一次」读成「正开着」（关掉的节点仍留着），
 * 而「外层包装有没有收起标记」要等出场动画报结束，`Modal` 偏偏没有 `motionDeadline`。
 *
 * 焦点那一条留作兜底：账本只认走 `AppModal` / `AppDrawer` / `confirmOverlay` 的浮层，
 * 而焦点归属对任何来源的浮层都成立，且不会假阳性——收起来的浮层里一个焦点也没有。
 */
function overlayIsActive(target: EventTarget | null): boolean {
  if (openOverlayCount() > 0) {
    return true;
  }
  return isElement(target) && target.closest(OVERLAY) !== null;
}
function isElement(target: EventTarget | null): target is Element {
  return target !== null && 'nodeType' in target && target.nodeType === 1;
}

/**
 * 裸 `Esc` 在输入控件里另有含义——「对话内搜索」那个框按 `Esc` 是收起它，不是掐掉正在
 * 跑的任务，而那个处理没有 `preventDefault`，拦不住 window 上的这一层。带修饰键的绑定
 * 不在此列：用户特意把停止改成 Ctrl+Shift+X，就是要它在哪儿都能用。
 *
 * （侧栏从前还有一个自己的「搜索任务」框，它是这段话最早的由来；那个框已经并进命令
 * 面板，理由写在 `AppSidebar.tsx` 里。）
 *
 * 消息输入区是例外中的例外——`AppComposer` 先处理并 `preventDefault`，那里照旧停得下来。
 */
function yieldsToTextField(binding: string, target: EventTarget | null): boolean {
  if (binding !== 'Escape') {
    return false;
  }
  return (
    isElement(target) && target.closest('input,textarea,select,[contenteditable="true"]') !== null
  );
}

export function useAppShortcuts(props: {
  state: AppState;
  dispatch: (action: AppAction) => void;
  toggleSidebar: () => void;
  onNew: () => void;
  onFind: () => void;
  onArtifacts: () => void;
  onStop: () => void;
  busy: boolean;
  /** 侧栏任务那几条（U22）。缺省即不响应。 */
  taskCommands?: TaskShortcutCommands | undefined;
}) {
  const { state } = props;
  useEffect(() => {
    void registerWindowShortcut(state.appShortcuts.toggleWindow).catch((error: Error) => {
      void appMessage().error(error.message);
    });
  }, [state.appShortcuts.toggleWindow]);
  /*
   * **监听只装一次，按下去时再读最新那一份入参。** 入参在根组件每一帧都是新对象
   * （界面状态、导航），列进依赖的话流式输出期间每一帧都要拆一次、再装一次。
   */
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      handleShortcut(event, latest.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

export interface TaskShortcutCommands {
  readonly nextAttention?: (() => void) | undefined;
  readonly renameTask?: (() => void) | undefined;
  readonly archiveTask?: (() => void) | undefined;
  /** 第 `slot` 个（1 起）。 */
  readonly switchTask?: ((slot: number) => void) | undefined;
  /** 当前任务在新窗口打开（U20）。 */
  readonly openInWindow?: (() => void) | undefined;
}

type ShortcutProps = Parameters<typeof useAppShortcuts>[0];

function handleShortcut(event: KeyboardEvent, props: ShortcutProps): void {
  const { state, dispatch } = props;
  const actions: Partial<Record<keyof AppShortcuts, (() => void) | undefined>> = {
    toggleSidebar: props.toggleSidebar,
    newTask: () => {
      props.onNew();
      dispatch({ type: 'route', route: 'launchpad' });
    },
    openSettings: () => dispatch({ type: 'open-settings' }),
    /*
     * 面板打开之后这一层就不再管它了：`state.overlay !== 'none'` 会让这里整个早退，
     * 于是"再按一次关掉"由面板自己处理（它认得同一份绑定）。
     */
    openCommandPalette: () => dispatch({ type: 'open-palette' }),
    findConversation: props.onFind,
    previousTask: () => select(-1),
    nextTask: () => select(1),
    toggleSessionFiles: props.onArtifacts,
    focusComposer: () =>
      document.querySelector<HTMLElement>('[data-composer] [contenteditable="true"]')?.focus(),
    stopGeneration: () => {
      if (props.busy) {
        props.onStop();
      }
    },
    toggleFullscreen: () => {
      void toggleFullscreen().catch(() => {
        void appMessage().error('无法切换全屏，请使用窗口菜单重试。');
      });
    },
    nextAttention: props.taskCommands?.nextAttention,
    renameTask: props.taskCommands?.renameTask,
    archiveTask: props.taskCommands?.archiveTask,
    openInWindow: props.taskCommands?.openInWindow,
  };
  const select = (delta: number) => {
    const sessionId = adjacentSessionId(state, delta);
    if (sessionId !== undefined) {
      dispatch({ type: 'select-session', sessionId });
    }
  };
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    state.overlay !== 'none' ||
    overlayIsActive(event.target)
  ) {
    return;
  }
  if (resizeType(event, state, dispatch) || switchTask(event, props)) {
    return;
  }
  const field = (Object.keys(actions) as (keyof AppShortcuts)[]).find((id) =>
    shortcutMatches(state.appShortcuts[id], event),
  );
  if (field === undefined) {
    return;
  }
  if (
    field === 'stopGeneration' &&
    (!props.busy || yieldsToTextField(state.appShortcuts.stopGeneration, event.target))
  ) {
    return;
  }
  event.preventDefault();
  actions[field]?.();
}

/** 「切换到侧栏第 n 个任务」：一条绑定管 1–9 九个键，单独匹配（`digitSlotOf`）。 */
function switchTask(event: KeyboardEvent, props: ShortcutProps): boolean {
  const run = props.taskCommands?.switchTask;
  const slot =
    run === undefined ? undefined : digitSlotOf(props.state.appShortcuts.switchTask, event);
  if (slot === undefined) {
    return false;
  }
  event.preventDefault();
  run?.(slot);
  return true;
}

/**
 * 字号沿外观面板那张档位表走。
 *
 * 按像素 ±1 会走到档位之间：从缺省的 14 减一得 13，而面板上的滑块渲染的是
 * `snapTypeSize(13)`＝12——显示的和实际渲染的对不上，下一次拖动还会直接跳两档。
 *
 * 取的是「下一个更大 / 更小的档位」而不是「当前档位的邻居」：老配置里存着落在档位之间
 * 的字号（从前按像素加减留下的），按当前档位取邻居会让放大反而把字变小。
 */
function steppedTypeSize(current: number, delta: number): number {
  const steps: readonly number[] = TYPE_SIZE_STEPS;
  const next =
    delta > 0
      ? steps.find((step) => step > current)
      : [...steps].reverse().find((step) => step < current);
  return next ?? current;
}

function resizeType(
  event: KeyboardEvent,
  state: AppState,
  dispatch: (action: AppAction) => void,
): boolean {
  if (
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    (event.shiftKey && event.code !== 'Equal')
  ) {
    return false;
  }
  const size = {
    Equal: () => steppedTypeSize(state.typeSize, 1),
    Minus: () => steppedTypeSize(state.typeSize, -1),
    Digit0: () => DEFAULT_APPEARANCE.typeSize,
  }[event.code];
  if (size === undefined) {
    return false;
  }
  // 按键归字号命令管（不再往下派给别的绑定），但值没变时不必惊动一次重渲染。
  event.preventDefault();
  const next = size();
  if (next !== state.typeSize) {
    dispatch({ type: 'appearance', appearance: { typeSize: next } });
  }
  return true;
}
