import { JsonFileReaderProvider } from '@/shared/ui/JsonFileInput.js';
import { NavigationGuardDialog } from '@/shared/ui/NavigationGuard.js';
import { chooseJsonFile, fileDialogInvoke } from '@/platform/desktop/desktop-system.js';
const readJsonFile = () => chooseJsonFile(window);
import { SurfaceContextsProvider, type SurfaceContexts } from '@/app/routing/surface-retention.js';
import { desktopOpenerOf, openDesktopLink } from '@/platform/desktop/open-link.js';
import { defaultAppOpenerOf } from '@/platform/desktop/open-with-default-app.js';
import { DefaultAppOpenerProvider } from '@topos/ui/shared/ui/DefaultAppOpenerProvider.js';
import { folderPickerOf } from '@/platform/desktop/pick-folder.js';
import { createAvatarSource } from '@/platform/host/avatar-source.js';
import type { AvatarRef } from '@/shared/lib/avatar-source.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import {
  useSurfaceAntdTheme,
  themePopupContainer,
} from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import type { antdTheme } from '@/shared/theme/antd-theme.js';
import { brandIconMapOf, type PluginCatalogRow } from '@/features/capabilities/data/index.js';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { AgentAvatarProvider } from '@/shared/ui/AgentAvatar.js';
import { fileSourcePageTitleOf } from '@/app/composition/use-conversation-files.js';
import { FilePageTitleProvider } from '@/shared/ui/FilePageTitleProvider.js';
import { ExternalLinkProvider } from '@/shared/ui/ExternalLinkProvider.js';
import { FolderPickerProvider } from '@/shared/ui/FolderPickerProvider.js';
import { AppStatics } from '@/shared/ui/app-statics.js';
import { SurfaceAppearanceIntentProvider } from '@/app/routing/surface-appearance-intent.js';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useMemo, type ReactNode } from 'react';
import { ModelRuntimeProvider } from '@/features/models/application/index.js';
import { useFolderBrowser } from '@/features/workspaces/application/index.js';
import { FolderBrowserModal } from '@/features/workspaces/index.js';
import type { WorkspaceService } from '@/features/workspaces/model/index.js';

/**
 * 全局 provider 都摆在这一层。
 *
 * **几个数据源从前在 `AppWorkspace` 里各造一次再当 props 传进来，现在收在这里**：
 * 它们无一例外只有这一个消费方（就是下面这几个 provider），而 `AppWorkspace` 已经
 * 顶到单文件行数上限——把"哪个源接哪个 provider"放在装配 provider 的地方，比在
 * 一个七百行的组件里造好再传一格更说得通。
 */
const BUTTON_CONFIG = { autoInsertSpace: false } as const;

