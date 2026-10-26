/**
 * `/` 唤起清单的纯数据面：针、过滤、键盘步进。
 *
 * 清单含插件命令、召唤得动的专家与一组、专家配置卡和插件声明的引用候选。桌面端没有实现 CLI 那套
 * `/help` `/new`，列出来只会点了没反应。
 *
 * ## `kind` 是一条语义分界线，不只是个图标开关
 *
 * 可引用资产被选中时走 `placeMention`，往编辑器里插入结构化 mention 文本；
 * **召唤被选中时不许插任何文本**，它要发一次 RPC——召唤决定装不装那位专家（或那一组）
 * 的正文与随包扩展，全都在装配那一刻定死，一段
 * 文本改变不了它们。消费端（`AppComposer` 的 `pickSlash`）必须按 `kind` 分流。
 *
 * ## 为什么「专家」在这份清单里有两档，而它们不是重复
 *
 * 本仓有两种叫专家的东西，`summon.ts` 的头注释列了一张表：
 *
 *  - **专家配置卡**（`<ws>/experts/*.json`）：有工具白名单 / 模式 / 档位，**没有正文**，
 *    派发工具按名派它。`kind: 'expert'`，选中插 mention。
 *  - **专家包**（`expert.json` + `agents/*.md`）：有正文、成员表与随包扩展，**没有
 *    工具面**，召唤认的就是它。`kind: 'summon-expert'`，选中即真召唤。
 *
 * **两个 id 空间不相交。** 把召唤挂到前者上的结果是当场 `SUMMON_NOT_FOUND`；把后者
 * 做成 mention 的结果是「用户选了，界面上有个漂亮的芯片，而运行时一切照旧」——后者
 * 正是 `AppComposer.tsx` 那条注释写死过的失败形态，且它不报错。所以这里不是「同一个
 * 入口两种解释」，是**两种语义各自绑在各自的 id 空间上**。
 */

import { type LaunchpadAsset } from '@/features/launchpad/model/launchpad-asset.js';
import type { AvatarRef } from '../../../shared/lib/avatar-source.js';
import type { CandidateImageRef } from '../../mention-sources/model/mention-sources.js';
import type { SlashCommand } from '../../../shared/lib/slash.js';
import { personLabelOf } from './asset-label.js';
import { cardAvatarOf, summonBlurbOf, summonMatches, type SummonCard } from './summon-catalog.js';

export type SlashPickKind = 'command' | 'summon-expert' | 'summon-group' | 'expert' | 'extension';

/**
 * 选中之后到底会发生什么。由候选的语义类型决定；插件引用还需其声明的引用种类。
 *
 * 三支各自把**目标类型**一起带出来，而不是只报一个标签：消费端拿到 `'mention'`
 * 之后还得自己把 `SlashPickKind` 收窄回 mention 认得的那两种，那就是第二处判定，
 * 而它与这里的分流可以悄悄地不一致。
 */
export type SlashPickEffect =
  /**
   * 命令：**把 `/<名字> ` 填进输入框，就这一件事，不执行。**
   *
   * 选中不等于执行，是刻意的：命令还要收参数，而"拦下命令"这条通道只许有**一个**
   * 落点（提交那一下）。在这里再执行一次，等于同一条裁决有两处实现，而两处迟早
   * 会对同一条命令给出不同的结果。
   */
  | { readonly on: 'command' }
  | { readonly on: 'mention'; readonly kind: string }
  | { readonly on: 'summon' };

