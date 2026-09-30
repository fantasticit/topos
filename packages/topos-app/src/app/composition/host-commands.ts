import { type UiSession } from '@/features/conversation/model/index.js';
import { loadWorkspaceAssets } from '@/features/skill-catalog/data/index.js';
// 取数据形状，不取组件——理由与 `host-parse.ts` 同一条，见 `team-board-data.ts`。
import { type LiveAction } from '@/app/composition/live-state.js';
import {
  loadCapabilities,
  loadKernelPlugins,
  loadPluginCommands,
  loadPluginCatalog,
  loadPluginSurfaces,
} from '@/features/capabilities/data/index.js';
import { type KernelPluginRow } from '@/features/capabilities/model/index.js';
import { asSessions } from '@/features/conversation/data/index.js';
import { asModelDoc } from '@/features/models/data/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { asWorkspaces } from '@/features/workspaces/data/index.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '../../platform/host/host-bridge.js';

/**
 * 把已授信插件的前端资源拉进这一页。
 *
 * 时机是首轮拉取的**最后一步**：它要的那份名单（谁批过、谁装上了）正是上一句
 * 刚拿到的。放在更早等于自己再问一遍宿主。
 *
 * **等它走完**，不是 fire-and-forget：插件的前端代码可能要在界面画第一帧之前挂上
 * 自己的东西，而"有时候赶上了有时候没赶上"是最难查的一类问题。代价是启动多等
 * 若干次往返，且只在真有已授信插件时才发生（一台都没批过的机器上这里是空转）。
 *
 * **没有前端资源的插件不报错**：绝大多数插件都没有，那是常态不是故障。
 * 真出问题的（没批过、内容变了、顶层代码抛了）逐条说出来——静默的后果是
 * 用户看到一个少了一块的界面，而任何一处都没有解释。
 */
async function loadTrustedPluginSurfaces(
  plugins: readonly KernelPluginRow[],
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  await loadPluginSurfaces({
    plugins,
    onOutcome: (outcome) => {
      if (outcome.loaded || outcome.absent) {
        return;
      }
      dispatch({
        type: 'error',
        message:
          `插件「${outcome.pluginId}」的界面部分未能加载：${outcome.reason ?? '后台服务未说明原因。'}` +
          '该插件的其余功能不受影响。请在「插件」页确认它的内容未被改动，必要时重新批准。',
      });
    },
  });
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
  dispatch({ type: 'hydrate', bootstrapped: true });
}

