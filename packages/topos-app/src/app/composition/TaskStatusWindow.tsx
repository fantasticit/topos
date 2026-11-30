import { SURFACE_BUTTON_CONFIG } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useWindowLifecycle } from '@/platform/desktop/use-window-lifecycle.js';
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { MenuSummary, ProcessMonitor } from '@/features/native-desktop/index.js';
import { fileDialogInvoke } from '@/platform/desktop/native-invoke.js';
import { ConfigProvider } from 'antd';
import { ActionButton } from '@topos/ui/v6.js';
import { TaskRuntimeProvider, useTaskRuntime } from '@/features/conversation/index.js';
import { TaskIslandProvider, TaskIslandWindowContents } from '@/features/conversation/index.js';
import { useDesktopPrivacy } from '@/features/preferences/application/index.js';
import { pullAppearance, adoptAppearance } from '@/features/preferences/data/index.js';
import { openHostBridge, type HostBridge } from '@/platform/host/host-bridge.js';
import { discoverHostEndpoint } from '@/platform/host/host-endpoint.js';
import { watchHostBridge } from '@/platform/host/host-watch.js';
import { openTaskWindow } from '@/platform/desktop/status-window.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { initialState, reduceApp } from './app-state.js';
import { useWorkspaceAppearance } from './use-workspace-appearance.js';
import { PrivacyScreen } from '@/features/preferences/index.js';

/** 独立组合入口不启动完整工作台，不写外观，也不把主窗口草稿视为空闲。 */
export function TaskStatusWindow({
  summary = false,
  content = false,
}: {
  summary?: boolean;
  content?: boolean;
}) {
  const [bridge, setBridge] = useState<HostBridge>();
  const [error, setError] = useState('');
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const reconnect = () => setConnectionAttempt((value) => value + 1);
  const [placementError, setPlacementError] = useState('');
  useEffect(() => {
    const failed = () => setPlacementError('窗口位置未能保存，请恢复连接后重新调整窗口。');
    const saved = () => setPlacementError('');
    window.addEventListener('desktop-window-placement-error', failed);
    window.addEventListener('desktop-window-placement-saved', saved);
    return () => {
      window.removeEventListener('desktop-window-placement-error', failed);
      window.removeEventListener('desktop-window-placement-saved', saved);
    };
  }, []);
  const [appearanceBridge, setAppearanceBridge] = useState<HostBridge>();
  const appearanceReady = bridge !== undefined && appearanceBridge === bridge;
  useWindowLifecycle(bridge, content ? 'content' : 'status', (reason) =>
    setError(reason instanceof Error ? reason.message : '窗口状态同步未完成，请重试。'),
  );
  const [state, dispatch] = useReducer(reduceApp, undefined, initialState);
  const base = useTaskRuntime();
  const privacy = useDesktopPrivacy(bridge);
  const covered = !bridge || privacy.covered;
  useWorkspaceAppearance(state, dispatch);
  const theme = useMemo(
    () => antdTheme(state.scheme, state.typeSize),
    [state.scheme, state.typeSize],
  );
  useEffect(() => {
    const controller = new AbortController();
    void watchHostBridge({
      signal: controller.signal,
      resolveEndpoint: () => discoverHostEndpoint(window),
      connect: (endpoint) => openHostBridge(endpoint),
      onBridge: (next) => {
        setBridge(next);
        if (next) {
          setError('');
        }
      },
      onError: setError,
    }).catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : '连接未完成，请重试。'),
    );
    return () => controller.abort();
  }, [connectionAttempt]);
  useEffect(() => {
    if (!bridge) {
      return;
    }
    let active = true;
    const accept = (action: Parameters<typeof dispatch>[0]) => {
      if (active) {
        dispatch(action);
      }
    };
    const failure = (reason: unknown) => {
      if (active) {
        setError(reason instanceof Error ? reason.message : '外观读取未完成。');
        // 本地主题已由承载层同步，外观读取失败仍可展示可恢复的连接提示。
        setAppearanceBridge(bridge);
      }
    };
    void pullAppearance(bridge, accept)
      .then(() => {
        if (active) {
          setAppearanceBridge(bridge);
        }
      })
      .catch(failure);
    const unsubscribe = bridge.subscribe((event) => {
      if (event.type === 'desktop') {
        void adoptAppearance(bridge, accept).catch(failure);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [bridge]);
  useEffect(() => {
    if (summary && bridge && appearanceReady && !privacy.loading) {
      void fileDialogInvoke(window)?.('desktop_summary_ready').catch(() =>
        setError('摘要窗口暂不可显示，请重新打开。'),
      );
    }
  }, [summary, bridge, appearanceReady, privacy.loading]);
  const call = useCallback(
    (method: string, params?: Record<string, unknown>) =>
      bridge ? bridge.call(method, params) : Promise.reject(new Error('后台服务未连接。')),
    [bridge],
  );
  const open = (workspaceId: string, sessionId: string) => {
    void openTaskWindow(workspaceId, sessionId).catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : '无法返回任务，请在主窗口打开。'),
    );
  };
  return (
    <ConfigProvider button={SURFACE_BUTTON_CONFIG} theme={theme}>
      <div
        hidden={covered}
        style={{ height: '100dvh', display: covered ? 'none' : 'flex', flexDirection: 'column' }}
      >
        {error ? <p role="alert">{error}</p> : null}
        {placementError ? <p role="alert">{placementError}</p> : null}
        <div style={{ flex: 1, minHeight: 0 }}>
          <TaskRuntimeProvider {...base} bridge={bridge} open={open}>
            {content && appearanceReady && !privacy.loading ? (
              <ProcessMonitor call={call} visible detached />
            ) : null}
            {summary ? <MenuSummary call={call} onOpen={open} /> : null}
            {!summary && !content ? (
              <TaskIslandProvider onReconnect={reconnect}>
                <TaskIslandWindowContents />
              </TaskIslandProvider>
            ) : null}
          </TaskRuntimeProvider>
        </div>
      </div>
      {covered ? (
        <PrivacyScreen role="dialog" aria-modal="true" aria-label="隐私屏" tabIndex={-1}>
          <strong>{!bridge || privacy.loading ? '正在确认内容可见状态' : '工作内容已隐藏'}</strong>
          <p>
            {(privacy.error ? '当前无法确认窗口状态，内容保持隐藏。请重试。' : error) ||
              '按任意非修饰键或点击以恢复工作。恢复操作不会传给任务。'}
          </p>
          <ActionButton data-privacy-retry="" onClick={bridge ? privacy.retry : reconnect}>
            {bridge ? '重新确认' : '重新连接'}
          </ActionButton>
        </PrivacyScreen>
      ) : null}
    </ConfigProvider>
  );
}
