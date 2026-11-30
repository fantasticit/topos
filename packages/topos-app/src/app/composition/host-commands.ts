import { type UiSession } from '@/features/conversation/model/index.js';
import { loadWorkspaceAssets } from '@/features/launchpad/data/index.js';
import { type LiveAction } from '@/app/composition/live-state.js';
import {
  capabilityRowsOf,
  loadPluginCommands,
  pluginCatalogRowsOf,
} from '@/features/capabilities/data/index.js';
import { asSessions } from '@/features/conversation/data/index.js';
import { asModelDoc } from '@/features/models/data/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { asWorkspaces } from '@/features/workspaces/data/index.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '../../platform/host/host-bridge.js';
import { RpcError } from '../../platform/host/rpc-client.js';
import { BRAND_NAME } from '../../shared/lib/brand.js';

/**
 * 重读一次插件命令表，并把结果（或失败）灌回界面。
 *
 * **失败不抛、也不以空表覆盖**：命令表读不到不该让首轮拉取整个失败（那会让一台
 * 正常的机器弹出建工作区的引导），而空表的意思是「全部生效」——两者都是假话。
 * 失败记成 `pluginCommandsRead: 'failed'`，插件页据此画错误提示与「重试」。
 */
export async function refreshPluginCommands(
  bridge: HostBridge,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  try {
    const pluginCommands = await loadPluginCommands(bridge);
    dispatch({ type: 'hydrate', pluginCommands, pluginCommandsRead: 'ok' });
  } catch {
    dispatch({ type: 'hydrate', pluginCommandsRead: 'failed' });
  }
}

/** 一次目录应答同时形成目录与能力表，供首轮读取和失效重读共用。 */
function pluginListProjection(listed: unknown) {
  return {
    capabilities: capabilityRowsOf(listed),
    pluginCatalog: pluginCatalogRowsOf(listed),
  };
}

/**
 * 重读插件目录。启停与目录变更都会改变哪些插件界面可用（runtime 界面要求插件 active，
 * 停用即撤销）；只在首轮读一次的话，停用之后界面还挂着、启用之后界面不出现。
 *
 * **失败保留原表**：空表的意思是「一个插件都没有」，那是假话。
 */
export async function refreshPluginCatalog(
  bridge: HostBridge,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  try {
    const listed = await bridge.call('plugin.list');
    dispatch({ type: 'hydrate', ...pluginListProjection(listed) });
  } catch {
    // 下一次失效信封或启停会再读一次。
  }
}

/**
 * 首轮拉取。**走完之后才算"问过了"**——中途抛错不置位：拉取失败时把空当成事实，
 * 会让一台其实有工作区的机器弹出"建一个工作区"的引导。
 */
export async function bootstrapHost(
  bridge: HostBridge,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  await loadInitial(bridge, dispatch);
  // 通道接通不等于数据已就绪；只有首轮全部读完才清除上次断线提示。
  dispatch({ type: 'connected', connected: true });
  dispatch({ type: 'hydrate', bootstrapped: true });
}

/** `plugin.list` 被宿主明确拒绝时的提示。**放在其余首轮请求成功之后再派**，见 {@link loadInitial}。 */
const PLUGIN_LIST_REFUSED = `「插件」页信息暂时无法载入。后台服务拒绝了本次读取。您仍可完成首次设置或继续当前工作；若问题持续，请在系统托盘或菜单栏选择「退出${BRAND_NAME}」，再重新打开应用。`;

/**
 * 插件目录与开关是**进程级**的，不随工作区变，因此留在这一层拉一次：同一份 `plugin.list`
 * 投影成目录与开关两张表，不各问一次（两次之间插进一次启停，两张表就对不上）。
 *
 * **目录读取失败时保留旧表**，首轮拉取不该因为多问了一句而整个失败；宿主明确拒绝
 * 请求时还要显示错误，不能把读取失败当成目录确实为空。
 */
