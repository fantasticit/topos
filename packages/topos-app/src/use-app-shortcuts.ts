import { byRecency } from './session-order.js';
import { useEffect } from 'react';
import { message } from 'antd';
import { shortcutMatches, type AppShortcuts } from './app-shortcuts.js';
import { DEFAULT_APPEARANCE, TYPE_SIZE_STEPS } from './appearance.js';
import type { AppAction, AppState } from './app-state.js';
import { registerWindowShortcut, toggleFullscreen } from './native-shortcuts.js';

export function adjacentSessionId(state: AppState, delta: number): string | undefined {
  const sessions = byRecency(state.sessions);
  const at = sessions.findIndex((session) => session.sessionId === state.currentSessionId);
  return sessions[at < 0 ? 0 : at + delta]?.sessionId;
}

const OVERLAY = '[role="dialog"],[role="alertdialog"]';
/*
 * antd 收起浮层的两种做法都留着节点：对话框给外层包装挂内联 `display: none`，抽屉换成
 * `-content-wrapper-hidden` 这个类名。两种都得认，`test/overlay-shortcut-guard.test.tsx`
 * 用真实的 Modal 与 Drawer 钉住这两条假设——antd 换了做法那份用例会红。
 *
 * 不认 `aria-hidden`：这套组件里没有谁会给浮层的祖先加它，而一旦别处为了别的目的加上，
 * 落在它里面的**开着**的浮层会被读成已收起——那正是这条判据要堵的洞，方向还反了。
 */
const HIDDEN = '[style*="display: none"],[class*="-content-wrapper-hidden"]';

/**
 * **浮层开着的时候，应用快捷键让位给浮层。**
 *
 * 只问「文档里有没有 `role="dialog"`」是不行的：浮层关掉之后节点仍然留着（对话框的
 * `removeOnLeave` 取的是缺省为假的 `destroyOnHidden`，外层 Portal 又是 `autoDestroy: false`，
 * 抽屉更是把 `removeOnLeave` 写死成假），那样问会把「开过一次」读成「正开着」，用户
 * 开关一次执行记录或任务详情，整套快捷键就在这一屏里永久失效。
 *
 * 只问「焦点在不在浮层里」也不行：焦点是在进场动画结束之后才移进面板的，动画那一段
 * 里焦点还留在触发按钮上；浮层里点掉一个随即禁用的按钮，焦点也会退回 `document.body`。
 * 这两种时候浮层明明开着，快捷键却会从它背后穿过去。
 *
 * 所以两条都要：焦点在浮层里算，文档里存在一个没有被收起的浮层也算。
 */
function overlayIsActive(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest(OVERLAY) !== null) {
    return true;
  }
  return [...document.querySelectorAll(OVERLAY)].some((node) => node.closest(HIDDEN) === null);
}

/**
 * 裸 `Esc` 在输入控件里另有含义——侧栏的「搜索任务」按 `Esc` 是关掉搜索，不是掐掉正在
 * 跑的任务，而那个处理没有 `preventDefault`，拦不住 window 上的这一层。带修饰键的绑定
 * 不在此列：用户特意把停止改成 Ctrl+Shift+X，就是要它在哪儿都能用。
 *
 * 消息输入区是例外中的例外——`AppComposer` 先处理并 `preventDefault`，那里照旧停得下来。
 */
function yieldsToTextField(binding: string, target: EventTarget | null): boolean {
  if (binding !== 'Escape') {
    return false;
  }
  return (
    target instanceof Element &&
    target.closest('input,textarea,select,[contenteditable="true"]') !== null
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
        overlayIsActive(event.target)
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
      if (
        field === 'stopGeneration' &&
        (!props.busy || yieldsToTextField(state.appShortcuts.stopGeneration, event.target))
      ) {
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
