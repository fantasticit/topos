import { readAsset, writeAsset, type AssetKind } from './asset-commands.js';
import type { HostBridge } from './host-bridge.js';
import {
  archiveSession,
  loadAllArtifacts,
  loadWorkspaceAssets,
  revealArtifact,
  uploadFile,
} from './host-commands.js';
import { explainArtifact, type ArtifactExplanation } from './library-explain.js';
import { pickVisionModel, readVisionModel } from './vision-commands.js';
import {
  auditPlugin,
  loadPlugins,
  setPluginEnabled,
  type PluginAuditView,
} from './plugin-commands.js';
import type { LiveAction } from './live-state.js';
import type { UiSession } from './app-state.js';

/**
 * 界面能对宿主做的那些事，**都已经绑好当前工作区**。
 *
 * 为什么要有这一层：不然每个组件都得知道 bridge 与当前工作区标识，一个纯展示件
 * 就此绑死在传输上（`LibraryPane` 那条注释说的正是这件事）。组件收到的仍是普通
 * 回调，测试里换成 `vi.fn()` 即可。
 *
 * 为什么每一问都带工作区：宿主那边确实记着一个"当前工作区"，但靠它推断等于把
 * 顺序当成状态——用户快速切两下，第二次的 `select` 可能排在第一次的 `skill.read`
 * 之前，于是界面上出现 A 的正文配 B 的名字。
 */
export interface HostActions {
  explainArtifact(id: string): Promise<ArtifactExplanation | undefined>;
  /** 在系统文件管理器里打开这件产物所在的位置。 */
  revealArtifact(id: string): Promise<void>;
  /** 把用户挑的文件落进工作区的 `uploads/`，回它的相对路径。 */
  uploadFile(name: string, base64Bytes: string): Promise<{ path: string } | undefined>;
  /** 指定（或取消指定）看图用的那个模型档案。 */
  pickVisionModel(profileId: string | null): Promise<void>;
  searchArtifacts(kind: string): Promise<void>;
  archiveSession(sessionId: string): Promise<readonly UiSession[] | undefined>;
  auditPlugin(id: string): Promise<PluginAuditView | undefined>;
  setPluginEnabled(id: string, enabled: boolean): Promise<void>;
  readAsset(kind: AssetKind, name: string): Promise<string | undefined>;
  writeAsset(kind: AssetKind, name: string, body: string): Promise<boolean>;
}

export function createHostActions(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): HostActions {
  return {
    explainArtifact: (id) => explainArtifact(bridge, id, workspaceId),
    revealArtifact: (id) => revealArtifact(bridge, id, workspaceId),
    uploadFile: (name, bytes) => uploadFile(bridge, name, bytes, workspaceId),
    pickVisionModel: async (profileId) => {
      await pickVisionModel(bridge, profileId);
      // 指定完要把状态拉回来：不拉的话界面得等下一次整表灌回才变，
      // 用户看到的是"点了没反应"，于是再点一次——那一下正好取消掉。
      dispatch({ type: 'hydrate', visionId: await readVisionModel(bridge) });
    },
    searchArtifacts: (kind) => refreshLibrary(bridge, kind, dispatch),
    archiveSession: (sessionId) => archiveSession(bridge, sessionId, workspaceId, dispatch),
    auditPlugin: (id) => auditPlugin(bridge, id),
    setPluginEnabled: (id, enabled) => togglePlugin(bridge, id, enabled, dispatch),
    readAsset: (kind, name) => readAsset(bridge, kind, name, workspaceId),
    writeAsset: (kind, name, body) => saveAsset(bridge, kind, name, body, workspaceId, dispatch),
  };
}

/**
 * 开关一个插件之后**重新拉一次插件表**。
 *
 * 不重拉的话界面上仍是改之前那份：用户以为没生效，于是再点一次。
 * 而**开关没成功时不刷新**——那只会用一份没变的清单盖掉现状，看上去像是"改了又弹回去"。
 */
/**
 * 资料库切类型时**再问一次宿主**。本地滤一份进页时的快照，装进去之后新产出的
 * 图/报告都看不见；而「全部类型」的那份快照也覆盖不了「只要 image」——得把 kind
 * 带进 `library.search-all`，让这一档仍然跨空间。
 */
async function refreshLibrary(
  bridge: HostBridge,
  kind: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  const library = await loadAllArtifacts(bridge, kind === '' ? undefined : { kind });
  dispatch({ type: 'hydrate', library });
}

async function togglePlugin(
  bridge: HostBridge,
  id: string,
  enabled: boolean,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  const row = await setPluginEnabled(bridge, id, enabled);
  if (row === undefined) {
    dispatch({ type: 'error', message: `插件 ${id} 的开关没有生效。` });
    return;
  }
  dispatch({ type: 'hydrate', plugins: await loadPlugins(bridge) });
}

/**
 * 保存一份资产之后**重新拉一次资产清单**：新建的那一份得出现在界面上，
 * 改过描述的那一条也得跟着变。写失败时不刷新，且把话说出来。
 */
async function saveAsset(
  bridge: HostBridge,
  kind: AssetKind,
  name: string,
  body: string,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<boolean> {
  const ok = await writeAsset(bridge, kind, name, body, workspaceId);
  if (!ok) {
    dispatch({ type: 'error', message: `${name} 没有保存成功。` });
    return false;
  }
  const assets = await loadWorkspaceAssets(bridge, workspaceId);
  dispatch({ type: 'hydrate', ...assets });
  return true;
}