async function readPluginList(
  bridge: HostBridge,
): Promise<{ readonly listed: unknown; readonly refused: boolean }> {
  try {
    return { listed: await bridge.call('plugin.list'), refused: false };
  } catch (error: unknown) {
    return { listed: undefined, refused: error instanceof RpcError };
  }
}

/**
 * 首轮拉取。**互不依赖的四个请求同时发出**（启动阶段，`topos-desktop-quit-and-startup-latency`）：
 * 从前它们一个接一个，最慢的 `plugin.list`（要问每个插件的就绪状态）排在第三跳，后面全等它。
 *
 * 派发仍然**等四个全部到齐**、按从前的先后：任何一个失败都在派发任何东西之前整个抛出，
 * 于是「部分请求成功之后断线」时不会留下半份快照（`topos-desktop-startup-recovery`）。
 */
async function loadInitial(
  bridge: HostBridge,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  const [rawWorkspaces, rawModels, plugins, settings] = await Promise.all([
    bridge.call('workspace.list'),
    bridge.call('model.list'),
    readPluginList(bridge),
    bridge.call('desktop.settings'),
  ]);
  const workspaces = asWorkspaces(rawWorkspaces);
  const modelDoc = asModelDoc(rawModels);
  const { listed } = plugins;
  if (plugins.refused) {
    dispatch({ type: 'error', message: PLUGIN_LIST_REFUSED });
  }
  dispatch({
    type: 'hydrate',
    workspaces,
    models: modelDoc.profiles,
    modelChannels: modelDoc.channels,
    currentModelId: modelDoc.currentId,
    ...(listed === undefined ? {} : pluginListProjection(listed)),
  });
  /*
   * **开在上次那个工作区上**，而不是列表里的第一个。
   *
   * 硬取第一个的后果是：用户有三个空间，每次重开都被扔回同一个，而他上一次
   * 在哪儿这件事本可以记下来。记忆是桌面端自己的（`desktop/config.json`），
   * 不读命令行的 `cli/selection.json`——两个客户端各记各的。
   *
   * 记着的那个已经不存在时**退回第一个**：打开一个空壳会让用户以为数据没了。
   */
  /*
   * **一次调用取两样**：上次开的工作区，与用户希望被怎么称呼。后者是引导页的判据
   * （`onboarding.ts`），问两次等于让启动多等一个来回。
   */
  dispatch({
    type: 'hydrate',
    userName: displayNameOf(settings),
    nameSkipped: nameSkippedOf(settings),
    keepAwake: booleanSettingOf(settings, 'keepAwake', false),
    clientNotifications: booleanSettingOf(settings, 'clientNotifications', true),
  });
  const remembered = rememberedWorkspaceOf(settings);
  const opening = workspaces.find((workspace) => workspace.id === remembered) ?? workspaces[0];
  if (opening !== undefined) {
    await loadWorkspaceScope(bridge, opening.id, dispatch, true);
    return;
  }
  /*
   * 插件命令表：命令跟着插件走，但保留名有工作区级的一份，因此打开工作区时由
   * `loadWorkspaceScope` 在选中之后读；一个工作区都没有时在这里读进程级那一份。
   */
  await refreshPluginCommands(bridge, dispatch);
  /*
   * **一个工作区都没有时仍问一次会话。**
   *
   * 会话确实属于工作区，但 host 内存里可能正跑着 run（工作区列表读失败、
   * 或这台机器还没建过工作区却已经有会话在跑）。让它们因为一个空列表就从界面上
   * 消失，用户看到的是"任务不见了"，而它明明还在跑。
   */
  dispatch({ type: 'hydrate', sessions: asSessions(await bridge.call('session.list')) });
}

