/**
 * `/` 唤起清单的纯数据面：针、过滤、键盘步进。
 *
 * 清单含技能、召唤得动的专家与专家团、专家配置卡与团队。桌面端没有实现 CLI 那套
 * `/help` `/new`，列出来只会点了没反应。
 *
 * ## `kind` 是一条语义分界线，不只是个图标开关
 *
 * 技能与专家配置卡被选中时走 `placeMention`，往编辑器里插一段 `@skill{x}` 文本
 * （模型可看可不看）；**团队与召唤被选中时不许插任何文本**，它们各要发一次 RPC——
 * 带不带团队决定这次运行装不装黑板、装不装编排权闸门、系统提示词里有没有团章，
 * 召唤决定装不装那位专家的正文、进不进他那几份技能，全都在装配那一刻定死，一段
 * 文本改变不了它们。消费端（`AppComposer` 的 `pickSlash`）必须按 `kind` 分流。
 *
 * ## 为什么「专家」在这份清单里有两档，而它们不是重复
 *
 * 本仓有两种叫专家的东西，`summon.ts` 的头注释列了一张表：
 *
 *  - **专家配置卡**（`<ws>/experts/*.json`）：有工具白名单 / 模式 / 档位，**没有正文**，
 *    `subagent_start` 按名派它。`kind: 'expert'`，选中插 mention。
 *  - **专家包**（`expert.json` + `agents/*.md`）：有正文、成员表、自带技能，**没有
 *    工具面**，召唤认的就是它。`kind: 'summon-expert'`，选中即真召唤。
 *
 * **两个 id 空间不相交。** 把召唤挂到前者上的结果是当场 `SUMMON_NOT_FOUND`；把后者
 * 做成 mention 的结果是「用户选了，界面上有个漂亮的芯片，而运行时一切照旧」——后者
 * 正是 `AppComposer.tsx` 那条注释写死过的失败形态，且它不报错。所以这里不是「同一个
 * 入口两种解释」，是**两种语义各自绑在各自的 id 空间上**。
 */
import type { LaunchpadAsset } from './app-state.js';
import {
  summonBlurbOf,
  summonMatches,
  summonLinesOf,
  type SummonCard,
  type SummonKind,
} from './summon-catalog.js';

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

export type SlashPickKind = 'skill' | 'summon-expert' | 'summon-team' | 'expert' | 'team';

/**
 * 选中之后到底会发生什么。**由 `kind` 唯一决定**（见本文件头注释）。
 *
 * 三支各自把**目标类型**一起带出来，而不是只报一个标签：消费端拿到 `'mention'`
 * 之后还得自己把 `SlashPickKind` 收窄回 mention 认得的那两种，那就是第二处判定，
 * 而它与这里的分流可以悄悄地不一致。
 */
export type SlashPickEffect =
  | { readonly on: 'mention'; readonly kind: 'skill' | 'expert' }
  | { readonly on: 'team' }
  | { readonly on: 'summon'; readonly kind: SummonKind };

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
  /** 召唤得动的专家包。**不给即这一分区整个不出现**，不是摆一行空的。 */
  readonly summonExperts?: readonly SummonCard[] | undefined;
  /** 召唤得动的专家团。 */
  readonly summonTeams?: readonly SummonCard[] | undefined;
  readonly needle: string;
}

/**
 * 这一项选中之后会发生什么。**判定只此一处**——消费端各写一次 `if (kind === ...)`
 * 的话，某天加了第六种 kind 而其中一处忘了认，它就会静静地落进 mention 那一支：
 * 用户选了，界面上有个漂亮的芯片，而运行时一切照旧，且不报错。
 */
export function slashEffectOf(kind: SlashPickKind): SlashPickEffect {
  if (kind === 'summon-expert' || kind === 'summon-team') {
    return { on: 'summon', kind: kind === 'summon-team' ? 'team' : 'expert' };
  }
  if (kind === 'team') {
    return { on: 'team' };
  }
  return { on: 'mention', kind };
}

/** 包自带的那几个标一句，与 `+` 号里那一档同一句话。 */
const BUILTIN_NOTE = '内置';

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

/**
 * 分区顺序：技能 → 召唤专家 → 召唤专家团 → 专家配置卡 → 团队。
 *
 * **召唤那两档排在 mention 那一档之前**，因为它们是真会改变下一轮运行的那两档；
 * 技能仍在最前，那是这个清单最常被用来找的东西。
 *
 * 顺序必须与 `SlashPicker.tsx` 的 `SECTIONS` 一致：那边按 kind 分组渲染，而高亮下标
 * 来自这里拍平的数组，两边一旦错开，上下键就会跳着走。
 */
export function slashPicks(source: SlashPickSource): readonly SlashPick[] {
  const needle = source.needle.trim().toLowerCase();
  const skills = source.skills.filter((asset) => matches(needle, asset.id, asset.summary ?? ''));
  const experts = source.experts.filter((asset) => matches(needle, asset.id, asset.summary ?? ''));
  const teams = (source.teams ?? []).filter((team) => matches(needle, team.id, noteOf(team)));
  return [
    ...skills.map((asset) => assetPick(asset)),
    ...summonPicks(source.summonExperts, 'summon-expert', needle),
    ...summonPicks(source.summonTeams, 'summon-team', needle),
    ...experts.map((asset) => assetPick(asset)),
    ...teams.map((team) => teamPick(team)),
  ];
}

/**
 * 一张召唤卡 → 一行。**标题走卡片同一条两行字里的大字**（`displayName`，缺席退到
 * 包 id），而标识仍在 `id` 上，选中时原样回传给 `summon.select`。
 */
function summonPicks(
  cards: readonly SummonCard[] | undefined,
  kind: SlashPickKind,
  needle: string,
): readonly SlashPick[] {
  return (cards ?? [])
    .filter((card) => summonMatches(card, needle))
    .map((card) => ({
      kind,
      id: card.id,
      title: summonLinesOf(card).title,
      summary: summonBlurbOf(card),
    }));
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
