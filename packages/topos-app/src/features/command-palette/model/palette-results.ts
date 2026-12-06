import type { UiSession } from '@/features/conversation/model/index.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { byRecency } from '@/shared/lib/recency.js';

import type { CommandSection, PaletteGroup, PaletteItem, PaletteScope } from './palette-types.js';

/** 文件那一档只用得上这几样，不吃整条来源条目——面板不需要字节数与摘要。 */
export interface PaletteFile {
  readonly id: string;
  readonly name: string;
  readonly workspaceId?: string | undefined;
  readonly at?: number | undefined;
}

/** 宿主正文搜索命中的一处：哪条任务、命中处附近那一截原文。 */
export interface PaletteContentHit {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly snippet: string;
}

export interface PaletteInput {
  readonly query: string;
  /**
   * 这一次查询在任务正文里的命中（宿主 `history.search`）。标题没命中、正文命中的任务
   * 排在标题命中之后，副标题换成命中处那一截原文。不给即只按标题匹配。
   */
  readonly contentHits?: readonly PaletteContentHit[] | undefined;
  readonly scope: PaletteScope;
  readonly workspaceId: string;
  /** 范围有没有被扩大到全部工作区（`⌘⇧A` 或吸底那一行）。 */
  readonly allWorkspaces: boolean;
  readonly sessions: readonly UiSession[];
  readonly workspaces: readonly ListedWorkspace[];
  readonly files: readonly PaletteFile[];
  /**
   * 文件那一档的标题（取自文件来源登记的标题，U15）。**不给即没有文件来源**：那一组与筛选
   * 胶囊都不出现，不留一个恒为 0 的空洞。
   */
  readonly filesTitle?: string | undefined;
  readonly commands: readonly PaletteItem[];
  /** 空查询时「最近任务」列几条。 */
  readonly recentLimit?: number | undefined;
}

const RECENT_LIMIT = 8;

/**
 * 每一组最多画多少行。
 *
 * **必须有个上限**：文件来源答的是这个工作区的**全量**文件（约定输出目录递归
 * 全收，实测过 32532 行 / 13.4 MB），而这一层每按一次键就重算一遍分组与计数。没有上限
 * 时，一个匹配面很宽的词（比如 `.md`）会当场把界面挂住。
 *
 * 计数仍报**真实命中数**（`paletteCounts` 不截断）：芯片上写着 3200、列表画 50，用户
 * 知道这里还有更多，而不是以为只有 50 条。
 */
const GROUP_LIMIT = 50;

const SECTION_TITLES: Readonly<Record<CommandSection, string>> = {
  task: '任务',
  navigate: '前往',
  interface: '界面',
};

/**
 * 一次查询的分组结果。
 *
 * **分组顺序写死**（design.md D2）：任务 → 命令 → 文件页 → 工作区。位置稳定比"聪明"
 * 值钱——一个每天用十次的入口，用户靠肌肉记忆按方向键，跨组的相关度打分每次都会把
 * 同一条结果挪到不同的位置。任务排在最前，因为它是这个产品里被找得最多的东西。
 *
 * **空的分组不出现**，但它在芯片上的计数仍然是 0（`paletteCounts`）——用户看得见
 * "文件那一组一条都没有"，而不是猜。
 */
