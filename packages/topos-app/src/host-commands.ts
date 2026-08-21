import type { LaunchpadAsset, UiSession } from './app-state.js';
// 取数据形状，不取组件——理由与 `host-parse.ts` 同一条，见 `team-board-data.ts`。
import type { TeamBoardData } from './team-board-data.js';
import type { HostBridge } from './host-bridge.js';
import { readImageGenModel, readVisionModel } from './vision-commands.js';
import type {
  LibraryRow,
  ListedAsset,
  ListedModel,
  ListedWorkspace,
  LiveAction,
} from './live-state.js';
import {
  asAssets,
  asBoard,
  asSession,
  asWorkspace,
  asLibrary,
  asModelDoc,
  asSessions,
  asStrings,
  asBuiltinTeamNames,
  asTeamNames,
  asWorkspaces,
} from './host-parse.js';
import { loadCapabilities } from './capability-commands.js';
import { loadKernelPlugins, type KernelPluginRow } from './kernel-plugin-commands.js';
import { loadPluginSurfaces } from './plugin-surface.js';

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
        message: `插件 ${outcome.pluginId} 的界面部分没能加载：${outcome.reason ?? '原因不明。'}`,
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
  dispatch({
    type: 'hydrate',
    workspaces,
    models: modelDoc.profiles,
    currentModelId: modelDoc.currentId,
    capabilities,
    kernelPlugins,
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
  const sessions = asSessions(await bridge.call('session.list'));
  dispatch({ type: 'hydrate', sessions });
  for (const session of sessions) {
    bridge.attach(session.sessionId);
  }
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
  const scope = { workspaceId };
  const sessions = asSessions(await bridge.call('session.list', scope));
  const { skills, experts, workflows } = await loadWorkspaceAssets(bridge, workspaceId);
  const library = await loadAllArtifacts(bridge);
  const teams = await listTeams(bridge, scope);
  // 看图 / 生图各用哪个档案：设置页要标出来，而它们与工作区无关，随整表灌回一起拉。
  // **两格分开读**：它们是两次不同的授权，共用一次读会让其中一格的失败带走另一格。
  const visionId = await readVisionModel(bridge);
  const imageGenId = await readImageGenModel(bridge);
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
    library,
    teams,
    visionId,
    imageGenId,
    openedWorkspaceId: workspaceId,
  });
  // **记住这次选的**：不记的话这份记忆永远是空的，每次重开都被扔回第一个空间。
  // 记不下来不该让切换失败——那只是下次的开场默认值。
  await bridge.call('desktop.remember-workspace', { workspaceId }).catch(() => undefined);
  // 订阅这些会话的帧：不订阅的话，它们在列表里看得见，点进去却是空的。
  for (const session of sessions) {
    bridge.attach(session.sessionId);
  }
}

/**
 * 这个用户**所有**工作空间里的产物。
 *
 * 与命令行的 `topos library --all` 是同一个能力（宿主上同一个 `library.search-all`）：
 * 用户问的是"我做过的那份东西在哪"，而他多半忘了那是在哪个空间里做的。
 *
 * 宿主不认这个方法时给空表：老版本的 sidecar 不该让整页崩掉，代价至多是总览为空。
 */
export async function loadAllArtifacts(
  bridge: HostBridge,
  query?: { readonly kind?: string },
): Promise<LibraryRow[]> {
  const params = searchAllParamsOf(query);
  const raw = await (
    params === undefined
      ? bridge.call('library.search-all')
      : bridge.call('library.search-all', params)
  ).catch(() => []);
  return asLibrary(raw);
}

function searchAllParamsOf(
  query: { readonly kind?: string } | undefined,
): Record<string, unknown> | undefined {
  if (query?.kind === undefined || query.kind === '') {
    return undefined;
  }
  return { kind: query.kind };
}

/**
 * 一个工作区里的三类资产：技能、专家、流程。
 *
 * **流程此前一次都没拉过**——宿主一直有 `workflow.list`，而界面从没调它：用户在
 * 工作区里放了流程模板，在 app 里遍寻不着，只能去命令行或文件管理器确认它还在。
 *
 * 某一类拉不回来时给空表而不是让整页崩掉：老版本的 sidecar 不认某个方法，
 * 代价至多是那一栏为空。
 *
 * 技能与专家带描述，工作流只有名字——**这不是遗漏**：工作流那一路走的是扫目录，
 * 为的是让解析不了的坏模板也露面（用户得看得见才改得动）。
 */
