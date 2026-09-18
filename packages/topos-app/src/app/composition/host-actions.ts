import type { SummonRef } from '@topos/core/protocol';

import { archiveSession, unarchiveSession } from '@/app/composition/host-commands.js';
import {
  approveKernelPlugin,
  removeKernelPlugin as deleteKernelPluginPackage,
  loadCapabilities,
  loadKernelPlugins,
  loadPluginCommands,
  revokeKernelPlugin,
  setCapabilityEnabled,
  setCapabilityModel,
} from '@/features/capabilities/data/index.js';
import {
  capabilityBlockLabelOf,
  type KernelPluginRemoval,
  type KernelPluginRevocation,
} from '@/features/capabilities/model/index.js';
import { uploadFile, uploadFilePath } from '@/features/conversation/data/index.js';
import { type UiSession } from '@/features/conversation/model/index.js';
import {
  explainArtifact,
  LIBRARY_PAGE_LIMIT,
  loadAllArtifacts,
  revealArtifact,
  deleteArtifactFile,
} from '@/features/library/data/index.js';
import { type ArtifactExplanation } from '@/features/library/model/index.js';
import {
  removeSummon as deleteSummon,
  installSkillArchive,
  installSkillFromFolder,
  loadWorkspaceAssets,
  readAsset,
  readTeamCharter,
  removeAsset,
  writeAsset,
} from '@/features/skill-catalog/data/index.js';
import type { InstallSkill, SkillInstallRequest } from '@/features/skill-catalog/model/index.js';
import { type AssetKind } from '@/features/skill-catalog/model/index.js';
import { revealWorkspace } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '../../platform/host/host-bridge.js';
import type { LiveAction } from './live-state.js';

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
  /**
   * 问一句"这份产物怎么了"。
   *
   * **出处这一格必填**（可以是 `undefined`，但必须显式交出来）：与 `revealArtifact`
   * 同一条理由——它同样按 `workspaceId` 取工作区。做成可选参数的那一版，调用方漏传时
   * 编译器一声不吭，而屏幕上是"点了没反应"。
   */
  explainArtifact(
    id: string,
    workspaceId: string | undefined,
  ): Promise<ArtifactExplanation | undefined>;
  /** 在系统文件管理器里打开这件产物所在的位置。 */
  deleteArtifactFile(id: string, workspaceId: string): Promise<void>;
  /**
   * 在系统文件管理器里打开这件产物所在的位置。
   *
   * **出处这一格必填**，哪怕值是 `undefined`。宿主按它取工作区，不传就落到当前选中的
   * 那一个（`topos-host/src/library-control.ts`），而「我的文件」是跨工作区的一页——
   * 拿当前工作区去查别处的 id 只会答"查不到"，界面上则是"点了没反应"。
   *
   * 这里原本写的是 `workspaceId?: string`。**那个问号正是这个缺陷能存在的原因**：
   * 表格那一路只传了 id，编译器一个字都没说。必填之后，每一个调用点都被逼着交代
   * 它知不知道出处；确实不知道的（单工作区那一档的行不带这个字段）显式交 `undefined`，
   * 由下面的实现落回当前工作区——那是一次有据可查的降级，不是一次遗漏。
   */
  revealArtifact(id: string, workspaceId: string | undefined): Promise<void>;
  /**
   * 在系统文件管理器里打开一个工作区的文件夹。
   *
   * **点名是哪一个**，不是「当前那个」：侧栏与工作区菜单上每一行都摆得出这个入口，
   * 而用户多半正是想去看**另一个**工作区里放着什么——按当前那个打开会开错文件夹，
   * 且没有任何一处会报错。
   */
  revealWorkspace(workspaceId: string): Promise<void>;
  /** 把用户挑的文件落进工作区的 `uploads/`，回它的相对路径。 */
  uploadFile(name: string, base64Bytes: string): Promise<{ path: string } | undefined>;
  /**
   * 同上，但交的是一条**本机路径**，内容由宿主自己去读。
   *
   * 桌面端有原生文件对话框时走这一条：一份 200 MB 的附件读成 base64 塞进单帧
   * JSON-RPC 会把 webview 主线程同步卡住、内存撑到被系统杀掉，而这条与文件多大无关。
   */
  uploadFilePath(source: string): Promise<{ path: string } | undefined>;
  searchArtifacts(kind: string): Promise<void>;
  archiveSession(sessionId: string): Promise<readonly UiSession[] | undefined>;
  /** 把一条归档掉的任务放回任务列表。归档提示里的撤销用它。 */
  unarchiveSession(sessionId: string): Promise<readonly UiSession[] | undefined>;
  /**
   * 批准并加载一个**内核级插件**。`digest` 是用户在卡片上看过的那一份，原样送回去
   * 由宿主与磁盘上重算的对一遍——批准的是那一份内容，不是那个名字。
   */
  approveKernelPlugin(id: string, digest: string): Promise<void>;
  /**
   * 停用一个内核插件：撤销授权，并把它从本进程的能力面上摘掉。
   *
   * **只交标识，不交摘要**——撤的是这个包，不是某一份内容（宿主同一条裁决：
   * 要求摘要一致的话，刚被改过内容的包反而撤不掉，而那正是最该撤的情形）。
   */
  revokeKernelPlugin(id: string): Promise<KernelPluginRevocation | undefined>;
  /** 删除插件包本身，并刷新所有由插件贡献的目录。 */
  removeKernelPlugin(id: string): Promise<KernelPluginRemoval | undefined>;
  /** 拨一个能力块。连接器即时启停，其余能力在下一次运行装配时生效。 */
  setCapabilityEnabled(id: string, enabled: boolean): Promise<void>;
  /**
   * 给一块能力指派（或取消指派）它要用的那个模型档案。
   *
   * **这条取代了从前的 `pickVisionModel` / `pickImageGenModel` 两条。** 那两条各自
   * 只认识一块能力，于是每多一块要模型的能力就得多一条动作、多一格状态、多一处接线；
   * 这一条不认识任何一块——它只认识「哪一块、哪一格槽、指到哪个档案」。
   */
  setCapabilityModel(id: string, key: string, profileId: string | null): Promise<boolean>;
  readAsset(kind: AssetKind, name: string): Promise<string | undefined>;
  removeAsset(kind: AssetKind, name: string): Promise<boolean>;
  removeSummon(ref: SummonRef): Promise<boolean>;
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
    explainArtifact: (id, from) => explainArtifact(bridge, id, from ?? workspaceId),
    deleteArtifactFile: (id, targetWorkspaceId) =>
      deleteArtifactFile(bridge, id, targetWorkspaceId),
    revealArtifact: (id, from) => revealArtifact(bridge, id, from ?? workspaceId),
    revealWorkspace: (id) => openWorkspaceFolder(bridge, id, dispatch),
    uploadFile: (name, bytes) => uploadFile(bridge, name, bytes, workspaceId),
    uploadFilePath: (source) => uploadFilePath(bridge, source, workspaceId),
    searchArtifacts: (kind) => refreshLibrary(bridge, kind, dispatch),
    archiveSession: (sessionId) => archiveSession(bridge, sessionId, workspaceId, dispatch),
    unarchiveSession: (sessionId) => unarchiveSession(bridge, sessionId, workspaceId, dispatch),
    approveKernelPlugin: (id, digest) => trustKernelPlugin(bridge, id, digest, dispatch),
    revokeKernelPlugin: (id) => untrustKernelPlugin(bridge, id, dispatch),
    removeKernelPlugin: (id) => removeKernelPackage(bridge, id, workspaceId, dispatch),
    setCapabilityEnabled: (id, enabled) => toggleCapability(bridge, id, enabled, dispatch),
    setCapabilityModel: (id, key, profileId) =>
      assignCapabilityModel(bridge, id, key, profileId, dispatch),
    readAsset: (kind, name) => readAsset(bridge, kind, name, workspaceId),
    removeAsset: (kind, name) => deleteAsset(bridge, kind, name, workspaceId, dispatch),
    removeSummon: (ref) => deleteSummonEntry(bridge, ref, workspaceId, dispatch),
    readTeam: (name) => readTeamCharter(bridge, name, workspaceId),
    writeAsset: (kind, name, body) => saveAsset(bridge, kind, name, body, workspaceId, dispatch),
    installSkill: (request) => runInstall(bridge, request, workspaceId, dispatch),
  };
}