export interface SlashPick {
  readonly kind: SlashPickKind;
  readonly id: string;
  /** 召唤那两档：谁能解释这个 `id`（召唤目录的 `provider`），选中时与 `id` 一起回传。 */
  readonly provider?: string | undefined;
  readonly title: string;
  readonly summary: string;
  readonly section?: string | undefined;
  readonly sectionKey?: string | undefined;
  readonly placement?: 'leading' | undefined;
  readonly mentionKind?: string | undefined;
  /**
   * 这一行那位的头像引用。**只有召唤那两档给得出来**——它们手里有整张卡，
   * 而卡上就带着 `{ 包 id, 相对路径 }` 那两栏。
   *
   * 该字段不供命令使用；专家配置卡（`kind: 'expert'`）住在工作区的
   * `experts/*.json` 里、不属于任何包，它那一支由渲染点按 agent 名去查那张全局表
   * （见 `SlashPicker.tsx`）。
   */
  readonly avatar?: AvatarRef | undefined;
  readonly image?: CandidateImageRef | undefined;
  readonly tone?: string | undefined;
}

export interface SlashPickSource {
  /**
   * 这一刻真正生效的插件命令。**必须是 `composeSlashCommands` 的产物**——清单与提交
   * 路径吃同一份表，否则会出现"清单上没有这条命令，敲下去却被它拦了"。
   */
  readonly commands?: readonly SlashCommand[] | undefined;
  readonly experts: readonly LaunchpadAsset[];
  /** 召唤得动的专家包。**不给即这一分区整个不出现**，不是摆一行空的。 */
  readonly summonExperts?: readonly SummonCard[] | undefined;
  /** 召唤得动的一组（召唤目录的 `groups` 那一栏）。 */
  readonly summonGroups?: readonly SummonCard[] | undefined;
  readonly extensions?:
    | readonly {
        readonly owner: string;
        readonly source: string;
        readonly title: string;
        readonly mentionKind: string;
        readonly placement?: 'leading' | undefined;
        readonly candidates: readonly {
          readonly id: string;
          readonly label: string;
          readonly detail?: string | undefined;
          readonly image?: CandidateImageRef | undefined;
          readonly tone?: string | undefined;
        }[];
      }[]
    | undefined;
  readonly needle: string;
}

/**
 * 这一项选中之后会发生什么。**判定只此一处**——消费端各写一次 `if (kind === ...)`
 * 的话，某天加了第六种 kind 而其中一处忘了认，它就会静静地落进 mention 那一支：
 * 用户选了，界面上有个漂亮的芯片，而运行时一切照旧，且不报错。
 */
export function slashEffectOf(
  pick: SlashPick | Exclude<SlashPickKind, 'extension'>,
): SlashPickEffect {
  const kind = typeof pick === 'string' ? pick : pick.kind;
  if (kind === 'command') {
    return { on: 'command' };
  }
  if (kind === 'summon-expert' || kind === 'summon-group') {
    return { on: 'summon' };
  }
  if (kind === 'extension') {
    if (typeof pick === 'string' || pick.mentionKind === undefined) {
      throw new Error('插件候选缺少引用种类。');
    }
    return { on: 'mention', kind: pick.mentionKind };
  }
  return { on: 'mention', kind };
}

/**
 * 正在挑斜杠项时返回 `/` 后面的针；否则 `undefined`。
 *
 * ## 判据是"词首的 `/` 一直连到草稿末尾"
 *
 * 三半各挡一种坏形态：
 *
 *  - **`/` 前面必须是行首或空白**。不要这一条的话，路径与网址（`src/main`、
 *    `http://127.0.0.1`）每敲一下都弹一次清单，这一格就没法用了。
 *  - **针里不许有空白**。出现空白说明用户已经在写参数或正文，清单该收——
 *    选中一项时末尾补的那个空格（`AppComposer` 的命令分支）正是靠这条把清单关掉的。
 *  - **针要一直到草稿末尾**。光标在正文中间时，后面还有字，这次 `/` 不是在挑东西。
 *
 * 它此前是 `draft.startsWith('/')` 加"全文不许有空白"——于是 **`/` 只在整条草稿的
 * 开头才算数**：输入框里已经有字再敲 `/`，清单一动不动。而**同一个输入框里的 `@`
 * 从来就支持词中触发**（`AppComposer` 的 `(?:^|\s)@$`），两个触发字符在同一格里
 * 行为不一样，用户只会以为资产与专家这条路坏了。
 */