/**
 * 拉取**某一个工作区**的全部内容。
 *
 * ## 为什么必须是一个函数
 *
 * 此前这段逻辑只长在启动路径里，且硬取 `workspaces[0]`；而侧栏点击那一路
 * 压根没接线（`AppSidebar` 的 `onSelectWorkspace` 从没被传过）。结果是
 * **工作区在 app 里不是一个真实的维度**：换一个空间，会话列表、资产、资料库
 * 全都还是上一个的，界面上没有任何东西说得出这件事。
 *
 * 两条路（启动、切换）共用这一份，就不会再出现"启动时拉了五样、切换时拉了三样"。
 *
 * ## 为什么每一问都带 `workspaceId`
 *
 * host 那边确实记着一个"当前工作区"，但**靠它推断等于把顺序当成状态**：
 * 用户快速点两下，第二次的 `select` 可能排在第一次的资产查询之前，
 * 于是界面上出现 A 的资产配 B 的会话。带上标识，每一问自己说清问的是谁。
 *
 * 插件目录与能力块不在这里：它们是**进程级**的，不随工作区变。命令表例外（见下文）。
 */
export async function loadWorkspaceScope(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
  // 启动和重连读取全局清单；目录切换只刷新目标目录。
  initial = false,
): Promise<void> {
  /*
   * **选中与两份带工作区标识的读取同时发出**：会话与专家每一问都自己带着 `workspaceId`
   * （见上文），不依赖宿主那边「当前工作区」已经切过去。
   *
   * **命令表仍在选中之后读**：宿主按「当前工作区」合入工作区级保留名，选中之前读到的
   * 那一份可能把此刻该拒的命令放进了输入框。
   */
  const [, { experts }] = await Promise.all([
    (initial
      ? listAllSessions(bridge, workspaceId)
      : bridge.call('session.list', { workspaceId }).then(asSessions)
    ).then((sessions) =>
      dispatch({
        type: 'hydrate',
        sessions,
        sessionsWorkspaceId: initial ? undefined : workspaceId,
      }),
    ),
    loadWorkspaceAssets(bridge, workspaceId),
    bridge
      .call('workspace.select', { workspaceId })
      .then(() => refreshPluginCommands(bridge, dispatch)),
  ]);
  /*
   * **这里不拉资料库。**
   *
   * 从前这一步是 `loadAllArtifacts(bridge)`——不带任何条件的全量。实测一台真实机器上
   * 那一次应答是 **32532 行、13.4 MB**：一次主线程 JSON 解析，外加一份三万条的数组
   * 常驻 React 状态。
   *
   * 而它在开场没有任何消费者：转录与输入区要的是「当前这条会话产出了什么」
   * （`use-session-library.ts`，几条）；资料库那一页**进页时本来就会自己重拉一次**
   * （`AppLibrary` 挂载时 `onKindChange('')`），开场这份连它都用不上——用户点进去
   * 看到的从来就不是这一份。
   */
  /*
   * 模型指派跟着插件走（`plugin.list` 每一行的启用栏自带 `models`），因此不在
   * 工作区开场路径重复读取；同一个事实不能有两个来源。
   */
  dispatch({
    type: 'hydrate',
    experts,
    openedWorkspaceId: workspaceId,
  });
  // **记住这次选的**：不记的话这份记忆永远是空的，每次重开都被扔回第一个空间。
  // 记不下来不该让切换失败——那只是下次的开场默认值。
  await bridge.call('desktop.remember-workspace', { workspaceId }).catch(() => undefined);
  /*
   * **这里不订阅任何一条会话。**
   *
   * 从前是把列表里每一条都 `attach` 一遍，理由写的是"不订的话它们在列表里看得见、
   * 点进去却是空的"。那句话对了一半：点进去要看见，靠的是**点进去那一刻**订
   * （`use-session-attach.ts`），而不是开场把整个工作区订完。
   *
   * 开场订完的代价是**整个工作区的历史**：宿主收到 attach 会把那条会话的日志投影成帧
   * 补过来（`history-replay.ts`），实测十一条会话推来两千零六十五帧、九百多 KB，其中
   * 十条一眼都不会被看到。用户报的「重开应用卡顿、列表在刷、历史一直在回放」就是它。
   *
   * 列表本身不受影响：相位与新会话都由宿主**广播**，不看订阅。
   */
}