/**
 * 打开一个工作区的文件夹，**失败要说出口**。
 *
 * 这是用户按下去的一次动作，什么都不发生比报错更难查——而后台那句话正是他能据以
 * 行动的信息（目录被挪走了、所在磁盘没连上、这个平台没有可用的文件管理器）。
 * **原样摆出来，不在这里翻译**：那几句都是照 `rules/user-facing-copy.md` 的三段式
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
 *
 * **每次都带上限**（`LIBRARY_PAGE_LIMIT`）：实测有工作区的资料库索引是 61,162 条 /
 * 40 MB，不设上限时这一页拉一次就是几十兆过线。没回的件数经 `libraryOmitted` 进状态，
 * 页顶那句交代靠它——少显示必须说出来，不能悄悄少。
 */
async function refreshLibrary(
  bridge: HostBridge,
  kind: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  const page = await loadAllArtifacts(bridge, {
    limit: LIBRARY_PAGE_LIMIT,
    ...(kind === '' ? {} : { kind }),
  });
  dispatch({ type: 'hydrate', library: page.rows, libraryOmitted: page.omitted });
}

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
  id: string,
  key: string,
  profileId: string | null,
  dispatch: (action: LiveAction) => void,
): Promise<boolean> {
  const rows = await setCapabilityModel(bridge, id, key, profileId);
  if (rows === undefined) {
    dispatch({
      type: 'error',
      message:
        `「${capabilityBlockLabelOf(id)}」的模型未能保存：所选的模型档案可能已被删除。` +
        '请在「设置 → 模型」中确认该档案后重试。',
    });
    // 拉一次真实状态回来：用户改过的那个下拉得弹回它本来的样子。
    dispatch({ type: 'hydrate', capabilities: await loadCapabilities(bridge) });
    return false;
  }
  dispatch({ type: 'hydrate', capabilities: rows });
  return true;
}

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
      message:
        `「${capabilityBlockLabelOf(id)}」无法切换：该项为必备能力，或由环境变量控制。` +
        '请在「插件」页查看该项卡片上的说明，其中写明了当前由哪一项决定。',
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
  /*
   * **两张表一起重拉。** 刚批准的那个包可能带着斜杠命令，而命令表是拉取式的
   * （不推送，理由在 `plugin-slash-commands.ts` 的文件头）——不在这里重问一次，
   * 用户就得重启客户端才用得上他刚批准的那几条命令，而界面上说它"已批准"。
   *
   * 也正是这一次重拉让**被拒的理由**跟着更新：新装的包可能与已有的命令撞名，
   * 那两条的处置是双双不装，而用户必须在插件页上看得到这件事。
   */
  dispatch({
    type: 'hydrate',
    kernelPlugins: await loadKernelPlugins(bridge),
    pluginCommands: await loadPluginCommands(bridge),
  });
}

