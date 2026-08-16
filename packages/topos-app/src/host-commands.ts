import type { LaunchpadAsset, UiSession } from './app-state.js';
import type { HostBridge } from './host-bridge.js';
import { pendingRequestsOf } from './pending-request.js';
import type {
  LibraryRow,
  ListedModel,
  ListedWorkspace,
  LiveAction,
  PluginRow,
} from './live-state.js';
import { emptyBoard, type TeamBoardData } from './TeamBoard.js';

export async function bootstrapHost(
  bridge: HostBridge,
  dispatch: (action: LiveAction) => void,
): Promise<void> {
  dispatch({ type: 'connected', connected: true });
  const workspaces = asWorkspaces(await bridge.call('workspace.list'));
  const modelDoc = asModelDoc(await bridge.call('model.list'));
  // 插件是**进程级**的，不随工作区变，因此留在这一层拉一次。
  const plugins = asPlugins(await bridge.call('plugin.list'));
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
  const remembered = rememberedWorkspaceOf(await bridge.call('desktop.settings'));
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
  const [sessions, skills, experts, library, teams] = await Promise.all([
    bridge.call('session.list', scope).then(asSessions),
    bridge.call('skill.list', scope).then(asStrings),
    bridge.call('expert.list', scope).then(asStrings),
    bridge.call('library.search', scope).then(asLibrary),
    listTeams(bridge, scope),
  ]);
  const team = teams[0];
  const board =
    team === undefined ? emptyBoard() : await readTeamBoard(bridge, { team, workspaceId });
  dispatch({
    type: 'hydrate',
    sessions,
    skills,
    experts,
    library,
    teams,
    board,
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

/** 桌面端记着的那个工作区。读不出来就当没记过——它只是个开场默认值。 */
function rememberedWorkspaceOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const id = (value as { workspaceId?: unknown }).workspaceId;
  return typeof id === 'string' && id !== '' ? id : undefined;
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
  await bridge.call('workspace.create', { workspaceId });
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
): Promise<void> {
  await bridge.call('session.submit', { sessionId, text, sandboxMode });
}

export async function interruptTurn(bridge: HostBridge, sessionId: string): Promise<void> {
  await bridge.call('session.interrupt', { sessionId });
}

export function assetsOf(
  skills: readonly string[],
  experts: readonly string[],
  workspaceId: string,
): LaunchpadAsset[] {
  return [
    ...skills.map((id) => ({ kind: 'skill' as const, id, workspaceId })),
    ...experts.map((id) => ({ kind: 'expert' as const, id, workspaceId })),
  ];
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

function asWorkspaces(value: unknown): ListedWorkspace[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as { id?: unknown; name?: unknown };
    if (typeof item.id !== 'string') {
      return [];
    }
    return [{ id: item.id, name: typeof item.name === 'string' ? item.name : item.id }];
  });
}

function asWorkspace(value: unknown): ListedWorkspace {
  const [first] = asWorkspaces([value]);
  if (first === undefined) {
    throw new Error('工作区响应非法。');
  }
  return first;
}

function asSessions(value: unknown): UiSession[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as {
      sessionId?: unknown;
      workspaceId?: unknown;
      phase?: unknown;
      pendingRequests?: unknown;
    };
    if (typeof item.sessionId !== 'string' || typeof item.workspaceId !== 'string') {
      return [];
    }
    return [
      {
        sessionId: item.sessionId,
        workspaceId: item.workspaceId,
        phase: typeof item.phase === 'string' ? (item.phase as UiSession['phase']) : 'idle',
        pendingRequests: pendingRequestsOf(item.pendingRequests),
      },
    ];
  });
}

function asSession(value: unknown): UiSession {
  const [first] = asSessions([value]);
  if (first === undefined) {
    throw new Error('会话响应非法。');
  }
  return first;
}

function asModelDoc(value: unknown): { currentId: string | null; profiles: ListedModel[] } {
  if (typeof value !== 'object' || value === null) {
    return { currentId: null, profiles: [] };
  }
  const doc = value as { currentId?: unknown; profiles?: unknown };
  return {
    currentId: typeof doc.currentId === 'string' ? doc.currentId : null,
    profiles: asRows(doc.profiles).flatMap((row) => {
      if (typeof row !== 'object' || row === null) {
        return [];
      }
      const item = row as {
        id?: unknown;
        displayName?: unknown;
        baseUrl?: unknown;
        model?: unknown;
        apiKeySet?: unknown;
      };
      if (typeof item.id !== 'string') {
        return [];
      }
      return [
        {
          id: item.id,
          displayName: typeof item.displayName === 'string' ? item.displayName : item.id,
          baseUrl: typeof item.baseUrl === 'string' ? item.baseUrl : '',
          model: typeof item.model === 'string' ? item.model : '',
          apiKeySet: item.apiKeySet === true,
        },
      ];
    }),
  };
}

function asLibrary(value: unknown): LibraryRow[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as {
      id?: unknown;
      name?: unknown;
      kind?: unknown;
      status?: unknown;
      bytes?: unknown;
      createdAt?: unknown;
      mediaType?: unknown;
      sessionId?: unknown;
    };
    if (typeof item.id !== 'string') {
      return [];
    }
    return [
      {
        id: item.id,
        name: typeof item.name === 'string' ? item.name : item.id,
        kind: typeof item.kind === 'string' ? item.kind : 'blob',
        status: typeof item.status === 'string' ? item.status : 'available',
        bytes: typeof item.bytes === 'number' ? item.bytes : 0,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
        mediaType: typeof item.mediaType === 'string' ? item.mediaType : 'application/octet-stream',
        sessionId: typeof item.sessionId === 'string' ? item.sessionId : '',
      },
    ];
  });
}

function asPlugins(value: unknown): PluginRow[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as { id?: unknown; enabled?: unknown; error?: unknown };
    if (typeof item.id !== 'string') {
      return [];
    }
    return [
      {
        id: item.id,
        enabled: item.enabled === true,
        ...(typeof item.error === 'string' ? { error: item.error } : {}),
      },
    ];
  });
}

function asStrings(value: unknown): string[] {
  return asRows(value).filter((item): item is string => typeof item === 'string');
}

async function listTeams(bridge: HostBridge, scope: { workspaceId: string }): Promise<string[]> {
  try {
    return asTeamNames(await bridge.call('team.list', scope));
  } catch {
    return [];
  }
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

function asTeamNames(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  return asStrings((value as { names?: unknown }).names);
}

function asBoard(value: unknown): TeamBoardData {
  if (typeof value !== 'object' || value === null) {
    return emptyBoard();
  }
  const body = value as { topics?: unknown; entries?: unknown };
  return {
    topics: asStrings(body.topics),
    entries: asRows(body.entries).flatMap((row) => {
      if (typeof row !== 'object' || row === null) {
        return [];
      }
      const item = row as {
        seq?: unknown;
        by?: unknown;
        topic?: unknown;
        content?: unknown;
        at?: unknown;
      };
      if (typeof item.seq !== 'number' || typeof item.topic !== 'string') {
        return [];
      }
      return [
        {
          seq: item.seq,
          by: typeof item.by === 'string' ? item.by : '',
          topic: item.topic,
          content: typeof item.content === 'string' ? item.content : '',
          at: typeof item.at === 'number' ? item.at : 0,
        },
      ];
    }),
  };
}

function asRows(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
