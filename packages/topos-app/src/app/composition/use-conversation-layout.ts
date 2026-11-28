import { useDesktopLayout } from '@/features/native-desktop/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { useCallback } from 'react';
import type { ConversationInspectorState } from './ConversationInspector.js';

export function useConversationLayout(
  props: {
    sessionId: string | null;
    current?: unknown;
    route: string;
    overlays?: { bridge?: HostBridge | undefined } | undefined;
  },
  inspector: ConversationInspectorState,
) {
  const bridge = props.overlays?.bridge;
  const call = useCallback(
    (method: string, params?: Record<string, unknown>) =>
      bridge ? bridge.call(method, params) : Promise.reject(new Error('后台服务未连接。')),
    [bridge],
  );
  const layout = useDesktopLayout({
    call,
    sessionId: props.sessionId,
    enabled: props.route === 'transcript' && props.current !== undefined,
    restoreOpen: inspector.restoreOpen,
    open: () => inspector.selectTab(inspector.activeTab),
    close: inspector.close,
  });
  return {
    ...layout,
    actions: [
      {
        id: 'desktop-split',
        title: '左右分屏',
        label: '左右分屏',
        icon: 'columns',
        open: false,
        disabled: !layout.ready,
        onToggle: layout.split,
      },
      {
        id: 'desktop-reset',
        title: '重置布局',
        label: '重置布局',
        icon: 'reset-layout',
        open: false,
        disabled: !layout.ready,
        onToggle: layout.reset,
      },
    ],
  };
}