export function slashNeedle(draft: string): string | undefined {
  return /(?:^|\s)\/(\S*)$/u.exec(draft)?.[1];
}

/**
 * 这一次的 `/` 在不在整条消息的开头。**只有这时命令那一档才该列出来。**
 *
 * 命令是在提交那一下被拦的，而 `resolveSlash` 先 `trim()` 再要求整行以 `/` 开头
 * ——`adsds /deploy` 是一句普通消息，会原样发给模型。清单里仍然列出命令的话，
 * 用户选中它会走 `setText('/<名字> ')`，**把整条草稿换掉**：他前面写的字没了，
 * 而屏幕上没有一处说明为什么。
 *
 * 判据与旧的 `slashNeedle` 一字不差（以 `/` 开头且全文无空白），因为那正是
 * "整条草稿就是这一个针"的定义。
 */
export function slashAtLineStart(draft: string): boolean {
  return draft.startsWith('/') && !/\s/u.test(draft);
}

/**
 * 分区顺序：声明置前的来源 → 命令 → 召唤专家 → 召唤专家团 → 专家配置卡 → 其他来源。
 *
 * 来源可以声明置前；未声明的来源保持既有排序。平台不解释来源的领域含义。
 *
 * **召唤那两档排在 mention 那一档之前**，因为它们是真会改变下一轮运行的那两档。
 *
 * 固定分区顺序必须与 `SlashPicker.tsx` 的 `SECTIONS` 一致；动态分区按声明置前或接在其后：那边按 kind 分组渲染，而高亮下标
 * 来自这里拍平的数组，两边一旦错开，上下键就会跳着走。
 */
export function slashPicks(source: SlashPickSource): readonly SlashPick[] {
  const needle = source.needle.trim().toLowerCase();
  /*
   * **自建 Agent 连带落盘的那份配置卡不列第二遍。**
   *
   * 「Agent」页上保存一位时，宿主同一次请求写两份（`agent-rpc.ts`）：一份
   * `<ws>/agents/<id>.json` 的档案，一份 `<ws>/experts/<专家名>.json` 的配置卡。
   * 前者进召唤那一档（`summonableExperts` 的 `agentProfileListingOf`），后者进这一档
   * （`expert.list` 扫的就是那个目录）——于是同一位在同一列出现两行，而新建那条路上
   * 两行的标题逐字相同（`AgentEditor` 的 `expert: initial?.expert ?? id`）。
   *
   * **键是专家名，不是档案标识**：落盘那份配置卡按的是 `profile.expert`，而召唤卡把它
   * 放在 `lead` 上（`agentProfileListingOf` 的注释写了为什么是 `expert` 不是 `id`）。
   * 拿 `card.id` 去比对的实现在两者不同名时会当场放过那一行重复，且不报错。
   *
   * **只滤自建那一半**（`workspaceId` 在场的那些），与成员组那一档同一条纪律：包里的
   * 专家与 `<ws>/experts/*.json` 是两个 id 空间、两种语义（本文件头注释那张表），
   * 没有任何一次落盘会同时产出这两条。撞上同一个名字是巧合而不是重复——一律滤掉的话，
   * 用户手写的那份工具白名单会从屏幕上消失，而没有任何一处说得出为什么。
   */
  const ownAgents = new Set(
    (source.summonExperts ?? []).flatMap((card) =>
      card.workspaceId === undefined || card.lead === '' ? [] : [card.lead],
    ),
  );
  const experts = source.experts.filter(
    (asset) => !ownAgents.has(asset.id) && matches(needle, asset.id, asset.summary ?? ''),
  );
  const extensionPicks = (placement: 'leading' | undefined): SlashPick[] =>
    (source.extensions ?? []).flatMap((section) =>
      section.placement === placement
        ? section.candidates
            .filter((item) => matches(needle, `${item.id} ${item.label}`, item.detail ?? ''))
            .map((item) => ({
              kind: 'extension' as const,
              id: item.id,
              title: item.label,
              summary: item.detail ?? '',
              section: section.title,
              sectionKey: `${section.owner}:${section.source}`,
              ...(section.placement === undefined ? {} : { placement: section.placement }),
              mentionKind: section.mentionKind,
              ...(item.image === undefined ? {} : { image: item.image }),
              ...(item.tone === undefined ? {} : { tone: item.tone }),
            }))
        : [],
    );
  return [
    ...extensionPicks('leading'),
    ...commandPicks(source.commands, needle),
    ...summonPicks(source.summonExperts, 'summon-expert', needle),
    ...summonPicks(source.summonGroups, 'summon-group', needle),
    ...experts.map((asset) => assetPick(asset)),
    ...extensionPicks(undefined),
  ];
}

