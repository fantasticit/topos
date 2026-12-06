import { isPinnedToBottom } from '../../model/transcript/scroll-pin.js';

/**
 * **贴底跟随只有这一个状态源。**
 *
 * 此前有两套判据：`ScrollToLatest` 每次 scroll 都按离底 32px 重算，虚拟器按 0.5px 判
 * 「上一帧是否在底」，两边都会写 `scrollTop`。纯按距离判还有一个更要紧的毛病：流式时
 * 往上滚一小格（触控板的一次轻扫常常不到 32px），下一批内容一到就被钉回底部——看起来
 * 就是「滚不上去」。
 *
 * 现在解除与恢复各看各的信号：
 *
 *  - **解除只看用户意图**：向上的滚轮、向下拖的触摸、向上翻页类按键、把滚动条往上拖。
 *    滚动 1px 也立刻解除，与离底多远无关。程序写 `scrollTop`（钉底、补偿上方高度变化）
 *    永远不会解除。
 *  - **恢复要同时满足两件事**：用户做过一次「向下」的意图，且滚到了离底 32px 以内。
 *    只看距离的话，上方轮次长高时虚拟器补偿 `scrollTop` 那一下也会被当成「回到底部」。
 *  - 显式回到最新（发送、点「滚动到最新」）由调用方 {@link setFollowing} 直接恢复。
 */
interface FollowState {
  following: boolean;
  /** 用户做过向下的意图，下一次滚到底部附近即恢复跟随。 */
  armed: boolean;
  /** 正按着滚动条拖动；拖动期间往上移就是向上的意图。 */
  dragging: boolean;
  lastTop: number;
  touchY: number | undefined;
  attached: number;
  detach: (() => void) | undefined;
  readonly listeners: Set<(following: boolean) => void>;
}

const states = new WeakMap<HTMLElement, FollowState>();

function stateOf(pane: HTMLElement): FollowState {
  let state = states.get(pane);
  if (state === undefined) {
    state = {
      following: true,
      armed: false,
      dragging: false,
      lastTop: pane.scrollTop,
      touchY: undefined,
      attached: 0,
      detach: undefined,
      listeners: new Set(),
    };
    states.set(pane, state);
  }
  return state;
}

export function isFollowing(pane: HTMLElement): boolean {
  return stateOf(pane).following;
}

export function setFollowing(pane: HTMLElement, following: boolean): void {
  const state = stateOf(pane);
  state.armed = false;
  if (state.following === following) {
    return;
  }
  state.following = following;
  for (const listener of state.listeners) {
    listener(following);
  }
}

export function subscribeFollowing(
  pane: HTMLElement,
  listener: (following: boolean) => void,
): () => void {
  const state = stateOf(pane);
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
  };
}

const UP_KEYS = new Set(['PageUp', 'ArrowUp', 'Home']);
const DOWN_KEYS = new Set(['PageDown', 'ArrowDown', 'End', ' ']);

function canScroll(pane: HTMLElement): boolean {
  return pane.scrollHeight > pane.clientHeight;
}

function editableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select') !== null)
  );
}

function intentListeners(pane: HTMLElement, state: FollowState) {
  const leave = (): void => {
    if (canScroll(pane)) {
      setFollowing(pane, false);
    }
  };
  const arm = (): void => {
    state.armed = true;
  };
  return {
    wheel: (event: WheelEvent) => {
      if (event.deltaY < 0) {
        leave();
      } else if (event.deltaY > 0) {
        arm();
      }
    },
    keydown: (event: KeyboardEvent) => {
      if (editableTarget(event.target)) {
        return;
      }
      if (UP_KEYS.has(event.key) || (event.key === ' ' && event.shiftKey)) {
        leave();
      } else if (DOWN_KEYS.has(event.key)) {
        arm();
      }
    },
    // 落在滚动容器自身（而不是正文）上的按下，就是按住了滚动条。
    pointerdown: (event: PointerEvent) => {
      if (event.target === pane) {
        state.dragging = true;
        arm();
      }
    },
    pointerup: () => {
      state.dragging = false;
    },
    touchstart: (event: TouchEvent) => {
      state.touchY = event.touches[0]?.clientY;
    },
    touchmove: (event: TouchEvent) => {
      const y = event.touches[0]?.clientY;
      if (y === undefined || state.touchY === undefined) {
        return;
      }
      if (y > state.touchY) {
        leave();
      } else if (y < state.touchY) {
        arm();
      }
      state.touchY = y;
    },
    scroll: () => {
      const top = pane.scrollTop;
      if (state.dragging && top < state.lastTop) {
        leave();
      }
      state.lastTop = top;
      if (!state.following && state.armed && isPinnedToBottom(pane)) {
        setFollowing(pane, true);
      }
    },
  };
}

/** 在滚动容器上挂意图监听。可重复挂，按引用计数，最后一个卸下时才真正移除。 */
export function attachFollowIntent(pane: HTMLElement): () => void {
  const state = stateOf(pane);
  state.attached += 1;
  if (state.attached === 1) {
    const handlers = intentListeners(pane, state);
    const view = pane.ownerDocument.defaultView;
    pane.addEventListener('wheel', handlers.wheel, { passive: true });
    pane.addEventListener('keydown', handlers.keydown);
    pane.addEventListener('pointerdown', handlers.pointerdown);
    view?.addEventListener('pointerup', handlers.pointerup);
    pane.addEventListener('touchstart', handlers.touchstart, { passive: true });
    pane.addEventListener('touchmove', handlers.touchmove, { passive: true });
    pane.addEventListener('scroll', handlers.scroll, { passive: true });
    state.detach = () => {
      pane.removeEventListener('wheel', handlers.wheel);
      pane.removeEventListener('keydown', handlers.keydown);
      pane.removeEventListener('pointerdown', handlers.pointerdown);
      view?.removeEventListener('pointerup', handlers.pointerup);
      pane.removeEventListener('touchstart', handlers.touchstart);
      pane.removeEventListener('touchmove', handlers.touchmove);
      pane.removeEventListener('scroll', handlers.scroll);
    };
  }
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    state.attached -= 1;
    if (state.attached === 0) {
      state.detach?.();
      state.detach = undefined;
    }
  };
}
