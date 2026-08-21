import { readAsset, writeAsset, type AssetKind } from './asset-commands.js';
import type { HostBridge } from './host-bridge.js';
import {
  archiveSession,
  installSkillArchive,
  installSkillFromFolder,
  loadAllArtifacts,
  loadWorkspaceAssets,
  readTeamCharter,
  revealArtifact,
  uploadFile,
} from './host-commands.js';
import type { InstallSkill, SkillInstallRequest } from './skill-install.js';
import { explainArtifact, type ArtifactExplanation } from './library-explain.js';
import {
  pickImageGenModel,
  pickVisionModel,
  readImageGenModel,
  readVisionModel,
} from './vision-commands.js';
import { loadCapabilities, setCapabilityEnabled } from './capability-commands.js';
import { approveKernelPlugin, loadKernelPlugins } from './kernel-plugin-commands.js';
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
  /** 指定（或取消指定）生图用的那个模型档案。**与看图那格并列，不是同一个。** */
  pickImageGenModel(profileId: string | null): Promise<void>;
  searchArtifacts(kind: string): Promise<void>;
  archiveSession(sessionId: string): Promise<readonly UiSession[] | undefined>;
  /**
   * 批准并加载一个**内核级插件**。`digest` 是用户在卡片上看过的那一份，原样送回去
   * 由宿主与磁盘上重算的对一遍——批准的是那一份内容，不是那个名字。
   */
  approveKernelPlugin(id: string, digest: string): Promise<void>;
  /** 拨一个能力块。**下次运行生效**，本轮的装配不会中途变。 */
  setCapabilityEnabled(id: string, enabled: boolean): Promise<void>;
  readAsset(kind: AssetKind, name: string): Promise<string | undefined>;
  /**
   * 取一份团章。**与 `readAsset` 分开**：团队不是可编辑资产（宿主没有 `team.write`），
   * 混进 `AssetKind` 就得给它配一个必然失败的保存按钮。
   */
  readTeam(name: string): Promise<string | undefined>;
  writeAsset(kind: AssetKind, name: string, body: string): Promise<boolean>;
  /**
   * 装一份技能：上传压缩包，或指定本机一个已有目录。回装上了哪几个。
   *
   * **失败一律抛**，且不在这里翻译——宿主那句话是专门写给用户看的，面板原样摆出来。
   */
  installSkill: InstallSkill;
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
    pickImageGenModel: async (profileId) => {
      await pickImageGenModel(bridge, profileId);
      // 同上。**只拉自己那一格**：顺手把另一格也拉回来会让一次点击变成两次读，
      // 而两格的失败形态不一样（其中一格读不到时，另一格不该跟着被清空）。
      dispatch({ type: 'hydrate', imageGenId: await readImageGenModel(bridge) });
    },
    searchArtifacts: (kind) => refreshLibrary(bridge, kind, dispatch),
    archiveSession: (sessionId) => archiveSession(bridge, sessionId, workspaceId, dispatch),
    approveKernelPlugin: (id, digest) => trustKernelPlugin(bridge, id, digest, dispatch),
    setCapabilityEnabled: (id, enabled) => toggleCapability(bridge, id, enabled, dispatch),
    readAsset: (kind, name) => readAsset(bridge, kind, name, workspaceId),
    readTeam: (name) => readTeamCharter(bridge, name, workspaceId),
    writeAsset: (kind, name, body) => saveAsset(bridge, kind, name, body, workspaceId, dispatch),
    installSkill: (request) => runInstall(bridge, request, workspaceId, dispatch),
  };
}

/**
 * 装完之后**重新拉一次资产清单**，与保存资产那条同一个理由：不拉的话新装的技能要等
 * 下一次整表灌回才出现在界面上，而用户刚看到"装上了 charts"却在清单里找不到它。
 *
 * **失败时不刷新、也不吞异常**：面板要拿到宿主那句原话才说得出下一步。
 */
async function runInstall(
  bridge: HostBridge,
  request: SkillInstallRequest,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<readonly string[]> {
  const installed =
    request.kind === 'archive'
      ? await installSkillArchive(bridge, request)
      : await installSkillFromFolder(bridge, request);
  dispatch({ type: 'hydrate', ...(await loadWorkspaceAssets(bridge, workspaceId)) });
  return installed;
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

/**
 * 拨一个能力块。
 *
 * **回执就是整张表**（拨一块会带着依赖它的那几块一起变），因此不必再拉一次；
 * 而**拨不动时不刷新**——那只会用一份没变的清单盖掉现状，看上去像"改了又弹回去"。
 * 宿主拒绝的理由（钉死的、被环境变量锁住的）要说出来，否则用户只会以为界面坏了。
 */
async function toggleCapability(
  bridge: HostBridge,
  id: string,
  enabled: boolean,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  const rows = await setCapabilityEnabled(bridge, id, enabled);
  if (rows === undefined) {
    dispatch({
      type: 'error',
      message: `能力块 ${id} 无法切换：该项已固定，或由环境变量决定。`,
    });
    // 拉一次真实状态回来：用户点过的那个开关得弹回它本来的样子。
    dispatch({ type: 'hydrate', capabilities: await loadCapabilities(bridge) });
    return;
  }
  dispatch({ type: 'hydrate', capabilities: rows });
}

/**
 * 批准一个内核级插件之后**重新拉一次那张表**。
 *
 * 不重拉的话卡片停在"待批"，用户以为没生效于是再批一次——而这一次批的是一份
 * 与 core 同权限的代码，重复的点头正是这道闸最不该培养的习惯。
 *
 * **宿主拒了就把它那句原话说出来，并且不刷新**：那句话是专门写给用户看的
 * （「内容已经不是你看到的那一份了」），换成一句通用的失败提示等于把它唯一有用
 * 的部分丢掉；而用一份没变的表盖上去，看起来像是"批了又弹回去"。
 */
async function trustKernelPlugin(
  bridge: HostBridge,
  id: string,
  digest: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  try {
    await approveKernelPlugin(bridge, id, digest);
  } catch (error) {
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return;
  }
  dispatch({ type: 'hydrate', kernelPlugins: await loadKernelPlugins(bridge) });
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
    dispatch({ type: 'error', message: `${name} 保存失败。` });
    return false;
  }
  const assets = await loadWorkspaceAssets(bridge, workspaceId);
  dispatch({ type: 'hydrate', ...assets });
  return true;
}