export async function loadWorkspaceAssets(
  bridge: HostBridge,
  workspaceId: string,
): Promise<{ skills: ListedAsset[]; experts: ListedAsset[]; workflows: string[] }> {
  const scope = { workspaceId };
  const [skills, experts, workflows] = await Promise.all([
    bridge.call('skill.list', scope).catch(() => []),
    bridge.call('expert.list', scope).catch(() => []),
    bridge.call('workflow.list', scope).catch(() => []),
  ]);
  return {
    skills: asAssets(skills),
    experts: asAssets(experts),
    workflows: asStrings(workflows),
  };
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
): Promise<void> {
  await bridge.call('workspace.create', { workspaceId, name: workspaceId });
  const workspaces = asWorkspaces(await bridge.call('workspace.list'));
  dispatch({ type: 'hydrate', workspaces });
  await loadWorkspaceScope(bridge, workspaceId, dispatch);
}

export async function ensureWorkspace(
  bridge: HostBridge,
  currentId: string,
  workspaces: readonly ListedWorkspace[],
): Promise<ListedWorkspace> {
  if (currentId !== '') {
    const known = workspaces.find((item) => item.id === currentId);
    if (known !== undefined) {
      await bridge.call('workspace.select', { workspaceId: known.id });
      return known;
    }
  }
  if (workspaces[0] !== undefined) {
    await bridge.call('workspace.select', { workspaceId: workspaces[0].id });
    return workspaces[0];
  }
  const created = asWorkspace(
    await bridge.call('workspace.create', { workspaceId: 'main', name: 'main' }),
  );
  await bridge.call('workspace.select', { workspaceId: created.id });
  return created;
}

export async function startSession(bridge: HostBridge, workspaceId: string): Promise<UiSession> {
  const created = asSession(await bridge.call('session.create', { workspaceId }));
  bridge.attach(created.sessionId);
  return created;
}

export async function submitTurn(
  bridge: HostBridge,
  sessionId: string,
  text: string,
  sandboxMode: string,
  modelProfileId?: string,
): Promise<void> {
  /*
   * **模型跟着这一次提交走，不改全局默认。**
   *
   * 输入框旁边那个下拉挑的是"这一段对话用它"。从前它调 `model.select`——那是改
   * 全局：用户开着的另一个会话会在下一轮悄悄换掉模型，而那边界面上显示的还是
   * 原来那个。
   *
   * 没挑就**不带这个字段**，那表示"用全局默认"；带一个空串会被宿主当成点名了一个
   * 不存在的档案而报错。
   */
  await bridge.call('session.submit', {
    sessionId,
    text,
    sandboxMode,
    ...(modelProfileId === undefined || modelProfileId === '' ? {} : { modelProfileId }),
  });
}

export async function interruptTurn(bridge: HostBridge, sessionId: string): Promise<void> {
  await bridge.call('session.interrupt', { sessionId });
}

/**
 * 归档一个会话：宿主会中断它、从会话表移除、释放写锁与会话锁。
 *
 * ## 归档之后从任务列表消失
 *
 * 归档就是用户按下去要把这一条拿走。宿主以前会把盘上有日志的历史会话再列回来，
 * 于是发过一句之后点右侧图标，行还在——看起来像没反应。界面因此丢掉这一条；
 * 宿主同时把会话目录从盘上拿走，而不是只写墓碑。
 *
 * 失败时把话说出来（`error`）而不是静默：这是用户按下去的一次改动，
 * 什么都不发生比报错更难查。
 */