export function AppProviders(props: {
  readonly modelChannels?:
    readonly import('@/platform/host/contracts/model-listings.js').ListedModelChannel[] | undefined;
  readonly scheme: 'light' | 'dark';
  readonly typeSize: number;
  readonly wallpaper: boolean;
  readonly surface: Parameters<typeof antdTheme>[3];
  readonly bridge: HostBridge | undefined;
  /** 目录浏览器要它（浏览器里那条降级选择路），没连上后台服务时是 `undefined`。 */
  readonly workspaceService: WorkspaceService | undefined;
  readonly avatars: ReadonlyMap<string, AvatarRef>;
  /** 插件目录：品牌图标由各插件在清单里声明，平台按种子通用渲染。 */
  readonly pluginCatalog?: readonly PluginCatalogRow[] | undefined;
  /** 当前会话承接本机网页的右侧预览；没有会话时不接管，交回系统浏览器。 */
  readonly onOpenLocalPage?: ((url: string) => void) | undefined;
  /** 平台此刻知道还存在的工作区与会话：保留着的插件界面在它们被删除时释放。 */
  readonly surfaceContexts?: SurfaceContexts | null | undefined;
  readonly children: ReactNode;
}) {
  const bridge = props.bridge;
  const openLink = useMemo(
    () =>
      desktopOpenerOf(window) === undefined
        ? undefined
        : (href: string) => {
            void openDesktopLink(window, href, props.onOpenLocalPage);
          },
    [props.onOpenLocalPage],
  );
  // 桌面壳里才有；作为上下文的值往下传，身份钉住。
  const openWithDefaultApp = useMemo(() => defaultAppOpenerOf(window), []);
  const brandIcons = useMemo(
    () => brandIconMapOf(props.pluginCatalog ?? []),
    [props.pluginCatalog],
  );
  const filePageTitle = useMemo(
    () => fileSourcePageTitleOf(props.pluginCatalog ?? []),
    [props.pluginCatalog],
  );
  const avatarSource = useMemo(() => createAvatarSource(bridge), [bridge]);
  /*
   * **「挑一个本机目录」这件事在这里定成一条，往下只交结果。**
   *
   * 桌面壳里走原生选择器（`pick_path`）；浏览器里没有对等物——`showDirectoryPicker`
   * 只交得出目录名，交不出 `/Users/me/project`（理由整段在 `pick-folder.ts`）。降级路
   * 因此是**问宿主要目录**：它跑在 Node 里，路径由它算（`use-folder-browser.ts`）。
   *
   * **原生优先**（`folderPickerOf`），两条路的形状一模一样，所以消费方一个字都不用改。
   * 对话框摆在 `ConfigProvider` 之内：它要跟着当前主题与中文语言包走。
   */
  const { pick, browser } = useFolderBrowser(props.workspaceService);
  /*
   * **`ConfigProvider` 的每一格都要身份稳定。** 它按浅比较判断配置变没变：现算的
   * `theme`、现写的 `button` 字面量会让根组件每收一帧，全应用每一个 antd 组件的上下文
   * 都失效，`memo` 过的子树也拦不住，cssinjs 还要把 token 重算一遍。
   */
  // 桌面壳里它每次都包一个新闭包；作为上下文的值往下传，身份就得钉住。
  const folderPicker = useMemo(() => folderPickerOf(window, pick), [pick]);
  const folderPickerWithError = useMemo(
    () => folderPickerOf(window, pick, { onFailure: 'throw' }),
    [pick],
  );
  const theme = useSurfaceAntdTheme(props.scheme, props.typeSize, props.surface, props.wallpaper);
  return (
    <ExternalLinkProvider open={openLink}>
      <DefaultAppOpenerProvider open={openWithDefaultApp}>
        <ConfigProvider
          getPopupContainer={themePopupContainer}
          locale={zhCN}
          theme={theme}
          button={BUTTON_CONFIG}
        >
          {/*
           * **命令式浮层的 holder 挂在这里**，紧贴 `ConfigProvider` 之内。
           *
           * 提示条与确认框此前走 antd 的静态方法，那是另起的一棵 React 树，拿不到上面
           * 这份主题：暗色档下量到的是黑字压在深色面上、主按钮是 antd 缺省的蓝。挂上
           * 这一层之后 `appMessage()` / `appModal()` 交出的是上下文里那一份实例，整份
           * 主题（含用户自定义配色）自动跟上。论证在 `@topos/ui` 的 `app-statics.tsx`。
           */}
          <AppStatics>
            <NavigationGuardDialog />
            <FolderPickerProvider pick={folderPicker} pickWithError={folderPickerWithError}>
              <AgentAvatarProvider source={avatarSource} avatars={props.avatars}>
                <BrandIconProvider icons={brandIcons}>
                  <FilePageTitleProvider title={filePageTitle}>
                    <SurfaceAppearanceIntentProvider
                      value={{
                        scheme: props.scheme,
                        backgroundImage: props.wallpaper ? 'on' : 'off',
                      }}
                    >
                      <SurfaceContextsProvider value={props.surfaceContexts ?? null}>
                        <JsonFileReaderProvider
                          read={fileDialogInvoke(window) ? readJsonFile : undefined}
                        >
                          <ModelRuntimeProvider bridge={bridge} channels={props.modelChannels}>
                            {props.children}
                          </ModelRuntimeProvider>
                        </JsonFileReaderProvider>
                      </SurfaceContextsProvider>
                    </SurfaceAppearanceIntentProvider>
                  </FilePageTitleProvider>
                </BrandIconProvider>
              </AgentAvatarProvider>
              <FolderBrowserModal browser={browser} />
            </FolderPickerProvider>
          </AppStatics>
        </ConfigProvider>
      </DefaultAppOpenerProvider>
    </ExternalLinkProvider>
  );
}
