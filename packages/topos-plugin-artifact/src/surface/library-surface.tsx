import { ConfigProvider, Modal, Tabs } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import type { ListedWorkspace } from '@topos/ui/platform/host/contracts/workspace-listings.js';
import { AppStatics } from '@topos/ui/shared/ui/app-statics.js';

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
import { CollaborationWorkspace } from './collaboration/CollaborationWorkspace.js';
import { CloudLibrary } from './library/cloud/CloudLibrary.js';
import { CloudConflictDialog } from './library/cloud/CloudFilePanels.js';
import { isNameConflict, readableError } from './library/cloud/cloud-types.js';

/** 「我的文件」隔离界面只用到界面桥的这几样。 */
export type LibrarySurfaceClient = LibrarySurfaceCalls &
  Pick<PluginSurfaceClient, 'close' | 'subscribe' | 'onAppearance'>;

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

interface CloudUploadSource {
  readonly id: string;
  readonly workspaceId: string | undefined;
  readonly name: string;
}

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
  const kind = useRef('');
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const ticket = (latest.current += 1);
    void service.search(kind.current).then((next) => {
      if (ticket === latest.current) {
        setPage(next);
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
  return { page, onKindChange };
}

export function LibrarySurfaceApp(props: {
  readonly client: LibrarySurfaceAppClient;
  readonly scheme: LibrarySurfaceScheme;
  readonly typeSize?: number | undefined;
}) {
  const [view, setView] = useState<'library' | 'cloud' | 'collaboration'>('library');
  const [pendingArtifact, setPendingArtifact] = useState<
    | {
        readonly id: string;
        readonly workspaceId: string | undefined;
      }
    | undefined
  >();
  const [pendingCloudUpload, setPendingCloudUpload] = useState<CloudUploadSource | null>(null);
  const [cloudConflict, setCloudConflict] = useState<CloudUploadSource | null>(null);
  const [cloudRefreshKey, setCloudRefreshKey] = useState(0);
  const cloudUploadGeneration = useRef(0);
  const service = useMemo(() => createLibraryService(props.client), [props.client]);
  const { page, onKindChange } = useLibraryPage(props.client, service);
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
  const saveToCloud = async (
    source: CloudUploadSource,
    onConflict: 'error' | 'replace' | 'keepBoth' = 'error',
    keepDialogOnError = false,
  ) => {
    const generation = cloudUploadGeneration.current;
    try {
      const status = (await props.client.callControl('collab.status')) as { connected: boolean };
      if (generation !== cloudUploadGeneration.current) {
        return;
      }
      if (!status.connected) {
        setPendingCloudUpload(source);
        setView('cloud');
        return;
      }
      await props.client.callControl('collab.files.from-artifact', {
        id: source.id,
        ...(source.workspaceId === undefined ? {} : { workspaceId: source.workspaceId }),
        onConflict,
      });
      if (generation !== cloudUploadGeneration.current) {
        return;
      }
      setPendingCloudUpload(null);
      setCloudRefreshKey((value) => value + 1);
      setView('cloud');
    } catch (cause) {
      if (generation !== cloudUploadGeneration.current) {
        return;
      }
      if (isNameConflict(cause) && onConflict === 'error') {
        setCloudConflict(source);
        return;
      }
      const status = await props.client.callControl('collab.status').catch(() => null);
      if (generation !== cloudUploadGeneration.current) {
        return;
      }
      if (status !== null && !(status as { connected: boolean }).connected) {
        setCloudConflict(null);
        setPendingCloudUpload(source);
        setView('cloud');
        return;
      }
      if (keepDialogOnError) {
        throw cause;
      }
      Modal.error({ title: '未能保存到云端资料', content: readableError(cause) });
    }
  };
  return (
    <ConfigProvider locale={zhCN} theme={theme} button={BUTTON_CONFIG}>
      <AppStatics>
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 12 }}>
          <Tabs
            activeKey={view}
            onChange={(key) => {
              if (key !== 'cloud') {
                cloudUploadGeneration.current += 1;
                setPendingCloudUpload(null);
              }
              setView(key as 'library' | 'cloud' | 'collaboration');
            }}
            items={[
              { key: 'library', label: '本地文件' },
              { key: 'cloud', label: '云端资料' },
              { key: 'collaboration', label: '协作页面' },
            ]}
          />
          <div style={{ flex: 1, minHeight: 0 }}>
            {view === 'cloud' && (
              <CloudLibrary
                client={props.client}
                refreshKey={cloudRefreshKey}
                onBack={() => {
                  cloudUploadGeneration.current += 1;
                  setPendingCloudUpload(null);
                  setView('library');
                }}
                onLogin={() => {
                  if (pendingCloudUpload !== null) {
                    void saveToCloud(pendingCloudUpload);
                  }
                }}
              />
            )}
            {view === 'collaboration' && (
              <CollaborationWorkspace
                client={props.client}
                onBack={() => {
                  setPendingArtifact(undefined);
                  setView('library');
                }}
                {...(pendingArtifact === undefined ? {} : { initialArtifact: pendingArtifact })}
                onCreated={() => setPendingArtifact(undefined)}
              />
            )}
            {view === 'library' && (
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
                onCreatePage={async (id, workspaceId) => {
                  setPendingArtifact({ id, workspaceId });
                  setView('collaboration');
                }}
                onSaveCloud={(id, workspaceId, name) => saveToCloud({ id, workspaceId, name })}
              />
            )}
          </div>
        </div>
        {cloudConflict === null ? null : (
          <CloudConflictDialog
            name={cloudConflict.name}
            onCancel={() => {
              cloudUploadGeneration.current += 1;
              setCloudConflict(null);
            }}
            onChoose={(choice) => saveToCloud(cloudConflict, choice, true)}
          />
        )}
      </AppStatics>
    </ConfigProvider>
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
  const root = createRoot(element);
  let live = true;
  let generation = 0;
  const apply = (appearance: LibrarySurfaceAppearance) => {
    paintSurfaceRoot(document.documentElement, appearance);
    root.render(
      <LibrarySurfaceApp
        client={client}
        scheme={appearance.scheme}
        {...(appearance.typeSize === undefined ? {} : { typeSize: appearance.typeSize })}
      />,
    );
  };
  const refresh = async () => {
    const requestedAt = ++generation;
    const appearance = await surfaceAppearanceOf(client);
    if (live && requestedAt === generation) {
      apply(appearance);
    }
  };
  const stopAppearance = client.onAppearance(() => {
    void refresh();
  });
  await refresh();
  return () => {
    live = false;
    stopAppearance();
    root.unmount();
    client.close();
  };
}
