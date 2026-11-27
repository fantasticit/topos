import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Button } from '@topos/ui/controls.js';
import { appMessage } from '@topos/ui/shared/ui/app-statics.js';

import { PagePreviewPane } from '@/features/conversation/index.js';
import type { BackgroundProcessPort, GuiRow } from '@/features/conversation/model/index.js';
import { FilePreviewPane, PendingFilePreview } from '@/features/file-preview/index.js';
import type { FileEntry } from '@/features/file-sources/index.js';
import type { ConversationFilePorts } from '@/app/composition/use-conversation-files.js';
import type {
  WorkspaceBrowserPort,
  WorkspaceFileOpenRequest,
} from '@/features/workspaces/model/index.js';
import { useCompactViewport } from '@/shared/lib/use-compact-viewport.js';
import { ProcessMonitor } from '@/features/native-desktop/index.js';
import styles from '@/shared/ui/layout.module.css';

import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
  type PluginCatalogSurface,
} from '@/features/capabilities/data/index.js';

import { ConversationPluginTab } from './ConversationPluginTab.js';
import { ConversationMonitor } from './ConversationMonitor.js';
import type { InspectorSectionsInput } from './InspectorSections.js';
import { useSidebarBrowser, type SidebarBrowserState } from './use-sidebar-browser.js';
import type { useWorkspaceNavigation } from './use-workspace-navigation.js';
import type { DockPluginInfo } from '@/features/conversation/index.js';

const WorkspaceFileBrowser = lazy(() =>
  import('@/features/workspaces/index.js').then(({ WorkspaceFileBrowser }) => ({
    default: WorkspaceFileBrowser,
  })),
);

export type InspectorTabId =
  'monitor' | 'resources' | 'files' | 'browser' | 'file-preview' | `plugin:${string}`;

function pluginTabId(surface: PluginCatalogSurface): InspectorTabId {
  return `plugin:${surface.pluginId}:${surface.id}`;
}

type InspectorView = Pick<
  ReturnType<typeof useWorkspaceNavigation>,
  | 'visiblePreview'
  | 'visiblePending'
  | 'visiblePage'
  | 'dismissPagePreview'
  | 'openFileEntry'
  | 'setTranscriptPreview'
>;

export interface ConversationInspectorState {
  readonly activeTab: InspectorTabId;
  readonly pluginTabs?: readonly PluginCatalogSurface[];
  readonly compact: boolean;
  readonly previewOpen: boolean;
  readonly visible: boolean;
  readonly browser: SidebarBrowserState;
  readonly selectTab: (tab: InspectorTabId) => void;
  readonly toggle: () => void;
  readonly close: () => void;
}