/** 称呼。**读不出就当没配**——引导页会因此出现，而那正是正确的降级方向。 */
function displayNameOf(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return '';
  }
  const name = (value as { displayName?: unknown }).displayName;
  return typeof name === 'string' ? name.trim() : '';
}

/**
 * 用户明说过不用称呼他。**只认 `true`**——读不出来就当没问过，方向是"再问一遍"
 * 而不是"永远不问"：后者会让一个从没被问过的人永远拿不到那一步。
 */
function nameSkippedOf(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return (value as { nameSkipped?: unknown }).nameSkipped === true;
}

/** 桌面端记着的那个工作区。读不出来就当没记过——它只是个开场默认值。 */
function rememberedWorkspaceOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const id = (value as { workspaceId?: unknown }).workspaceId;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

function booleanSettingOf(value: unknown, key: string, fallback: boolean): boolean {
  if (typeof value !== 'object' || value === null) {
    return fallback;
  }
  const setting = (value as Record<string, unknown>)[key];
  return typeof setting === 'boolean' ? setting : fallback;
}

/**
 * 记住用户希望被怎么称呼。**宿主那边同时会把它写成一节提示词**——只回写本地状态的话，
 * 引导页问的那一句就只用来打招呼了。
 */
export async function rememberName(
  bridge: HostBridge,
  displayName: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  await bridge.call('desktop.remember-name', { displayName });
  const trimmed = displayName.trim();
  /*
   * **空串是一个答案**："不用称呼我"。宿主那边连 `nameSkipped` 一起记下（见
   * `user-prompt.ts`），这里把同一件事同步进内存状态——否则本次启动内引导页
   * 立刻又弹回来，用户点的那一下看起来像没生效。
   */
  dispatch({
    type: 'hydrate',
    userName: trimmed,
    ...(trimmed === '' ? { nameSkipped: true } : {}),
  });
}

export async function rememberComposerSendShortcut(
  bridge: HostBridge,
  shortcut: ComposerSendShortcut,
): Promise<void> {
  await bridge.call('desktop.remember-composer-shortcut', { shortcut });
}

/**
 * 新建一个工作区并**立刻打开它**。
 *
 * 建完停在旧的那个，用户会以为没建成——而侧栏要等下一次 `workspace.list`
 * 才看得到它，那一次可能永远不会来。
 */
export async function createWorkspace(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
  /**
   * 用户在系统选择器里挑的那个文件夹。**不给就落在宿主的缺省**（`~/topos/<id>`）。
   *
   * 与 `workspaceId` 各答一个问题：id 是目录名（core 的 `assertSafePathSegment`
   * 只收单段），root 是它在盘上的位置。此前这条只送 id，宿主那边 `root` 一路是
   * `undefined`——用户挑了 D 盘一个文件夹，产物仍旧写进 `C:\\Users\\<他>\\topos\\<id>`。
   */
  root?: string | undefined,
): Promise<void> {
  await bridge.call('workspace.create', {
    workspaceId,
    name: workspaceId,
    // `exactOptionalPropertyTypes`：没挑目录时**不带这个键**，而不是送一个 undefined。
    ...(root === undefined || root === '' ? {} : { root }),
  });
  const workspaces = asWorkspaces(await bridge.call('workspace.list'));
  dispatch({ type: 'hydrate', workspaces });
  await loadWorkspaceScope(bridge, workspaceId, dispatch);
}

export async function renameWorkspace(
  bridge: HostBridge,
  workspace: ListedWorkspace,
  name: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  dispatch({ type: 'workspace-name', id: workspace.id, expected: workspace.name, name });
  try {
    await bridge.call('workspace.rename', { workspaceId: workspace.id, name });
  } catch (error) {
    dispatch({ type: 'workspace-name', id: workspace.id, expected: name, name: workspace.name });
    throw error;
  }
}