/**
 * 把一次点头收回去，然后**把两张表一起重拉**。
 *
 * 与 `trustKernelPlugin` 对称，两处都必须重拉的理由一字不差：命令表是拉取式的
 * （不推送），刚被停用的那个包带来的斜杠命令还留在输入框里；而它一让开，
 * 此前与它撞名、双双没装成的那两条可能有一条能上了——那件事同样只有重拉才看得见。
 *
 * **失败不刷新，且把宿主那句原话说出来。** 停用是一次安全动作，一个"点了没反应"
 * 的按钮会让用户以为一个与运行时同权限的包已经停用了。
 */
async function untrustKernelPlugin(
  bridge: HostBridge,
  id: string,
  dispatch: (action: LiveAction) => void,
): Promise<KernelPluginRevocation | undefined> {
  let outcome: KernelPluginRevocation;
  try {
    outcome = await revokeKernelPlugin(bridge, id);
  } catch (error) {
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    // **失败就没有结局可报**：插件页据此不摆那条结果，屏幕上只留宿主那句原话。
    return undefined;
  }
  dispatch({
    type: 'hydrate',
    kernelPlugins: await loadKernelPlugins(bridge),
    pluginCommands: await loadPluginCommands(bridge),
  });
  return outcome;
}

async function removeKernelPackage(
  bridge: HostBridge,
  id: string,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<KernelPluginRemoval | undefined> {
  let outcome: KernelPluginRemoval;
  try {
    outcome = await deleteKernelPluginPackage(bridge, id);
  } catch (error) {
    // 删除失败仍可能已经撤销授权、摘掉运行时贡献；重新取事实，不能把旧状态留在卡片上。
    await refreshAfterRemoval(bridge, workspaceId, dispatch).catch(() => undefined);
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
  await refreshAfterRemoval(bridge, workspaceId, dispatch);
  return outcome;
}

async function deleteAsset(
  bridge: HostBridge,
  kind: AssetKind,
  name: string,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<boolean> {
  try {
    await removeAsset(bridge, kind, name, workspaceId);
    /*
     * 删除的结果是确定的，先只从当前目录移除这一项。文件监听器刷新期间，紧接着重读
     * 三类目录可能短暂失败；`loadWorkspaceAssets` 会把失败降级成空表，若在这里整表
     * hydrate，就会把毫不相关的技能一起清掉。后续正常的宿主刷新仍会带回完整目录。
     */
    dispatch({ type: 'asset-removed', kind, name });
    return true;
  } catch (error) {
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return false;
  }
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
    // 专家包删除与插件删除共用一条链，失败时同样可能已完成安全侧的撤销。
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
  const [kernelPlugins, pluginCommands, assets] = await Promise.all([
    loadKernelPlugins(bridge),
    loadPluginCommands(bridge),
    loadWorkspaceAssets(bridge, workspaceId),
  ]);
  dispatch({ type: 'hydrate', kernelPlugins, pluginCommands, ...assets });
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
