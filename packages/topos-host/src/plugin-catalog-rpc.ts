import type {
  PluginFileSourceDeclaration,
  PluginBrandIconDeclaration,
  PluginMentionSourceDeclaration,
  PluginSurfaceDeclaration,
} from '@topos/plugin-contract';
import type {
  PluginRuntimeCatalogEntry,
  PluginRuntimeHost,
  PluginRuntimeSnapshot,
} from '@topos/plugin-runtime';

import type { ToposHost } from './host.js';

const catalogs = new WeakMap<ToposHost, readonly PluginRuntimeCatalogEntry[]>();
const activationControls = new WeakMap<ToposHost, PluginActivationControl>();

export interface PluginActivationControl extends Pick<PluginRuntimeHost, 'setEnabledPluginIds'> {
  snapshot?(): PluginRuntimeSnapshot;
}

export function pluginCatalogOf(host: ToposHost): readonly PluginRuntimeCatalogEntry[] {
  return activationControls.get(host)?.snapshot?.().catalog ?? catalogs.get(host) ?? [];
}

/** 由组合根在构造 Host 后安装；目录不进入领域宿主自身的状态模型。 */
export function installPluginCatalog(
  host: ToposHost,
  catalog: readonly PluginRuntimeCatalogEntry[],
  activationControl?: PluginActivationControl,
): void {
  catalogs.set(host, catalog);
  if (activationControl !== undefined) {
    activationControls.set(host, activationControl);
  }
}

export async function setCatalogPluginsEnabled(
  host: ToposHost,
  pluginIds: ReadonlySet<string>,
  request?: Parameters<PluginRuntimeHost['setEnabledPluginIds']>[1],
): Promise<void> {
  await activationControls.get(host)?.setEnabledPluginIds(pluginIds, request);
}

export type PluginCatalogSurfaceRow = Omit<PluginSurfaceDeclaration, 'entry'>;

export interface PluginCatalogRow {
  readonly connection?: import('@topos/plugin-contract').PluginConnectionDeclaration;
  readonly id: string;
  readonly version: string;
  readonly digest: string;
  readonly source: PluginRuntimeCatalogEntry['source'];
  readonly state: PluginRuntimeCatalogEntry['state'];
  /** 状态诊断（可选依赖缺席时 active 也带，说明哪部分能力暂不可用）；无诊断则缺席。 */
  readonly code?: string;
  readonly reason?: string;
  readonly capability: {
    /** 开关偏好落盘用的稳定键（清单 `capability.key`）。 */
    readonly key: string;
    readonly title: string;
    readonly description: string;
    readonly icon: Readonly<Record<string, unknown>> | null;
  };
  readonly controls: readonly string[];
  readonly topics: readonly string[];
  readonly surfaces: readonly PluginCatalogSurfaceRow[];
  /**
   * 声明依赖的插件 id（`capability.dependencies`，含可选依赖）。界面据它判「谁依赖谁」——
   * 活动面板的跨插件去重只在依赖图上有向可达时合并、留依赖方（design §23.9）。
   */
  readonly dependencies: readonly string[];
  /** 通用文件来源（U15）：标题与三个方法名，App 的命令面板 / `@` / 会话检视只读这一份。 */
  readonly fileSources: readonly PluginFileSourceDeclaration[];
  /** 通用 `@` 候选来源（design §23.22）：节标题、占位提示与列举方法名。 */
  readonly mentionSources: readonly PluginMentionSourceDeclaration[];
  /** 品牌图标（协议 1.9）：插件发出的不透明产品种子对应的内嵌图像，App 通用渲染。 */
  readonly brandIcons: readonly PluginBrandIconDeclaration[];
}

/** 只投影跨进程所需的静态元数据；包路径与可执行入口永不发给 App。 */
export function listPluginCatalog(host: ToposHost): readonly PluginCatalogRow[] {
  return Object.freeze(
    pluginCatalogOf(host).map((entry) =>
      Object.freeze({
        connection: entry.manifest.connection ?? { kind: 'none' as const },
        id: entry.manifest.id,
        version: entry.manifest.version,
        digest: entry.digest,
        source: entry.source,
        state: entry.state,
        ...(entry.code === undefined ? {} : { code: entry.code }),
        ...(entry.reason === undefined ? {} : { reason: entry.reason }),
        capability: Object.freeze({
          key: entry.manifest.capability.key,
          title: entry.manifest.capability.title,
          description: entry.manifest.capability.description,
          icon: entry.manifest.capability.icon ?? null,
        }),
        controls: Object.freeze([...entry.manifest.declares.controls]),
        dependencies: Object.freeze(
          entry.manifest.capability.dependencies.map((dependency) => dependency.id),
        ),
        topics: Object.freeze([...(entry.manifest.declares.topics ?? [])]),
        fileSources: Object.freeze([...(entry.manifest.declares.fileSources ?? [])]),
        mentionSources: Object.freeze([...(entry.manifest.declares.mentionSources ?? [])]),
        brandIcons: Object.freeze([...(entry.manifest.declares.brandIcons ?? [])]),
        surfaces: Object.freeze(
          entry.manifest.declares.surfaces.map(({ entry: _entry, ...surface }) =>
            Object.freeze(surface),
          ),
        ),
      }),
    ),
  );
}