export function paletteGroups(input: PaletteInput): readonly PaletteGroup[] {
  /*
   * **命令范围先分流**：它的空查询态是"把命令表整个摊开"（UX-03），不是快捷操作加
   * 最近任务——用户特意打了一个 `>` 或点了「命令」，要的就是那张表。
   * 别的几档同理：切到「工作区」而不打字，就是要看全部工作区（快捷操作里那条
   * 「切换工作区…」正是跳到这一态）。
   */
  if (input.scope === 'command') {
    return nonEmpty(
      (Object.keys(SECTION_TITLES) as CommandSection[]).map((section) => ({
        id: `command:${section}`,
        title: SECTION_TITLES[section],
        items: commandItems(input).filter((item) => item.section === section),
      })),
    );
  }
  if (input.scope === 'all' && needleOf(input) === '') {
    return nonEmpty([
      { id: 'quick', title: '快捷操作', items: quickItems(input) },
      {
        id: 'recent',
        title: '最近任务',
        hint: input.allWorkspaces ? '按最近活动排序' : '按最近活动排序 · 只列当前工作区',
        items: taskItems(input).slice(0, input.recentLimit ?? RECENT_LIMIT),
      },
    ]);
  }
  const byContent = contentItems(input);
  const groups: readonly PaletteGroup[] = [
    {
      id: 'task',
      title: '任务',
      // 有正文命中时「标题匹配」这句说明不再成立，宁可不摆也不摆一句错的。
      ...(byContent.length === 0 ? { hint: '标题匹配 · 按最近活动排序' } : {}),
      items: capped([...taskItems(input), ...byContent]),
    },
    { id: 'command', title: '命令', items: capped(commandItems(input)) },
    ...(input.filesTitle === undefined
      ? []
      : [{ id: 'file' as const, title: input.filesTitle, items: capped(fileItems(input)) }]),
    { id: 'workspace', title: '工作区', items: capped(workspaceItems(input)) },
  ];
  return nonEmpty(groups.filter((group) => input.scope === 'all' || group.id === input.scope));
}

/**
 * 芯片上的计数。**不受当前范围影响**：切到「任务」之后仍要看得见别的组有几条。
 *
 * **不算「以这句话开始新任务」那一条**：它是没找到时的出路，不是搜索结果。算进去的话，
 * 一次零命中的查询会在头部播报"1 项结果"，而正文写着"未找到匹配的内容"——读屏用户
 * 听到的是前者。
 */
export function paletteCounts(input: PaletteInput): Readonly<Record<PaletteScope, number>> {
  const wide = { ...input, scope: 'all' as const };
  /*
   * **两个数各答各的问题。**
   *
   * 芯片上那个答"点进去能看到几行"，所以命令那格**算**兜底的「以这句话开始新任务」；
   * `all` 答"找到了几条结果"，兜底不是结果——算进去的话，一次零命中的查询会在头部
   * 播报"1 项结果"，而正文写着"未找到匹配的内容"，读屏用户听到的是前者。
   */
  const counts = {
    task: taskItems(wide).length + contentItems(wide).length,
    command: commandItems(wide).length,
    file: fileItems(wide).length,
    workspace: workspaceItems(wide).length,
  };
  return {
    ...counts,
    all: counts.task + matchedCommands(wide).length + counts.file + counts.workspace,
  };
}

/**
 * 吸底那一组：**扩大搜索**。
 *
 * 固定在列表下方而不是排在结果末尾（UX-02）：找不到东西的时候用户正在往下滚，
 * 而"再往外搜一圈"恰恰是这时唯一还想做的事，它不该跟着滚出视野。
 *
 * 已经扩大过就不再给——一条按下去什么都不变的行比没有更糟。
 */
/**
 * 面板一次渲染要的三份派生。**计数只在有关键词时才算**：没有关键词时界面一个数都不摆
 * （`CommandPalette` 的结果数与各档数字），而算它要把任务与文件整套再过一遍。
 */
export function paletteViewOf(input: PaletteInput): {
  readonly groups: readonly PaletteGroup[];
  readonly extras: readonly PaletteItem[];
  readonly counts: Readonly<Record<PaletteScope, number>>;
} {
  return {
    groups: paletteGroups(input),
    extras: paletteExtras(input),
    counts: needleOf(input) === '' ? NO_COUNTS : paletteCounts(input),
  };
}

const NO_COUNTS: Readonly<Record<PaletteScope, number>> = {
  all: 0,
  task: 0,
  command: 0,
  file: 0,
  workspace: 0,
};

export function paletteExtras(input: PaletteInput): readonly PaletteItem[] {
  if (needleOf(input) === '' || input.allWorkspaces) {
    return [];
  }
  return [
    {
      id: 'extra:expand-scope',
      kind: 'extra',
      title: `在全部工作区中搜索「${input.query.trim()}」`,
      action: { type: 'expand-scope' },
    },
  ];
}

