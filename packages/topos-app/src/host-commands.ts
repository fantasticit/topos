import type { LaunchpadAsset, UiSession } from './app-state.js';
// 取数据形状，不取组件——理由与 `host-parse.ts` 同一条，见 `team-board-data.ts`。
import { emptyBoard, type TeamBoardData } from './team-board-data.js';
import type { HostBridge } from './host-bridge.js';
import { readVisionModel } from './vision-commands.js';
import { pluginRowsOf } from './plugin-commands.js';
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
  asTeamNames,
  asWorkspaces,
} from './host-parse.js';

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
  // 插件是**进程级**的，不随工作区变，因此留在这一层拉一次。
  const plugins = pluginRowsOf(await bridge.call('plugin.list'));
  dispatch({
    type: 'hydrate',
    workspaces,
    models: modelDoc.profiles,
    currentModelId: modelDoc.currentId,
    plugins,
  });
  /*
   * **开在上次那个工作区上**，而不是列表里的第一个。
   *
   * 开哪一个仍是列表里的第一个——"记住上次选的那个"要一处桌面端自己的落盘状态，
   * 那是下一步的事。这里先保证**开的那一个是完整装载的**。
   */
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
  // 看图用哪个档案：设置页要标出来，而它与工作区无关，随整表灌回一起拉。
  const visionId = await readVisionModel(bridge);
  /*
   * 黑板跟着**第一个**团队走：一个会话只属于一个团队，而团队是宿主装配时点名的
   * （`TOPOS_TEAM`），界面这一侧没有第二个可选。没有团队就是一块空板，不是错误。
   */
  const team = teams[0];
  const board =
    team === undefined ? emptyBoard() : await readTeamBoard(bridge, { team, workspaceId });
  dispatch({
    type: 'hydrate',
    sessions,
    skills,
    experts,
    workflows,
    library,
    teams,
    board,
    visionId,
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

export async function readTeamBoard(
  bridge: HostBridge,
  query: { team: string; workspaceId?: string; topic?: string; sinceSeq?: number },
): Promise<TeamBoardData> {
  try {
    return asBoard(
      await bridge.call('team.blackboard.read', {
        team: query.team,
        ...(query.workspaceId === undefined ? {} : { workspaceId: query.workspaceId }),
        ...(query.topic === undefined ? {} : { topic: query.topic }),
        ...(query.sinceSeq === undefined ? {} : { sinceSeq: query.sinceSeq }),
      }),
    );
  } catch {
    return emptyBoard();
  }
}

export function mergeBoard(current: TeamBoardData, incoming: TeamBoardData): TeamBoardData {
  const bySeq = new Map(current.entries.map((entry) => [entry.seq, entry]));
  for (const entry of incoming.entries) {
    bySeq.set(entry.seq, entry);
  }
  const topics = [...new Set([...current.topics, ...incoming.topics])];
  return { topics, entries: [...bySeq.values()].sort((left, right) => left.seq - right.seq) };
}
