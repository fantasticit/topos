import { byRecency } from './session-order.js';
import { useEffect } from 'react';
import { message } from 'antd';
import { shortcutMatches, type AppShortcuts } from './app-shortcuts.js';
import { clampTypeSize, DEFAULT_APPEARANCE } from './appearance.js';
import type { AppAction, AppState } from './app-state.js';
import { registerWindowShortcut, toggleFullscreen } from './native-shortcuts.js';

export function adjacentSessionId(state: AppState, delta: number): string | undefined {
  const sessions = byRecency(state.sessions);
  const at = sessions.findIndex((session) => session.sessionId === state.currentSessionId);
  return sessions[at < 0 ? 0 : at + delta]?.sessionId;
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
        document.querySelector('[role="dialog"]')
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
        (!props.busy || document.querySelector('[role="dialog"], [data-recording="true"]'))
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
    Equal: state.typeSize + 1,
    Minus: state.typeSize - 1,
    Digit0: DEFAULT_APPEARANCE.typeSize,
  }[event.code];
  if (size === undefined) {
    return false;
  }
  event.preventDefault();
  dispatch({ type: 'appearance', appearance: { typeSize: clampTypeSize(size) } });
  return true;
}