function quickItems(input: PaletteInput): readonly PaletteItem[] {
  const current = input.workspaces.find((one) => one.id === input.workspaceId);
  const picked = ['command:new-task', 'command:open-settings'].flatMap((id) => {
    const found = input.commands.find((one) => one.id === id);
    return found === undefined ? [] : [found];
  });
  return [
    ...picked.slice(0, 1),
    {
      id: 'quick:workspaces',
      kind: 'command',
      title: '切换工作区…',
      action: { type: 'set-scope', scope: 'workspace' },
      ...(current === undefined ? {} : { meta: `当前：${current.name}` }),
    },
    ...picked.slice(1),
  ];
}

function taskItems(input: PaletteInput): readonly PaletteItem[] {
  const needle = needleOf(input);
  /*
   * **匹配的是屏幕上那句话，不是事件里那一串。** 标题里的引用存的是
   * `@agent{agent-a|示例助手}`；拿原文去匹配，用户打「示例助手」一条都搜不到，
   * 而搜得到的是没有人会去打的 `@agent{agent-a`。收人话与画芯片走的是同一份解析
   * （`shared/lib/mention.ts`），两边不会漂移。
   *
   * **只在任务这一档收**：文件名与工作区名里不会有引用，而文件那一档答的是整个
   * 工作区的全量产物（实测三万余行），每按一次键给每一行多跑一遍正则不值。
   */
  const matched = input.sessions.filter(
    (session) =>
      inScope(input, session.workspaceId) &&
      // 没有关键词时不解析标题：`matches` 的实参会先求值，而这一步逐条跑正则。
      (needle === '' || matches(mentionPlainText(titleOf(session)), needle)),
  );
  return byRecency(matched).map((session) => taskRow(input, session));
}

function taskRow(input: PaletteInput, session: UiSession): PaletteItem {
  return {
    id: `task:${session.sessionId}`,
    kind: 'task' as const,
    title: titleOf(session),
    action: { type: 'open-session' as const, sessionId: session.sessionId },
    ...(session.phase === 'idle' ? {} : { phase: session.phase }),
    ...(session.createdAt === undefined ? {} : { at: session.createdAt }),
    workspaceId: session.workspaceId,
    ...(input.allWorkspaces ? { subtitle: workspaceName(input, session.workspaceId) } : {}),
  };
}

/**
 * 标题没命中、正文命中的任务，按宿主给出的命中顺序排在标题命中之后。
 *
 * 同一条任务只出一行（取第一处命中）；不在当前范围、或不在面板这份任务清单里的命中
 * 不出行——没有那一行就没有可打开的去处。副标题换成命中处那一截原文：它回答的正是
 * "为什么这一条也出现在结果里"。
 */
function contentItems(input: PaletteInput): readonly PaletteItem[] {
  const needle = needleOf(input);
  if (needle === '' || input.contentHits === undefined || input.contentHits.length === 0) {
    return [];
  }
  const sessions = new Map(input.sessions.map((session) => [session.sessionId, session]));
  const listed = new Set<string>();
  const rows: PaletteItem[] = [];
  for (const hit of input.contentHits) {
    const session = sessions.get(hit.sessionId);
    if (session === undefined || listed.has(hit.sessionId) || !contentOnly(input, session, hit)) {
      continue;
    }
    listed.add(hit.sessionId);
    rows.push({ ...taskRow(input, session), subtitle: snippetAround(hit.snippet, needle) });
  }
  return rows;
}

function contentOnly(input: PaletteInput, session: UiSession, hit: PaletteContentHit): boolean {
  return (
    session.workspaceId === hit.workspaceId &&
    inScope(input, session.workspaceId) &&
    !matches(mentionPlainText(titleOf(session)), needleOf(input))
  );
}

/** 命中处前后各留一截、折成一行：整段正文放不进一行副标题。 */
const SNIPPET_LEAD = 24;
const SNIPPET_LENGTH = 80;

