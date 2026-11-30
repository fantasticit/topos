import { useEffect, useRef, useState, type ComponentType, type DependencyList } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from 'antd';
import {
  connectPluginSurface,
  surfaceRootOptions,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import styles from './workbench.module.css';
export type { PluginSurfaceClient };
export interface Scope {
  client: PluginSurfaceClient;
  workspaceId: string;
  workspaceName: string;
  sessionId?: string | undefined;
}
export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('结果格式不可用');
  }
  return value as Record<string, unknown>;
}
export function useOperation() {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const run = async (operation: () => Promise<unknown>) => {
    if (lock.current) {
      return;
    }
    lock.current = true;
    setPending(true);
    setError('');
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '请求失败，请重试。');
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return { pending, error, run };
}
export function useResource<T>(load: () => Promise<T>, dependencies: DependencyList) {
  const [value, setValue] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setValue(undefined);
    void load()
      .then((next) => {
        if (active) {
          setValue(next);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : '读取失败，请重试。');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [...dependencies, revision]);
  return { value, loading, error, reload: () => setRevision((old) => old + 1) };
}
export function Feedback({
  error,
  loading,
  retry,
}: {
  error: string;
  loading?: boolean;
  retry?: () => void;
}) {
  if (error) {
    return (
      <p role="alert">
        {error}
        {retry ? <Button onClick={retry}>重新读取</Button> : null}
      </p>
    );
  }
  return loading ? <p role="status">正在读取…</p> : null;
}
/** 嵌入根只使用公开 surface 客户端和宿主身份；插件停用时由宿主销毁。 */
export async function mountOwner(
  id: string,
  Component: ComponentType<Scope>,
  element: HTMLElement,
  provided?: PluginSurfaceClient,
  needsSession = true,
  fillHeight = false,
): Promise<() => void> {
  const client = provided ?? (await connectPluginSurface(id, { waitForThemeCommit: true }));
  const root = createRoot(element, surfaceRootOptions());
  try {
    const workspace = object(object(await client.call('workspace.current')).workspace);
    if (typeof workspace.id !== 'string' || typeof workspace.name !== 'string') {
      throw new Error('工作区不可用');
    }
    const session = needsSession ? object(await client.call('conversation.current')) : undefined;
    if (needsSession && typeof session?.sessionId !== 'string') {
      throw new Error('任务不可用');
    }
    const scope: Scope = {
      client,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      sessionId: typeof session?.sessionId === 'string' ? session.sessionId : undefined,
    };
    await new Promise<void>((resolve) => {
      root.render(
        <SurfaceConfigProvider
          scheme={document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light'}
        >
          <Ready ready={resolve} client={client} fillHeight={fillHeight}>
            <Component {...scope} />
          </Ready>
        </SurfaceConfigProvider>,
      );
    });
    return () => {
      root.unmount();
      if (!provided) {
        client.close();
      }
    };
  } catch (error) {
    root.unmount();
    if (!provided) {
      client.close();
    }
    throw error;
  }
}
function Ready({
  ready,
  children,
  client,
  fillHeight,
}: {
  ready(): void;
  children: React.ReactNode;
  client: PluginSurfaceClient;
  fillHeight: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ready();
    let lastHeight = -1;
    const report = () => {
      const height = Math.max(96, Math.ceil(root.current?.scrollHeight ?? 0));
      if (height !== lastHeight) {
        lastHeight = height;
        void client.report({ height }).catch(() => undefined);
      }
    };
    const observer = new ResizeObserver(report);
    if (root.current) {
      observer.observe(root.current);
    }
    report();
    return () => observer.disconnect();
  }, [ready, client]);
  return (
    <div ref={root} className={`${styles.pane} ${fillHeight ? styles.fillPane : ''}`}>
      {children}
    </div>
  );
}
