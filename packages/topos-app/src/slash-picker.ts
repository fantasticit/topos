/**
 * `/` 唤起清单的纯数据面：针、过滤、键盘步进。
 *
 * 清单含技能、专家与团队。桌面端没有实现 CLI 那套 `/help` `/new`，
 * 列出来只会点了没反应。
 *
 * ## `kind` 是一条语义分界线，不只是个图标开关
 *
 * 技能与专家被选中时走 `placeMention`，往编辑器里插一段 `@skill{x}` 文本（模型可看
 * 可不看）；**团队被选中时不许插任何文本**，它要发一次 `team.select`——带不带团队
 * 决定这次运行装不装黑板、装不装编排权闸门、系统提示词里有没有团章，三样都在装配
 * 那一刻定死，一段文本改变不了它们。消费端（`AppComposer` 的 `pickSlash`）必须按
 * `kind` 分流。
 */
import type { LaunchpadAsset } from './app-state.js';

/**
 * 选择器里的一项团队。`builtin` 决定副标题写不写「包自带」。
 *
 * 住在这里而不是某个组件里，是因为**这是团队仅剩的那个入口**：`+` 号那一档与页脚
 * 那一格都撤了之后，还在读这个形状的只有 `/` 这条路和喂给它的 `use-team-picker`。
 */
export interface TeamChoice {
  readonly id: string;
  readonly builtin: boolean;
}

export type SlashPickKind = 'skill' | 'expert' | 'team';

export interface SlashPick {
  readonly kind: SlashPickKind;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
}

export interface SlashPickSource {
  readonly skills: readonly LaunchpadAsset[];
  readonly experts: readonly LaunchpadAsset[];
  /** 可选：宿主不支持选团队时这一分区整个不出现。 */
  readonly teams?: readonly TeamChoice[] | undefined;
  readonly needle: string;
}

/** 包自带的那几个标一句，与 `+` 号里那一档同一句话。 */
const BUILTIN_NOTE = '包自带';

/**
 * 正在挑斜杠项时返回 `/` 后面的针；否则 `undefined`。
 *
 * 一旦出现空白，用户已经在写参数或正文，清单该收。
 */
export function slashNeedle(draft: string): string | undefined {
  if (!draft.startsWith('/')) {
    return undefined;
  }
  if (/\s/u.test(draft)) {
    return undefined;
  }
  return draft.slice(1);
}

export function slashPicks(source: SlashPickSource): readonly SlashPick[] {
  const needle = source.needle.trim().toLowerCase();
  const skills = source.skills.filter((asset) => matches(needle, asset.id, asset.summary ?? ''));
  const experts = source.experts.filter((asset) => matches(needle, asset.id, asset.summary ?? ''));
  const teams = (source.teams ?? []).filter((team) => matches(needle, team.id, noteOf(team)));
  return [
    ...skills.map((asset) => assetPick(asset)),
    ...experts.map((asset) => assetPick(asset)),
    ...teams.map((team) => teamPick(team)),
  ];
}

export function stepActive(current: number, count: number, delta: number): number {
  if (count <= 0) {
    return 0;
  }
  return Math.min(Math.max(current + delta, 0), count - 1);
}

export interface EdgeBox {
  readonly top: number;
  readonly bottom: number;
}

/**
 * 高亮行相对滚动容器该挪多少 `scrollTop`。
 *
 * 不能靠 `scrollIntoView`：页面根节点是 `overflow: hidden`，浏览器会去滚根而不是
 * 清单自己那截 `overflow: auto`，上下键高亮就会掉到视口外。
 */
export function revealDelta(view: EdgeBox, row: EdgeBox): number {
  if (row.bottom > view.bottom) {
    return row.bottom - view.bottom;
  }
  if (row.top < view.top) {
    return row.top - view.top;
  }
  return 0;
}

export function revealInView(panel: HTMLElement, row: HTMLElement): void {
  panel.scrollTop += revealDelta(panel.getBoundingClientRect(), row.getBoundingClientRect());
}

function matches(needle: string, title: string, summary: string): boolean {
  if (needle === '') {
    return true;
  }
  return `${title} ${summary}`.toLowerCase().includes(needle);
}

function assetPick(asset: LaunchpadAsset): SlashPick {
  return {
    kind: asset.kind,
    id: asset.id,
    title: asset.id,
    summary: asset.summary ?? '',
  };
}

function noteOf(team: TeamChoice): string {
  return team.builtin ? BUILTIN_NOTE : '';
}

function teamPick(team: TeamChoice): SlashPick {
  return { kind: 'team', id: team.id, title: team.id, summary: noteOf(team) };
}