export async function archiveSession(
  bridge: HostBridge,
  sessionId: string,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): Promise<readonly UiSession[] | undefined> {
  try {
    await bridge.call('session.archive', { sessionId });
    const scope = workspaceId === '' ? undefined : { workspaceId };
    const sessions = asSessions(await bridge.call('session.list', scope)).filter(
      (one) => one.sessionId !== sessionId,
    );
    dispatch({ type: 'hydrate', sessions });
    return sessions;
  } catch (error) {
    dispatch({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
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

export function assetsOf(
  skills: readonly ListedAsset[],
  experts: readonly ListedAsset[],
  workspaceId: string,
): LaunchpadAsset[] {
  return [
    ...skills.map((item) => launchpadAssetOf('skill', item, workspaceId)),
    ...experts.map((item) => launchpadAssetOf('expert', item, workspaceId)),
  ];
}

/** 描述接成 `summary`：技能菜单据此**搜得到、也看得见**，而不是一排光秃秃的名字。 */
function launchpadAssetOf(
  kind: LaunchpadAsset['kind'],
  item: ListedAsset,
  workspaceId: string,
): LaunchpadAsset {
  return {
    kind,
    id: item.name,
    workspaceId,
    ...(item.description === undefined ? {} : { summary: item.description }),
  };
}

export function retrievePayloadOf(
  value: unknown,
): { mediaType: string; bytes: string } | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const item = value as { mediaType?: unknown; bytes?: unknown };
  if (typeof item.mediaType !== 'string' || typeof item.bytes !== 'string') {
    return undefined;
  }
  return { mediaType: item.mediaType, bytes: item.bytes };
}

export function modelListOf(value: unknown): {
  currentModelId: string | null;
  models: ListedModel[];
} {
  const parsed = asModelDoc(value);
  return { currentModelId: parsed.currentId, models: parsed.profiles };
}

async function listTeams(bridge: HostBridge, scope: { workspaceId: string }): Promise<string[]> {
  try {
    return asTeamNames(await bridge.call('team.list', scope));
  } catch {
    return [];
  }
}

/** 选择器里的一项。`builtin` 决定它显示成"包自带"还是这个工作区自己的。 */
export interface TeamOption {
  readonly id: string;
  readonly builtin: boolean;
}

/**
 * **选得动的团队，每次打开都重新取。**
 *
 * 不复用工作区打开时灌进来的那份：模型可以在会话中途 `team_create` 出一个新团队，
 * 而一份开场缓存里没有它——用户刚让它建完，选择器里却找不到。
 */
export async function listTeamOptions(
  bridge: HostBridge,
  scope: { workspaceId: string },
): Promise<readonly TeamOption[]> {
  /*
   * **不吞错误。**
   *
   * 这里曾经 `catch { return [] }`。一次失败因此与"这个工作区里没有团队"在屏幕上
   * 完全同形——用户连着三次报「还是选不到团队」，而每一次真正的原因都在别处，
   * 恰恰是这个 `catch` 让它们全都看不见。调用方（`use-team-picker.ts`）接了
   * `onError`，让它说出去。
   */
  const reply = await bridge.call('team.list', scope);
  const own = asTeamNames(reply);
  const builtin = asBuiltinTeamNames(reply);
  return [
    ...own.map((id) => ({ id, builtin: false })),
    ...builtin.map((id) => ({ id, builtin: true })),
  ];
}

/**
 * 一份团章的原文。
 *
 * **读不到给 `undefined`，不给空串**：空串会被上游当成"这个团队的团章是空的"，
 * 于是弹出一个空面板，而用户分不出是团章真的空着还是根本没读到。
 */
export async function readTeamCharter(
  bridge: HostBridge,
  name: string,
  workspaceId: string,
): Promise<string | undefined> {
  const raw = await bridge
    .call('team.read', { name, ...(workspaceId === '' ? {} : { workspaceId }) })
    .catch(() => undefined);
  const body = (raw as { body?: unknown } | undefined)?.body;
  return typeof body === 'string' ? body : undefined;
}

/** 这条会话当下带着哪个团队。`null` = 不带。 */
export async function currentTeam(
  bridge: HostBridge,
  query: { sessionId: string; workspaceId: string },
): Promise<string | null> {
  // 同样不吞：一次失败与"这条会话不带团队"在屏幕上同形，而两者的下一步完全不同。
  const reply = await bridge.call('team.current', query);
  const name = (reply as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name !== '' ? name : null;
}

/**
 * 给这条会话换一个团队。**下一轮才生效**（宿主在装配那一刻读它）。
 *
 * 与技能 / 专家那两档不同，这里发的是一次真的状态变更，不是往编辑器里插一段文本：
 * 带不带团队决定的是装不装黑板与编排权闸门，而一段文本改变不了它们。
 */
export async function selectTeam(
  bridge: HostBridge,
  query: { sessionId: string; workspaceId: string; name: string | null },
): Promise<void> {
  await bridge.call('team.select', query);
}

/**
 * 把用户挑的一份文件交给宿主，落进工作区的 `uploads/`。
 *
 * **路径由宿主定**：名字里可以有 `../`，而"往哪写"从来不是渲染层说得出的事。
 * 回来的相对路径直接进消息里的 chip——模型据此拿到精确指向。
 */
export async function uploadFile(
  bridge: HostBridge,
  name: string,
  base64Bytes: string,
  workspaceId: string,
): Promise<{ path: string } | undefined> {
  const reply = await bridge.call('workspace.upload', { name, bytes: base64Bytes, workspaceId });
  if (typeof reply !== 'object' || reply === null) {
    return undefined;
  }
  const path = (reply as { path?: unknown }).path;
  return typeof path === 'string' && path !== '' ? { path } : undefined;
}

/**
 * 在系统文件管理器里打开这件产物所在的位置。
 *
 * **只传标识**：路径由宿主自己算（产物是内容快照，界面无从知道它来自哪个文件），
 * 而"揭示任意路径"这个能力也不该交给渲染层。
 */
export async function revealArtifact(
  bridge: HostBridge,
  id: string,
  workspaceId: string,
): Promise<void> {
  await bridge.call('library.reveal', { id, workspaceId });
}

/**
 * 读一块黑板。**失败往上抛，不吞成一块空板**——理由与上面的 `currentTeam` 一字不差：
 * 一次失败与"板上还没有话"在屏幕上同形，而两者的下一步完全不同。
 *
 * 吞掉的代价实测过：增量那一支拿一块空板与自己合并，结果是"板一个字没变"，而调用方
 * 据此以为这条触发器已经消费干净——那位成员的结论从此再也拉不回来，全链路零报错。
 * 该怎么收场（重试、退回空板、还是把话摆到屏幕上）是调用方的事，这一层只负责说实话。
 */
export async function readTeamBoard(
  bridge: HostBridge,
  query: { team: string; workspaceId?: string; topic?: string; sinceSeq?: number },
): Promise<TeamBoardData> {
  return asBoard(
    await bridge.call('team.blackboard.read', {
      team: query.team,
      ...(query.workspaceId === undefined ? {} : { workspaceId: query.workspaceId }),
      ...(query.topic === undefined ? {} : { topic: query.topic }),
      ...(query.sinceSeq === undefined ? {} : { sinceSeq: query.sinceSeq }),
    }),
  );
}

export function mergeBoard(current: TeamBoardData, incoming: TeamBoardData): TeamBoardData {
  const bySeq = new Map(current.entries.map((entry) => [entry.seq, entry]));
  for (const entry of incoming.entries) {
    bySeq.set(entry.seq, entry);
  }
  const topics = [...new Set([...current.topics, ...incoming.topics])];
  return { topics, entries: [...bySeq.values()].sort((left, right) => left.seq - right.seq) };
}

/**
 * 装一份技能：**上传一个压缩包**那一路。
 *
 * 界面在 webview 里，手上只有一个 `File`——它说不出这份东西在盘上的路径，那也不该
 * 由它说。所以发的是内容（base64）与名字，落到哪、解到哪、装到哪全由宿主决定
 * （`<AGENT_HOME>/skills`，见 `skill-install-rpc.ts`）。
 *
 * **失败一律往上抛，不吞。** `installSkills` 的消息是专门写给用户看的
 * （「找不到 SKILL.md，两种拼法与两种位置都试过了」这种），在这里换成 `undefined`
 * 等于把它唯一有用的部分丢掉——用户只会看到"装不上"，而下一步无从谈起。
 */
export async function installSkillArchive(
  bridge: HostBridge,
  args: { fileName: string; base64Bytes: string; force: boolean },
): Promise<readonly string[]> {
  return installedNamesOf(
    await bridge.call('skill.install-archive', {
      name: args.fileName,
      bytes: args.base64Bytes,
      force: args.force,
    }),
  );
}

/**
 * 装一份技能：**指定本机一个已有目录**那一路。
 *
 * 存在的理由：用户自己在盘上攒了一份技能，或从别处 clone 了一整个仓库。让他先压成
 * zip 再传上来是白绕一圈，而桌面端本来就选得到目录（`pickFolderPath`）。
 */
export async function installSkillFromFolder(
  bridge: HostBridge,
  args: { source: string; force: boolean },
): Promise<readonly string[]> {
  return installedNamesOf(
    await bridge.call('skill.install-dir', { source: args.source, force: args.force }),
  );
}

/**
 * 从回话里取出装上了哪几个。**形状不认得就当失败**，不退回空数组：
 * 空数组在界面上与"装上了零个"同形，而那会变成一句"装好了"配着什么都没发生。
 */
function installedNamesOf(reply: unknown): readonly string[] {
  const installed = (reply as { installed?: unknown } | null)?.installed;
  if (!Array.isArray(installed)) {
    throw new Error('宿主未返回已安装的技能列表，无法确认本次安装结果。');
  }
  return installed.filter((one): one is string => typeof one === 'string');
}
