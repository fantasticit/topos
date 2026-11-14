import type { UploadFeedback } from '@/features/conversation/model/composer/attachments.js';
import type { SummonRef } from '@topos/core/protocol';

import {
  archiveSession,
  refreshPluginCatalog,
  refreshPluginCommands,
  unarchiveSession,
} from '@/app/composition/host-commands.js';
import {
  loadCapabilities,
  setCapabilityEnabled,
  setCapabilityModel,
} from '@/features/capabilities/data/index.js';
import { uploadFile, uploadFilePath } from '@/features/conversation/data/index.js';
import { type UiSession } from '@/features/conversation/model/index.js';
import {
  removeSummon as deleteSummon,
  loadWorkspaceAssets,
  readAsset,
  writeAsset,
} from '@/features/launchpad/data/index.js';
import { revealWorkspace } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '../../platform/host/host-bridge.js';
import type { LiveAction } from './live-state.js';
import { codeOf, messageOf } from '@/shared/lib/report-error.js';

/**
 * 界面能对宿主做的那些事，**都已经绑好当前工作区**。
 *
 * 为什么要有这一层：不然每个组件都得知道 bridge 与当前工作区标识，一个纯展示件
 * 就此绑死在传输上。组件收到的仍是普通
 * 回调，测试里换成 `vi.fn()` 即可。
 *
 * 为什么每一问都带工作区：宿主那边确实记着一个"当前工作区"，但靠它推断等于把
 * 顺序当成状态——用户快速切两下，第二次的 `select` 可能排在第一次的资产读取
 * 之前，于是界面上出现 A 的正文配 B 的名字。
 */
export interface HostActions {
  /**
   * 在系统文件管理器里打开一个工作区的文件夹。
   *
   * **点名是哪一个**，不是「当前那个」：侧栏与工作区菜单上每一行都摆得出这个入口，
   * 而用户多半正是想去看**另一个**工作区里放着什么——按当前那个打开会开错文件夹，
   * 且没有任何一处会报错。
   */
  revealWorkspace(workspaceId: string): Promise<void>;
  /** 把用户挑的文件落进工作区的 `uploads/`，回它的相对路径。 */
  uploadFile(file: File, feedback?: UploadFeedback): Promise<{ path: string } | undefined>;
  /**
   * 同上，但交的是一条**本机路径**，内容由宿主自己去读。
   *
   * 桌面端有原生文件对话框时走这一条：一份 200 MB 的附件读成 base64 塞进单帧
   * JSON-RPC 会把 webview 主线程同步卡住、内存撑到被系统杀掉，而这条与文件多大无关。
   */
  uploadFilePath(source: string): Promise<{ path: string } | undefined>;
  archiveSession(sessionId: string): Promise<readonly UiSession[] | undefined>;
  /** 把一条归档掉的任务放回任务列表。归档提示里的撤销用它。 */
  unarchiveSession(sessionId: string): Promise<readonly UiSession[] | undefined>;
  /** 拨一个能力块。部分能力即时启停，其余能力在下一次运行装配时生效。 */
  setCapabilityEnabled(pluginId: string, enabled: boolean): Promise<void>;
  /**
   * 给一块能力指派（或取消指派）它要用的那个模型档案。
   *
   * 这条动作不认识任何具体能力，只认识「哪一块、哪一格槽、指到哪个档案」；
   * 因此新增模型消费者不需要扩展平台动作面。
   */
  setCapabilityModel(pluginId: string, key: string, profileId: string | null): Promise<boolean>;
  readAsset(kind: PlatformAssetKind, name: string): Promise<string | undefined>;
  removeSummon(ref: SummonRef): Promise<boolean>;
  writeAsset(kind: PlatformAssetKind, name: string, body: string): Promise<boolean>;
}

type PlatformAssetKind = 'expert';

export function createHostActions(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): HostActions {
  return {
    revealWorkspace: (id) => openWorkspaceFolder(bridge, id, dispatch),
    uploadFile: (file, feedback) => uploadFile(bridge, file, workspaceId, feedback),
    uploadFilePath: (source) => uploadFilePath(bridge, source, workspaceId),
    archiveSession: (sessionId) => archiveSession(bridge, sessionId, workspaceId, dispatch),
    unarchiveSession: (sessionId) => unarchiveSession(bridge, sessionId, workspaceId, dispatch),
    setCapabilityEnabled: (id, enabled) => toggleCapability(bridge, id, enabled, dispatch),
    setCapabilityModel: (id, key, profileId) =>
      assignCapabilityModel(bridge, id, key, profileId, dispatch),
    readAsset: (kind, name) => readAsset(bridge, kind, name, workspaceId),
    removeSummon: (ref) => deleteSummonEntry(bridge, ref, workspaceId, dispatch),
    writeAsset: (kind, name, body) => saveAsset(bridge, kind, name, body, workspaceId, dispatch),
  };
}

/**
 * 打开一个工作区的文件夹，**失败要说出口**。
 *
 * 这是用户按下去的一次动作，什么都不发生比报错更难查——而后台那句话正是他能据以
 * 行动的信息（目录被挪走了、所在磁盘没连上、这个平台没有可用的文件管理器）。
 * **原样摆出来，不在这里翻译**：那几句都是照 `control/rules/user-facing-copy.md` 的三段式
 * 写好的，换成一句通用的失败提示等于把唯一有用的部分丢掉。
 */
