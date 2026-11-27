import { surfaceRootOptions } from '@topos/plugin-ui-api';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import type { ListedWorkspace } from '@topos/ui/surface.js';
import { AppStatics, appMessage } from '@topos/ui/shared/ui/app-statics.js';

import {
  createLibraryService,
  type LibraryService,
  type LibrarySurfaceCalls,
} from './library/data/library-service.js';
import type { LibraryPage } from './library/data/library-parse.js';
import type { LibraryTask } from './library/model/library-hierarchy.js';
import type { LibraryRow } from './library/model/library-row.js';
import { LibraryPane } from './library/ui/AppLibrary.js';
import { LIBRARY_CHANGED_TOPIC } from './surface-id.js';

/** 「我的文件」隔离界面只用到界面桥的这几样。 */
export type LibrarySurfaceClient = LibrarySurfaceCalls &
  Pick<PluginSurfaceClient, 'close' | 'subscribe'>;

/** 页面组件对界面桥的要求：主题订阅可缺省（用例与预览不接它即不实时）。 */
export type LibrarySurfaceAppClient = LibrarySurfaceCalls &
  Partial<Pick<PluginSurfaceClient, 'subscribe'>>;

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
/**
 * 按当前筛选列一页；只认最近一次的答复（筛选切换与实时重列交错时，晚到的旧答复不得覆盖新的）。
 * 订资料库变更主题：收到变化或 resync 就重列一次——迁入隔离界面之前 App 按发布帧补行，
 * 这里由 owner 自己的主题接回来（design §23.19，G5 主题桥）。
 */
function useLibraryPage(client: LibrarySurfaceAppClient, service: LibraryService) {
  const [page, setPage] = useState<LibraryPage>(EMPTY_PAGE);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const kind = useRef('');
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const ticket = (latest.current += 1);
    setLoadState('loading');
    setLoadError('');
    void service
      .search(kind.current)
      .then((next) => {
        if (ticket === latest.current) {
          setPage(next);
          setLoadState('ready');
        }
      })
      .catch((reason: unknown) => {
        if (ticket === latest.current) {
          setLoadState('error');
          setLoadError(reason instanceof Error ? reason.message : '文件清单无法读取，请重试。');
        }
      });
  }, [service]);
  useEffect(() => client.subscribe?.(LIBRARY_CHANGED_TOPIC, refresh, refresh), [client, refresh]);
  const onKindChange = useCallback(
    (next: string) => {
      kind.current = next;
      refresh();
    },
    [refresh],
  );
  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );
  return { page, onKindChange, loadState, loadError, refresh };
}

export function LibrarySurfaceApp(props: {
  readonly client: LibrarySurfaceAppClient;
  readonly scheme: LibrarySurfaceScheme;
  readonly typeSize?: number | undefined;
}) {
  const service = useMemo(() => createLibraryService(props.client), [props.client]);
  const { page, onKindChange, loadState, loadError, refresh } = useLibraryPage(
    props.client,
    service,
  );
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
  const onAddToTask = useCallback(
    (rows: readonly LibraryRow[], signal: AbortSignal, onPrepared: (count: number) => void) => {
      const target = listing.currentWorkspaceId || rows[0]?.workspaceId;
      if (target === undefined || target === '') {
        return Promise.reject(new Error('未找到目标工作区，请选择工作区后重试。'));
      }
      return service.addToTask(rows, target, signal, onPrepared);
    },
    [listing.currentWorkspaceId, service],
  );
  const onReveal = useCallback(
    async (id: string, workspaceId: string | undefined) => {
      try {
        await service.reveal(id, workspaceId);
      } catch (error) {
        void appMessage().error(
          error instanceof Error
            ? error.message
            : '无法打开文件位置。文件可能已移动或删除，请在「我的文件」中预览或下载。',
        );
      }
    },
    [service],
  );
  return (
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={props.scheme}
      typeSize={props.typeSize}
      button={BUTTON_CONFIG}
    >
      <AppStatics>
        <LibraryPane
          loadState={loadState}
          loadError={loadError}
          onRetry={refresh}
          items={page.rows}
          omitted={page.omitted}
          workspaces={listing.workspaces}
          sessions={tasks}
          onRetrieve={service.retrieve}
          onRetrieveOriginal={service.retrieveOriginal}
          onExplain={service.explain}
          onReveal={onReveal}
          onDelete={service.remove}
          onKindChange={onKindChange}
          onAddToTask={onAddToTask}
        />
      </AppStatics>
    </SurfaceConfigProvider>
  );
}

/** 平台当前的外观（`appearance.tokens`）：亮暗与字号以平台说的为准，问不到就退回缺省。 */
export interface LibrarySurfaceAppearance {
  readonly scheme: LibrarySurfaceScheme;
  readonly typeSize?: number;
  /** 字体平滑（与 App 根元素同一个开关，缺省开）。 */
  readonly fontSmoothing?: boolean;
}

export async function surfaceAppearanceOf(
  client: Pick<LibrarySurfaceCalls, 'call'>,
): Promise<LibrarySurfaceAppearance> {
  try {
    const tokens = (await client.call('appearance.tokens')) as {
      readonly appearance?: {
        readonly scheme?: unknown;
        readonly typeSize?: unknown;
        readonly fontSmoothing?: unknown;
      };
    } | null;
    const appearance = tokens?.appearance;
    return {
      scheme: appearance?.scheme === 'dark' ? 'dark' : 'light',
      ...(typeof appearance?.typeSize === 'number' ? { typeSize: appearance.typeSize } : {}),
      ...(typeof appearance?.fontSmoothing === 'boolean'
        ? { fontSmoothing: appearance.fontSmoothing }
        : {}),
    };
  } catch {
    return { scheme: 'light' };
  }
}

/** 把平台外观落到界面文档根上：与 App 根元素同一组属性与变量，`tokens.css` 按它们接住。 */
export function paintSurfaceRoot(root: HTMLElement, appearance: LibrarySurfaceAppearance): void {
  root.dataset['scheme'] = appearance.scheme;
  root.dataset['fontSmoothing'] = appearance.fontSmoothing === false ? 'off' : 'on';
  if (appearance.typeSize !== undefined) {
    root.style.setProperty('--type-size', `${String(appearance.typeSize)}px`);
  }
}

/** 连上平台、读一次外观、挂上这一页；返回卸载函数。连接方式由调用方给（用例换成假的）。 */
export async function mountLibrarySurface(
  element: HTMLElement,
  connect: () => Promise<LibrarySurfaceClient>,
): Promise<() => void> {
  const client = await connect();
  const appearance = await surfaceAppearanceOf(client);
  paintSurfaceRoot(document.documentElement, appearance);
  const root = createRoot(element, surfaceRootOptions());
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