function snippetAround(snippet: string, needle: string): string {
  const flat = snippet.replace(/\s+/gu, ' ').trim();
  const term = needle.split(/\s+/u)[0] ?? '';
  const at = Math.max(0, flat.toLowerCase().indexOf(term) - SNIPPET_LEAD);
  const cut = flat.slice(at, at + SNIPPET_LENGTH);
  return `${at > 0 ? '…' : ''}${cut}${at + SNIPPET_LENGTH < flat.length ? '…' : ''}`;
}

/**
 * 命令那一组。**查询非空时末尾追加一条"以这句话开始新任务"**（design.md D3）：
 * 它把一次没找到的搜索直接变成一次可执行的动作，是这个面板最有价值的兜底路径。
 */
function matchedCommands(input: PaletteInput): readonly PaletteItem[] {
  const needle = needleOf(input);
  return input.commands.filter((item) => matches(item.title, needle));
}

function commandItems(input: PaletteInput): readonly PaletteItem[] {
  const needle = needleOf(input);
  const matched = matchedCommands(input);
  if (needle === '') {
    return matched;
  }
  const text = input.query.trim();
  return [
    ...matched,
    {
      id: 'command:new-task-with',
      kind: 'command',
      section: 'task',
      title: `以「${text}」开始新任务`,
      action: { type: 'new-task-with', text },
      ...(workspaceName(input, input.workspaceId) === undefined
        ? {}
        : { subtitle: `在工作区「${workspaceName(input, input.workspaceId)}」中新建` }),
    },
  ];
}

function fileItems(input: PaletteInput): readonly PaletteItem[] {
  const needle = needleOf(input);
  return input.files
    .filter((file) => inScope(input, file.workspaceId) && matches(file.name, needle))
    .map((file) => ({
      id: `file:${file.id}`,
      kind: 'file' as const,
      title: file.name,
      /**
       * 主动作是打开预览；出处跟着行走，别处的文件靠它才取得到内容。
       */
      action: { type: 'open-file' as const, fileId: file.id },
      ...(file.at === undefined ? {} : { at: file.at }),
      ...(file.workspaceId === undefined ? {} : { workspaceId: file.workspaceId }),
      ...(input.allWorkspaces ? { subtitle: workspaceName(input, file.workspaceId) } : {}),
    }));
}

function workspaceItems(input: PaletteInput): readonly PaletteItem[] {
  const needle = needleOf(input);
  // 每个工作区的任务数一次遍历数完，不为每个工作区把全部任务再筛一遍。
  const taskCounts = new Map<string, number>();
  for (const session of input.sessions) {
    taskCounts.set(session.workspaceId, (taskCounts.get(session.workspaceId) ?? 0) + 1);
  }
  return input.workspaces
    .filter((one) => matches(one.name, needle))
    .map((one) => ({
      id: `workspace:${one.id}`,
      kind: 'workspace' as const,
      title: one.name,
      action: { type: 'select-workspace' as const, workspaceId: one.id },
      meta: `${String(taskCounts.get(one.id) ?? 0)} 项任务`,
      ...(one.id === input.workspaceId ? { subtitle: '当前工作区' } : {}),
    }));
}

/** 没有标题的任务用它开场那句话，再没有就用标识——一行都不许被吞掉。 */
function titleOf(session: UiSession): string {
  return session.title ?? session.preview ?? session.sessionId;
}

function workspaceName(input: PaletteInput, workspaceId: string | undefined): string | undefined {
  return input.workspaces.find((one) => one.id === workspaceId)?.name;
}

function inScope(input: PaletteInput, workspaceId: string | undefined): boolean {
  return input.allWorkspaces || workspaceId === input.workspaceId;
}

function needleOf(input: PaletteInput): string {
  return input.query.trim().toLowerCase();
}

function matches(text: string, needle: string): boolean {
  return needle === '' || text.toLowerCase().includes(needle);
}

function capped(items: readonly PaletteItem[]): readonly PaletteItem[] {
  return items.length <= GROUP_LIMIT ? items : items.slice(0, GROUP_LIMIT);
}

function nonEmpty(groups: readonly PaletteGroup[]): readonly PaletteGroup[] {
  return groups.filter((group) => group.items.length > 0);
}
