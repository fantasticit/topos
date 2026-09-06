import { byRecency } from './session-order.js';
import { useEffect } from 'react';
import { message } from 'antd';
import { shortcutMatches, type AppShortcuts } from './app-shortcuts.js';
import { DEFAULT_APPEARANCE, snapTypeSize, TYPE_SIZE_STEPS } from './appearance.js';
import type { AppAction, AppState } from './app-state.js';
import { registerWindowShortcut, toggleFullscreen } from './native-shortcuts.js';

export function adjacentSessionId(state: AppState, delta: number): string | undefined {
  const sessions = byRecency(state.sessions);
  const at = sessions.findIndex((session) => session.sessionId === state.currentSessionId);
  return sessions[at < 0 ? 0 : at + delta]?.sessionId;
}

/**
 * **浮层的判据是焦点在不在里面，不是文档里有没有这个节点。**
 *
 * antd 的对话框关掉之后 `role="dialog"` 仍然留在 `document.body` 上——rc-dialog 把面板
 * 包在 `CSSMotion` 里、`removeOnLeave` 取的是缺省为假的 `destroyOnHidden`，外层 Portal
 * 又是 `autoDestroy: false`；rc-drawer 更是把 `removeOnLeave` 写死成假。于是查一次
 * `querySelector` 会把「开过一次」读成「正开着」，用户开关一次执行记录或任务详情之后，
 * 整套应用快捷键就在这一屏里永久失效。焦点归属没有这个问题：对话框自带焦点陷阱，
 * 开着时按键必然落在它里面，关掉之后残留的空节点里一个焦点也没有。
 */
function insideDialog(target: EventTarget | null): boolean {
  return (
    target instanceof Element && target.closest('[role="dialog"],[role="alertdialog"]') !== null
  );
}

/**
 * 停止生成缺省绑在裸 `Esc` 上，而 `Esc` 在输入控件里另有含义——侧栏搜索按 `Esc` 是
 * 关掉搜索，不是掐掉正在跑的任务。输入控件里的那一下交还给控件自己；消息输入区是
 * 例外，`AppComposer` 会先处理它并 `preventDefault`，所以那里照旧停得下来。
 */
function insideTextField(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('input,textarea,select,[contenteditable="true"],[data-recording="true"]') !==
      null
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
}) {
  const { state, dispatch } = props;
  useEffect(() => {
    void registerWindowShortcut(state.appShortcuts.toggleWindow).catch((error: Error) => {
      void message.error(error.message);
    });
  }, [state.appShortcuts.toggleWindow]);
  useEffect(() => {
    const actions: Partial<Record<keyof AppShortcuts, () => void>> = {
      toggleSidebar: props.toggleSidebar,
      newTask: () => {
        props.onNew();
        dispatch({ type: 'route', route: 'launchpad' });
      },
      openSettings: () => dispatch({ type: 'open-settings' }),
      findConversation: props.onFind,
      previousTask: () => select(-1),
      nextTask: () => select(1),
      toggleArtifacts: props.onArtifacts,
      focusComposer: () =>
        document.querySelector<HTMLElement>('[data-composer] [contenteditable="true"]')?.focus(),
      stopGeneration: () => {
        if (props.busy) {
          props.onStop();
        }
      },
      toggleFullscreen: () => {
        void toggleFullscreen().catch(() => {
          void message.error('无法切换全屏，请使用窗口菜单重试。');
        });
      },
    };
    const select = (delta: number) => {
      const sessionId = adjacentSessionId(state, delta);
      if (sessionId !== undefined) {
        dispatch({ type: 'select-session', sessionId });
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        state.overlay !== 'none' ||
        insideDialog(event.target)
      ) {
        return;
      }
      if (resizeType(event, state, dispatch)) {
        return;
      }
      const field = (Object.keys(actions) as (keyof AppShortcuts)[]).find((id) =>
        shortcutMatches(state.appShortcuts[id], event),
      );
      if (field === undefined) {
        return;
      }
      if (field === 'stopGeneration' && (!props.busy || insideTextField(event.target))) {
        return;
      }
      event.preventDefault();
      actions[field]?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [props, state, dispatch]);
}

/**
 * 字号沿外观面板那张档位表走。
 *
 * 按像素 ±1 会走到档位之间：从缺省的 14 减一得 13，而面板上的滑块渲染的是
 * `snapTypeSize(13)`＝12——显示的和实际渲染的对不上，下一次拖动还会直接跳两档。
 */
function steppedTypeSize(current: number, delta: number): number {
  const steps: readonly number[] = TYPE_SIZE_STEPS;
  const at = steps.indexOf(snapTypeSize(current));
  return steps[Math.min(steps.length - 1, Math.max(0, at + delta))] ?? DEFAULT_APPEARANCE.typeSize;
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
  event.preventDefault();
  dispatch({ type: 'appearance', appearance: { typeSize: size() } });
  return true;
}