/**
 * 一条命令 → 一行。**标题带着斜杠与参数提示**（`/deploy <环境>`）：这一列里只有这一档
 * 是"敲下去会执行"的，斜杠是它与旁边那些引用项唯一的区别；而参数提示不写在标题上，
 * 用户就得先选中、再猜后面该跟什么。
 *
 * `id` 仍是不含斜杠的名字——选中时要拼回一行 `/<名字> `，多一个斜杠就拼成 `//`。
 */
function commandPicks(
  commands: readonly SlashCommand[] | undefined,
  needle: string,
): readonly SlashPick[] {
  return (commands ?? [])
    .map((command) => ({
      kind: 'command' as const,
      id: command.name,
      title:
        command.argHint === undefined ? `/${command.name}` : `/${command.name} ${command.argHint}`,
      summary: command.summary,
    }))
    .filter((pick) => matches(needle, pick.title, pick.summary));
}

/**
 * 一张召唤卡 → 一行。**标题与专家卡那一档同一个函数**：目录页有两行可用
 * （大字 `displayName`、小字 `profession`），这一列只有一行，因此并成「人名 · 职业」。
 *
 * 两档共用一处的理由很具体：同一位专家在两个入口叫不同的名字，用户没有办法把他们
 * 对上——而那正是本仓「同一件事同一个身份」那条纪律要防的事。
 *
 * 标识仍在 `id` 上，选中时原样回传给 `summon.select`。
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
      provider: card.provider,
      /*
       * 取的是卡片**原始的** `displayName`，不是 `summonLinesOf` 那个已经退过一次的
       * 大字：那一支缺席时给的是包 id，并进来就成了「gpt-researcher · 课题研究员」
       * ——一个标识配一个中文职业，比只写职业更难读。
       */
      title: personLabelOf({
        displayName: card.displayName,
        profession: card.profession,
        fallback: card.id,
      }),
      summary: summonBlurbOf(card),
      ...(cardAvatarOf(card) === undefined ? {} : { avatar: cardAvatarOf(card) }),
    }));
}

export function stepActive(current: number, count: number, delta: number): number {
  if (count <= 0) {
    return 0;
  }
  return (((current + delta) % count) + count) % count;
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

function matches(needle: string, title: string, summary: string): boolean {
  if (needle === '') {
    return true;
  }
  return `${title} ${summary}`.toLowerCase().includes(needle);
}

/**
 * 一份专家卡转换为列表项，保留展示名。
 *
 * 后台每一条专家都带着这两栏（`expert.list` 走 `expertDisplayOf`），此前这里只写
 * `asset.id`——屏幕上是一排 `engineer`、`product-director`。
 *
 * **`id` 仍是标识**：选中时要拿它去插 mention / 派活，换成人名当场找不到那份资产。
 */
function assetPick(asset: LaunchpadAsset): SlashPick {
  return {
    kind: 'expert',
    id: asset.id,
    title: personLabelOf({
      displayName: asset.displayName,
      profession: asset.profession,
      fallback: asset.id,
    }),
    summary: asset.summary ?? '',
  };
}
