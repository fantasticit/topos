import type { UiSession } from './app-state.js';
// 取数据形状，不取组件——理由与 `host-parse.ts` 同一条，见 `team-board-data.ts`。
import type { HostBridge } from './host-bridge.js';
import type { ListedModel, ListedWorkspace, LiveAction } from './live-state.js';
import { asSession, asWorkspace, asModelDoc, asSessions, asWorkspaces } from './host-parse.js';
import { loadCapabilities } from './capability-commands.js';
import { loadKernelPlugins, type KernelPluginRow } from './kernel-plugin-commands.js';
import { loadPluginCommands } from './plugin-slash-commands.js';
import { loadPluginSurfaces } from './plugin-surface.js';
import type { ComposerSendShortcut } from './composer-shortcut.js';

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
export async function loadTrustedPluginSurfaces(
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
    currentModelId: modelDoc.currentId,
    capabilities,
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
  const pluginCommands = await loadPluginCommands(bridge);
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
    pluginCommands,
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

export function modelListOf(value: unknown): {
  currentModelId: string | null;
  models: ListedModel[];
} {
  const parsed = asModelDoc(value);
  return { currentModelId: parsed.currentId, models: parsed.profiles };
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
 * 在系统文件管理器里打开一个**工作区的文件夹**。
 *
 * 同上，**只传标识**：根目录在哪由后台说了算（用户建工作区时可以把它落在任何地方），
 * 界面既不知道、也不该拿着一个路径去要求打开它。
 *
 * **失败要说出口**：这是用户按下去的一次动作，什么都不发生比报错更难查——目录被挪走、
 * 所在磁盘没挂上，都是他能据以行动的信息。
 */
export async function revealWorkspace(bridge: HostBridge, workspaceId: string): Promise<void> {
  await bridge.call('workspace.reveal', { workspaceId });
}

/**
 * 队列那三条变更的回执。
 *
 * **必须带回来，不能当 `void` 扔掉。** 宿主那一侧为「说得出失败是哪一种」专门把
 * 「刚被放行」与「根本没有这个 id」分开（`run-queue.ts` 的 `locate`）；回执一丢，那半个
 * 设计在界面上就等于不存在——用户点了「修改内容」，编辑框收起、文本一个字没变、屏幕上
 * 没有任何一处说得出为什么。那正是 `design.md` D7 要防的形态，只是把它从宿主挪到了界面。
 */
export interface QueueReceipt {
  readonly ok: boolean;
  /** 只有失败时有：`already-dispatched` / `not-found` / `preapproved`。 */
  readonly reason?: string | undefined;
  /** 只有 `promote` 有：**有没有真掐掉一轮**。`false` = 那一轮还没起来，已排到队首。 */
  readonly aborted?: boolean | undefined;
}

/**
 * 逐字段重建回执。**认不出的形状当成成功**：老宿主对这几条方法回的是 `undefined`，
 * 那时按失败处理会凭空弹一句用户无从下手的错误。
 */
function receiptOf(raw: unknown): QueueReceipt {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: true };
  }
  const body = raw as { ok?: unknown; reason?: unknown; aborted?: unknown };
  return {
    ok: body.ok !== false,
    ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
    ...(typeof body.aborted === 'boolean' ? { aborted: body.aborted } : {}),
  };
}

/**
 * 队列控制面。**改序传全量身份**，与宿主同一种表达——出队随时可能发生，任何基于下标
 * 的说法在送达时都可能指错人。
 */
export async function reorderQueue(
  bridge: HostBridge,
  sessionId: string,
  ids: readonly string[],
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.reorder', { sessionId, ids }));
}

export async function removeQueued(
  bridge: HostBridge,
  sessionId: string,
  id: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.remove', { sessionId, id }));
}

export async function updateQueued(
  bridge: HostBridge,
  sessionId: string,
  id: string,
  text: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.update', { sessionId, id, text }));
}

export async function beginQueuedEdit(
  bridge: HostBridge,
  sessionId: string,
  id: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.edit.start', { sessionId, id }));
}

export async function cancelQueuedEdit(
  bridge: HostBridge,
  sessionId: string,
  id: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.edit.cancel', { sessionId, id }));
}

export async function promoteQueued(
  bridge: HostBridge,
  sessionId: string,
  id: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.promote', { sessionId, id }));
}