async function openWorkspaceFolder(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  try {
    await revealWorkspace(bridge, workspaceId);
  } catch (error) {
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * 开关一个插件之后**重新拉一次插件表**。
 *
 * 不重拉的话界面上仍是改之前那份：用户以为没生效，于是再点一次。
 * 而**开关没成功时不刷新**——那只会用一份没变的清单盖掉现状，看上去像是"改了又弹回去"。
 */

/**
 * 拨一个能力块。
 *
 * **回执就是整张表**（拨一块会带着依赖它的那几块一起变），因此不必再拉一次；
 * 而**拨不动时不刷新**——那只会用一份没变的清单盖掉现状，看上去像"改了又弹回去"。
 * 宿主拒绝的理由（钉死的、被环境变量锁住的）要说出来，否则用户只会以为界面坏了。
 */
/**
 * 指派一块能力要用的模型。
 *
 * **回执就是整张表**（那一行的「还差一件配置」会跟着变），因此不必再拉一次；
 * 而**失败时不刷新**——那只会用一份没变的清单盖掉现状，看上去像"改了又弹回去"。
 * 宿主拒绝的理由（档案已被删掉、这一块没有这一格）要说出来，否则用户只会以为界面坏了。
 */
async function assignCapabilityModel(
  bridge: HostBridge,
  pluginId: string,
  key: string,
  profileId: string | null,
  dispatch: (action: LiveAction) => void,
): Promise<boolean> {
  const rows = await setCapabilityModel(bridge, pluginId, key, profileId);
  if (rows === undefined) {
    const capabilities = await loadCapabilities(bridge);
    const title = capabilities.find((row) => row.packageName === pluginId)?.title ?? '该插件';
    dispatch({
      type: 'error',
      message:
        `「${title}」的模型未能保存：所选的模型档案可能已被删除。` +
        '请在「设置 → 模型」中确认该档案后重试。',
    });
    // 拉一次真实状态回来：用户改过的那个下拉得弹回它本来的样子。
    dispatch({ type: 'hydrate', capabilities });
    return false;
  }
  dispatch({ type: 'hydrate', capabilities: rows });
  return true;
}

async function toggleCapability(
  bridge: HostBridge,
  pluginId: string,
  enabled: boolean,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  let rows: Awaited<ReturnType<typeof setCapabilityEnabled>>;
  try {
    rows = await setCapabilityEnabled(bridge, pluginId, enabled);
  } catch (error) {
    const capabilities = await loadCapabilities(bridge);
    const title = capabilities.find((row) => row.packageName === pluginId)?.title ?? '该插件';
    /*
     * 只有宿主的业务拒绝（带宿主错误码：钉死、被必备插件依赖、环境变量锁定）才原样说出宿主的理由；
     * 连接断开等非宿主错误的文本是技术细节，不给用户，走通用句（control/rules/user-facing-copy.md）。
     */
    const code = codeOf(error);
    const message = code === undefined ? '' : messageOf(error);
    dispatch({
      type: 'error',
      message:
        message ||
        `「${title}」无法切换。请在「插件」页查看该项卡片上的说明，其中写明了当前由哪一项决定。`,
      ...(code === 'PLUGIN_CLEANUP_PENDING' ? { code, pluginIds: cleanupPluginIdsOf(error) } : {}),
    });
    // 拉一次真实状态回来：用户点过的那个开关得弹回它本来的样子。
    dispatch({ type: 'hydrate', capabilities });
    return;
  }
  dispatch({ type: 'hydrate', capabilities: rows });
  /*
   * **启停成功后重读命令表**：宿主只为已启用的插件裁决命令，停用一块会让它的命令
   * 消失、也可能让此前与它撞名的另一条命令生效。
   */
  await refreshPluginCommands(bridge, dispatch);
  // 启停改变哪些插件界面可用：检视分区、路由与转录卡片都按新目录撤下或出现。
  await refreshPluginCatalog(bridge, dispatch);
}

function cleanupPluginIdsOf(error: unknown): readonly string[] {
  const ids = (error as { data?: { pluginIds?: unknown } } | undefined)?.data?.pluginIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

async function deleteSummonEntry(
  bridge: HostBridge,
  ref: SummonRef,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<boolean> {
  try {
    await deleteSummon(bridge, workspaceId, ref);
    await refreshAfterRemoval(bridge, workspaceId, dispatch);
    return true;
  } catch (error) {
    // 删除失败时也可能已经部分生效；重新取事实，不把旧状态留在卡片上。
    await refreshAfterRemoval(bridge, workspaceId, dispatch).catch(() => undefined);
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

async function refreshAfterRemoval(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  const assets = await loadWorkspaceAssets(bridge, workspaceId);
  dispatch({ type: 'hydrate', ...assets });
}

/**
 * 保存一份资产之后**重新拉一次资产清单**：新建的那一份得出现在界面上，
 * 改过描述的那一条也得跟着变。写失败时不刷新，且把话说出来。
 */
async function saveAsset(
  bridge: HostBridge,
  kind: PlatformAssetKind,
  name: string,
  body: string,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<boolean> {
  const ok = await writeAsset(bridge, kind, name, body, workspaceId);
  if (!ok) {
    dispatch({
      type: 'error',
      message:
        `「${name}」保存失败，内容未写入当前工作区。` +
        '请确认该工作区目录仍然存在且可写，然后重新保存。',
    });
    return false;
  }
  const assets = await loadWorkspaceAssets(bridge, workspaceId);
  dispatch({ type: 'hydrate', ...assets });
  return true;
}
