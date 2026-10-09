import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import type { ListedWorkspace } from '@topos/ui/platform/host/contracts/workspace-listings.js';
import { AppStatics } from '@topos/ui/shared/ui/app-statics.js';

import { createLibraryService, type LibrarySurfaceCalls } from './library/data/library-service.js';
import type { LibraryPage } from './library/data/library-parse.js';
import type { LibraryTask } from './library/model/library-hierarchy.js';
import type { LibraryRow } from './library/model/library-row.js';
import { LibraryPane } from './library/ui/AppLibrary.js';

/** 「我的文件」隔离界面只用到界面桥的这几样。 */
export type LibrarySurfaceClient = LibrarySurfaceCalls & Pick<PluginSurfaceClient, 'close'>;

export type LibrarySurfaceScheme = 'light' | 'dark';

interface Listing {
  readonly currentWorkspaceId: string;
  readonly workspaces: readonly ListedWorkspace[];
}

const EMPTY_PAGE: LibraryPage = { rows: [], omitted: 0 };
const BUTTON_CONFIG = { autoInsertSpace: false } as const;

function listingOf(value: unknown): Listing {
  const row = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const workspaces = (Array.isArray(row.workspaces) ? row.workspaces : []).flatMap((one) => {
    const item = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>;
    return typeof item.id === 'string' && typeof item.name === 'string'
      ? [{ id: item.id, name: item.name }]
      : [];
  });
  return {
    currentWorkspaceId: typeof row.currentWorkspaceId === 'string' ? row.currentWorkspaceId : '',
    workspaces,
  };
}

/** `conversation.list` 的答复 → 树上「任务」那一层的名字（会话的显示名）。 */
function tasksOf(value: unknown): readonly LibraryTask[] {
  const row = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return (Array.isArray(row.conversations) ? row.conversations : []).flatMap((one) => {
    const item = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>;
    return typeof item.sessionId === 'string' && typeof item.workspaceId === 'string'
      ? [
          {
            sessionId: item.sessionId,
            workspaceId: item.workspaceId,
            ...(typeof item.title === 'string' ? { preview: item.title } : {}),
          },
        ]
      : [];
  });
}

/**
 * 「我的文件」那一页（硬切 C3c 自 App 迁入 Artifact 的 route 槽隔离界面）。页面主体逐字复用原组件；
 * 数据全经本插件 control，工作区与会话名经平台只读能力，「添加到任务」走 `composer.insertText`。
 */
export function LibrarySurfaceApp(props: {
  readonly client: LibrarySurfaceCalls;
  readonly scheme: LibrarySurfaceScheme;
  readonly typeSize?: number | undefined;
}) {
  const service = useMemo(() => createLibraryService(props.client), [props.client]);
  const [page, setPage] = useState<LibraryPage>(EMPTY_PAGE);
  const [listing, setListing] = useState<Listing>({ currentWorkspaceId: '', workspaces: [] });
  const [tasks, setTasks] = useState<readonly LibraryTask[]>([]);
  useEffect(() => {
    let live = true;
    void props.client
      .call('workspace.list')
      .then((value) => live && setListing(listingOf(value)))
      .catch(() => undefined);
    void props.client
      .call('conversation.list')
      .then((value) => live && setTasks(tasksOf(value)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [props.client]);
  const onKindChange = useCallback(
    (kind: string) => {
      void service.search(kind).then(setPage);
    },
    [service],
  );
  const onAddToTask = useCallback(
    (rows: readonly LibraryRow[], signal: AbortSignal) => {
      const target = listing.currentWorkspaceId || rows[0]?.workspaceId;
      if (target === undefined || target === '') {
        return Promise.reject(new Error('未找到目标工作区，请选择工作区后重试。'));
      }
      return service.addToTask(rows, target, signal);
    },
    [listing.currentWorkspaceId, service],
  );
  const theme = useMemo(
    () => antdTheme(props.scheme, props.typeSize),
    [props.scheme, props.typeSize],
  );
  return (
    <ConfigProvider locale={zhCN} theme={theme} button={BUTTON_CONFIG}>
      <AppStatics>
        <LibraryPane
          items={page.rows}
          omitted={page.omitted}
          workspaces={listing.workspaces}
          sessions={tasks}
          onRetrieve={service.retrieve}
          onExplain={service.explain}
          onReveal={service.reveal}
          onDelete={service.remove}
          onKindChange={onKindChange}
          onAddToTask={onAddToTask}
        />
      </AppStatics>
    </ConfigProvider>
  );
}

/** 平台当前的外观（`appearance.tokens`）：亮暗与字号以平台说的为准，问不到就退回缺省。 */
export async function surfaceAppearanceOf(
  client: Pick<LibrarySurfaceCalls, 'call'>,
): Promise<{ readonly scheme: LibrarySurfaceScheme; readonly typeSize?: number }> {
  try {
    const tokens = (await client.call('appearance.tokens')) as {
      readonly appearance?: { readonly scheme?: unknown; readonly typeSize?: unknown };
    } | null;
    const typeSize = tokens?.appearance?.typeSize;
    return {
      scheme: tokens?.appearance?.scheme === 'dark' ? 'dark' : 'light',
      ...(typeof typeSize === 'number' ? { typeSize } : {}),
    };
  } catch {
    return { scheme: 'light' };
  }
}

/** 连上平台、读一次外观、挂上这一页；返回卸载函数。连接方式由调用方给（用例换成假的）。 */
export async function mountLibrarySurface(
  element: HTMLElement,
  connect: () => Promise<LibrarySurfaceClient>,
): Promise<() => void> {
  const client = await connect();
  const appearance = await surfaceAppearanceOf(client);
  document.documentElement.dataset['scheme'] = appearance.scheme;
  if (appearance.typeSize !== undefined) {
    document.documentElement.style.setProperty('--type-size', `${String(appearance.typeSize)}px`);
  }
  const root = createRoot(element);
  root.render(
    <LibrarySurfaceApp
      client={client}
      scheme={appearance.scheme}
      {...(appearance.typeSize === undefined ? {} : { typeSize: appearance.typeSize })}
    />,
  );
  return () => {
    root.unmount();
    client.close();
  };
}