async function loadInitial(
  bridge: HostBridge,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  dispatch({ type: 'connected', connected: true });
  const workspaces = asWorkspaces(await bridge.call('workspace.list'));
  const modelDoc = asModelDoc(await bridge.call('model.list'));
  /*
   * 能力块是**进程级**的，不随工作区变，因此留在这一层拉一次。
   *
   * **老宿主不认这条方法时给空表**（`loadCapabilities` 自己吞掉），首轮拉取
   * 不该因为多问了一句而整个失败——那会让一台正常的机器弹出建工作区的引导。
   */
  const capabilities = await loadCapabilities(bridge);
  const pluginCatalog = await loadPluginCatalog(bridge);
  /*
   * 内核级插件同样是进程级的，也**另走一条方法**：它与能力块的极性相反——能力块
   * 缺省全开、随时拨得回来，这一档缺省不加载，唯一的闸是用户在插件页上的一次点头，
   * 而那一点**收不回来**（`import()` 之后 ESM 没有卸载）。
   *
   * **这条方法一行插件代码都不执行**（宿主那边只读目录、算摘要、查账本），
   * 因此在首轮拉取里问它是安全的；不问的后果没有任何现象——待批列表永远是空的，
   * 而用户只会以为这台机器上没有内核插件。老宿主不认它时给空表（自己吞掉）。
   */
  const kernelPlugins = await loadKernelPlugins(bridge);
  /*
   * 插件贡献的**斜杠命令**，同样是进程级的（命令跟着插件走，不跟着工作区走），
   * 因此也留在这一层拉一次。
   *
   * **与上面那条分开一问**：那一条一行插件代码都不执行，这一条要宿主真的把包装
   * 起来才答得出。合成一条的话，"列一下有哪些待批插件"就会顺手把它们全 import
   * 进去——而那正是授信门禁存在的前提被绕开的样子。
   *
   * **它会变**：用户在插件页上批准一个插件之后要重问一次（`host-actions.ts` 的
   * `trustKernelPlugin`）。老宿主不认这条方法时给空表（自己吞掉）。
   */
  const pluginCommands = await loadPluginCommands(bridge);
  dispatch({
    type: 'hydrate',
    workspaces,
    models: modelDoc.profiles,
    modelChannels: modelDoc.channels,
    currentModelId: modelDoc.currentId,
    capabilities,
    pluginCatalog,
    kernelPlugins,
    pluginCommands,
  });
  await loadTrustedPluginSurfaces(kernelPlugins.plugins, dispatch);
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
  const settings = await bridge.call('desktop.settings');
  dispatch({
    type: 'hydrate',
    userName: displayNameOf(settings),
    nameSkipped: nameSkippedOf(settings),
    keepAwake: booleanSettingOf(settings, 'keepAwake', false),
    petIndependent: booleanSettingOf(settings, 'petIndependent', false),
    clientNotifications: booleanSettingOf(settings, 'clientNotifications', true),
  });
  const remembered = rememberedWorkspaceOf(settings);
  const opening = workspaces.find((workspace) => workspace.id === remembered) ?? workspaces[0];
  if (opening !== undefined) {
    await loadWorkspaceScope(bridge, opening.id, dispatch);
    return;
  }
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
 * **工作区在 app 里不是一个真实的维度**：换一个空间，会话列表、技能、资料库
 * 全都还是上一个的，界面上没有任何东西说得出这件事。
 *
 * 两条路（启动、切换）共用这一份，就不会再出现"启动时拉了五样、切换时拉了三样"。
 *
 * ## 为什么每一问都带 `workspaceId`
 *
 * host 那边确实记着一个"当前工作区"，但**靠它推断等于把顺序当成状态**：
 * 用户快速点两下，第二次的 `select` 可能排在第一次的 `skill.list` 之前，
 * 于是界面上出现 A 的技能配 B 的会话。带上标识，每一问自己说清问的是谁。
 *
 * 插件不在这里：它是**进程级**的，不随工作区变。
 */
export async function loadWorkspaceScope(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  await bridge.call('workspace.select', { workspaceId });
  const sessions = await listAllSessions(bridge, workspaceId);
  const { skills, experts, workflows } = await loadWorkspaceAssets(bridge, workspaceId);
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
   * **这里从前还读两格「看图 / 生图各用哪个档案」。** 那条指派现在跟着能力块走
   * （`capability.list` 的每一行自带 `models`），因此不必在这条路上再拉一次——
   * 拉两次的下场是同一个事实有两个来源，而不一致的那天没有任何一处会红。
   */
  /*
   * **黑板不在这里读。**
   *
   * 它是会话级的：读哪一块取决于**这条会话选了哪个团队**（`session-team.ts`），
   * 而工作区刚打开时还没有会话。此前这里硬取 `teams[0]`——工作区目录里排在最前面
   * 的那个——于是用户选了乙队，屏幕上摆的是甲队的结论，两块板都真实存在、都不报错。
   *
   * 现在整块板只有一个来源：`use-team-board.ts`，它手上有会话选中的那个团队。
   */
  dispatch({
    type: 'hydrate',
    sessions,
    skills,
    experts,
    workflows,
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
  workspaceId: string,
  name: string,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  await bridge.call('workspace.rename', { workspaceId, name });
  dispatch({ type: 'hydrate', workspaces: asWorkspaces(await bridge.call('workspace.list')) });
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
 * 等下一次 `session.list` 才知道。端到端实测的形态是「点了恢复，任务没回来」，用户只能
 * 重开应用——组件用例照不出它，那一层的端口是 mock 的，侧栏不在视野里。
 */
export async function reloadSessions(
  bridge: HostBridge,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<readonly UiSession[] | undefined> {
  try {
    const scope = workspaceId === '' ? undefined : { workspaceId };
    const sessions = asSessions(await bridge.call('session.list', scope));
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