export async function removeWorkspace(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<readonly ListedWorkspace[]> {
  await bridge.call('workspace.remove', { workspaceId });
  const workspaces = asWorkspaces(await bridge.call('workspace.list'));
  const sessions = await listAllSessions(bridge);
  dispatch({ type: 'hydrate', workspaces, sessions });
  return workspaces;
}

/**
 * 归档一个会话：宿主会中断它、从会话表移除、释放写锁与会话锁。
 *
 * ## 归档之后从任务列表消失
 *
 * 归档就是用户按下去要把这一条拿走。宿主以前会把盘上有日志的历史会话再列回来，
 * 于是发过一句之后点右侧图标，行还在——看起来像没反应。界面因此丢掉这一条。
 *
 * **宿主那边只写一份归档标记，日志一个字节不动**（从前是有 `drop` 就把整条流删掉）。
 * 收起来的那些去了「设置 → 已归档任务」，在那里恢复或永久删除。
 *
 * 失败时把话说出来（`error`）而不是静默：这是用户按下去的一次改动，
 * 什么都不发生比报错更难查。
 */
export async function archiveSession(
  bridge: HostBridge,
  sessionId: string,
  _workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<readonly UiSession[] | undefined> {
  try {
    await bridge.call('session.archive', { sessionId });
    const sessions = (await listAllSessions(bridge, _workspaceId)).filter(
      (one) => one.sessionId !== sessionId,
    );
    dispatch({ type: 'hydrate', sessions });
    return sessions;
  } catch (error) {
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}

async function listAllSessions(
  bridge: HostBridge,
  fallbackWorkspaceId?: string,
): Promise<readonly UiSession[]> {
  try {
    const result = await bridge.call('session.list-all');
    if (Array.isArray(result)) {
      return asSessions(result);
    }
  } catch {
    // 旧版宿主不认识跨工作区方法；下面退回原有清单。
  }
  const scope = fallbackWorkspaceId ? { workspaceId: fallbackWorkspaceId } : undefined;
  return asSessions(await bridge.call('session.list', scope));
}

/**
 * **重新问一次任务列表，并把它灌回界面。**
 *
 * 归档页与侧边栏是两份状态：在归档页里恢复或删除一条任务，宿主那边确实变了，而侧栏要
 * 等下一次 `session.list-all` 才知道。端到端实测的形态是「点了恢复，任务没回来」，用户只能
 * 重开应用——组件用例照不出它，那一层的端口是 mock 的，侧栏不在视野里。
 */
export async function reloadSessions(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<readonly UiSession[] | undefined> {
  try {
    const sessions = await listAllSessions(bridge, workspaceId);
    dispatch({ type: 'hydrate', sessions });
    return sessions;
  } catch (error) {
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}

/**
 * 把一条归档掉的任务放回任务列表。
 *
 * **归档提示里的撤销走的是这一条**；归档页里的「恢复」走的是它自己的端口
 * （`features/archived/data`），两条路在宿主那一侧汇到同一个 `session.unarchive`，
 * 而"改完要重拉任务列表"这件事两边都得做——那正是端到端抓到的那个洞。
 *
 * 与归档那一条对称：列表由宿主说了算，恢复完重问一次，不本地把行插回去。
 */
export async function unarchiveSession(
  bridge: HostBridge,
  sessionId: string,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<readonly UiSession[] | undefined> {
  try {
    await bridge.call('session.unarchive', { sessionId, workspaceId });
  } catch (error) {
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
  return reloadSessions(bridge, workspaceId, dispatch);
}

/**
 * 归档掉的正是当前正看着的那条，且宿主也不再列出它——此时该离开转录页。
 *
 * 反过来（宿主仍列着它）就留在原地：它还看得见，界面别自作主张。
 */
export function leftBehindByArchive(
  sessions: readonly UiSession[],
  archivedId: string,
  currentId: string | null,
): boolean {
  if (currentId !== archivedId) {
    return false;
  }
  return !sessions.some((session) => session.sessionId === archivedId);
}