export function useConversationInspector(props: {
  readonly sessionId: string | null;
  readonly workspaceFiles:
    | {
        browser: WorkspaceBrowserPort | undefined;
        workspaceId: string;
        onClose: () => void;
        onRevealWorkspace?: (() => void) | undefined;
        request?: WorkspaceFileOpenRequest | undefined;
      }
    | undefined;
  readonly view: InspectorView;
  readonly onOpenWorkspaceFiles: () => void;
  readonly catalog?: readonly PluginCatalogRow[] | undefined;
}): ConversationInspectorState {
  const compact = useCompactViewport();
  const [activeTab, setActiveTab] = useState<InspectorTabId>('monitor');
  const [requestedVisible, setRequestedVisible] = useState(false);
  const activatedPage = useRef<string | null>(null);
  const browser = useSidebarBrowser({
    sessionId: props.sessionId,
    requestedPage: props.view.visiblePage,
  });
  const filesOpen = props.workspaceFiles !== undefined;
  const pageOpen = props.view.visiblePage !== null;
  const pageEventKey =
    props.view.visiblePage === null
      ? null
      : `${props.view.visiblePage.sessionId}:${String(props.view.visiblePage.opened)}`;
  const artifactOpen = props.view.visiblePreview !== null || props.view.visiblePending !== null;
  const pluginTabs =
    props.sessionId === null ? [] : activeCatalogSurfaces(props.catalog ?? [], 'conversation-tab');
  const pluginTabAvailable = pluginTabs.some((surface) => pluginTabId(surface) === activeTab);
  const previewOpen = filesOpen || pageOpen || artifactOpen;
  const visible = requestedVisible || previewOpen;

  useEffect(() => {
    setRequestedVisible(false);
    setActiveTab('monitor');
  }, [props.sessionId, compact]);
  useEffect(() => {
    if (filesOpen) {
      setRequestedVisible(true);
      setActiveTab('files');
    }
  }, [filesOpen, props.sessionId]);
  /*
   * 正文里的文件链接每点一次带一个新序号（design.md D4）：文件栏早已开着、用户停在别的页签时，
   * 上面那条按「开没开」触发的切换不会再跑，所以按序号再切一次。
   */
  const fileRequestSeq = props.workspaceFiles?.request?.seq;
  useEffect(() => {
    if (fileRequestSeq !== undefined) {
      setRequestedVisible(true);
      setActiveTab('files');
    }
  }, [fileRequestSeq]);
  useEffect(() => {
    if (pageEventKey === null || activatedPage.current === pageEventKey) {
      return;
    }
    activatedPage.current = pageEventKey;
    setRequestedVisible(true);
    setActiveTab('browser');
  }, [pageEventKey]);
  useEffect(() => {
    if (artifactOpen) {
      setRequestedVisible(true);
      setActiveTab('file-preview');
    }
  }, [artifactOpen, props.sessionId, props.view.visiblePreview?.id, props.view.visiblePending]);
  useEffect(() => {
    const activeExists =
      activeTab === 'monitor' ||
      activeTab === 'files' ||
      activeTab === 'browser' ||
      activeTab === 'resources' ||
      pluginTabAvailable ||
      (activeTab === 'file-preview' && artifactOpen);
    if (!activeExists) {
      setActiveTab('monitor');
    }
  }, [activeTab, artifactOpen, pluginTabAvailable]);
  const close = useCallback(() => {
    setRequestedVisible(false);
    props.workspaceFiles?.onClose();
    if (props.view.visiblePage !== null) {
      props.view.dismissPagePreview();
    }
    if (props.view.visiblePreview !== null || props.view.visiblePending !== null) {
      props.view.setTranscriptPreview(null);
    }
    document.querySelector<HTMLButtonElement>('[data-inspector-toggle]')?.focus();
  }, [props.workspaceFiles, props.view]);

  const selectTab = (tab: InspectorTabId) => {
    setActiveTab(tab);
    setRequestedVisible(true);
    if (tab === 'files' && !filesOpen) {
      props.onOpenWorkspaceFiles();
    }
  };

  const toggle = () => {
    if (visible) {
      close();
      return;
    }
    setActiveTab('monitor');
    setRequestedVisible(true);
  };

  useEffect(() => {
    if (!visible) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [close, visible]);

  return {
    activeTab,
    pluginTabs,
    compact,
    previewOpen,
    visible,
    browser,
    selectTab,
    toggle,
    close,
  };
}

interface InspectorTab {
  readonly id: InspectorTabId;
  readonly label: string;
  readonly panel: ReactNode;
}

function selectTabByKey(event: ReactKeyboardEvent<HTMLDivElement>): void {
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const current = tabs.findIndex((tab) => tab === event.target);
  if (current < 0) {
    return;
  }
  const index = tabIndexByKey(event.key, current, tabs.length);
  const next = index === undefined ? undefined : tabs[index];
  if (next !== undefined) {
    event.preventDefault();
    next.focus();
    next.click();
  }
}

function tabIndexByKey(key: string, current: number, count: number): number | undefined {
  switch (key) {
    case 'ArrowLeft':
      return (current + count - 1) % count;
    case 'ArrowRight':
      return (current + 1) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
}

export function ConversationInspector(props: {
  readonly state: ConversationInspectorState;
  readonly sessionId: string | null;
  readonly paneRef: (node: HTMLDivElement | null) => void;
  readonly rows: readonly GuiRow[];
  readonly background?: BackgroundProcessPort | undefined;
  readonly workspaceFiles:
    | {
        browser: WorkspaceBrowserPort | undefined;
        workspaceId: string;
        onClose: () => void;
        onRevealWorkspace?: (() => void) | undefined;
        request?: WorkspaceFileOpenRequest | undefined;
      }
    | undefined;
  readonly view: InspectorView;
  readonly files: readonly FileEntry[];
  readonly fileActions: Pick<
    ConversationFilePorts,
    'canReveal' | 'reveal' | 'readOriginal' | 'canDownloadOriginal'
  >;
  readonly onOpenExternally?: ((url: string) => void) | undefined;
  readonly sections?: InspectorSectionsInput | undefined;
  readonly activityPlugins?: DockPluginInfo | undefined;
  /** 关右栏、离开对话页时为真：整列隐藏而不卸载，插件分区保留（A 类）。 */
  readonly hidden?: boolean | undefined;
}) {
  const bridge = props.sections?.bridge;
  const call = useCallback(
    (method: string, params?: Record<string, unknown>) =>
      bridge ? bridge.call(method, params) : Promise.reject(new Error('后台服务未连接。')),
    [bridge],
  );
  const tabs: InspectorTab[] = [
    {
      id: 'resources',
      label: '资源',
      panel: (
        <ProcessMonitor
          call={call}
          visible={props.state.activeTab === 'resources' && props.hidden !== true}
        />
      ),
    },
    {
      id: 'monitor',
      label: '任务监控',
      panel: (
        <ConversationMonitor
          rows={props.rows}
          files={props.files}
          sessionId={props.sessionId}
          background={props.background}
          onOpenFile={props.view.openFileEntry}
          sections={props.sections}
          visible={props.hidden !== true}
          {...(props.activityPlugins === undefined ? {} : { plugins: props.activityPlugins })}
        />
      ),
    },
  ];
  for (const surface of props.state.pluginTabs ?? []) {
    const id = pluginTabId(surface);
    tabs.push({
      id,
      label: surface.title,
      panel: (
        <ConversationPluginTab
          surface={surface}
          sections={props.sections}
          visible={props.state.activeTab === id && props.hidden !== true}
        />
      ),
    });
  }
  tabs.push({
    id: 'files',
    label: '工作区文件',
    panel: props.workspaceFiles ? (
      <Suspense fallback={null}>
        <WorkspaceFileBrowser {...props.workspaceFiles} embedded />
      </Suspense>
    ) : (
      <div className={styles.inspectorEmpty}>正在打开工作区文件…</div>
    ),
  });
  tabs.push({
    id: 'browser',
    label: '浏览器',
    panel: (
      <PagePreviewPane
        {...props.state.browser}
        {...(props.onOpenExternally ? { onOpenExternally: props.onOpenExternally } : {})}
      />
    ),
  });
  if (props.view.visiblePreview !== null && props.view.visiblePending === null) {
    const item = props.view.visiblePreview;
    tabs.push({
      id: 'file-preview',
      label: '文件预览',
      panel: (
        <FilePreviewPane
          item={item}
          metadata={previewMetaOf(
            props.files.find((entry) => entry.owner === item.owner && entry.id === item.id),
          )}
          onReveal={
            props.fileActions.canReveal(item.owner)
              ? () => {
                  void props.fileActions.reveal(item).catch((error: unknown) => {
                    void appMessage().error(
                      error instanceof Error
                        ? error.message
                        : '无法打开文件位置。文件可能已移动或删除，请预览或下载文件。',
                    );
                  });
                }
              : undefined
          }
          onDownloadOriginal={
            props.fileActions.canDownloadOriginal(item.owner)
              ? () => props.fileActions.readOriginal(item)
              : undefined
          }
          onClose={() => props.view.setTranscriptPreview(null)}
        />
      ),
    });
  }
  if (props.view.visiblePending !== null) {
    tabs.push({
      id: 'file-preview',
      label: '文件预览',
      panel: (
        <PendingFilePreview
          name={props.view.visiblePending}
          onClose={() => props.view.setTranscriptPreview(null)}
        />
      ),
    });
  }

  return (
    <div
      ref={props.hidden === true ? undefined : props.paneRef}
      className={styles.previewColumn}
      hidden={props.hidden === true}
      inert={props.hidden === true}
      data-preview-column="true"
      {...(props.workspaceFiles ? { 'data-testid': 'workspace-file-column' } : {})}
    >
      <header className={styles.inspectorHeader} data-inspector-header="true">
        <div
          className={styles.inspectorTabs}
          role="tablist"
          aria-label="侧边栏面板"
          onKeyDown={selectTabByKey}
        >
          {tabs.map((tab) => (
            <Button
              key={tab.id}
              type="text"
              role="tab"
              id={`inspector-tab-${tab.id}`}
              data-inspector-tab={tab.id}
              aria-controls={`inspector-panel-${tab.id}`}
              aria-selected={props.state.activeTab === tab.id}
              tabIndex={props.state.activeTab === tab.id ? 0 : -1}
              onClick={() => props.state.selectTab(tab.id)}
            >
              {tab.label}
            </Button>
          ))}
        </div>
        <Button
          type="text"
          className={styles.inspectorClose ?? ''}
          data-inspector-close="true"
          aria-label="关闭侧边栏"
          title="关闭侧边栏"
          onClick={props.state.close}
        >
          <span aria-hidden="true">×</span>
        </Button>
      </header>
      <div className={styles.inspectorBody}>
        {tabs.map((tab) => (
          <div
            key={tab.id}
            id={`inspector-panel-${tab.id}`}
            className={styles.inspectorPanel}
            role="tabpanel"
            aria-labelledby={`inspector-tab-${tab.id}`}
            hidden={props.state.activeTab !== tab.id}
          >
            {/* 通用监控保留交接连接，列隐藏时停止采样；文件、网页预览照旧随关闭卸下。 */}
            {props.hidden === true &&
            tab.id !== 'monitor' &&
            tab.id !== 'resources' &&
            !tab.id.startsWith('plugin:')
              ? null
              : tab.panel}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 预览栏头部那一行：来源给了大小与时间才摆（类型文字也由来源给）。 */
function previewMetaOf(entry: FileEntry | undefined) {
  return entry === undefined || entry.bytes === undefined || entry.mediaType === undefined
    ? undefined
    : {
        typeLabel: entry.typeLabel,
        bytes: entry.bytes,
        updatedAt: entry.updatedAt,
        mediaType: entry.mediaType,
      };
}
