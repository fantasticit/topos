/**
 * **召唤目录的纯数据面**（`topos-expert-market` D5）：读一份 `summon.list` 的回话，
 * 派生出目录页要的分类、卡片文案与成员名单。
 *
 * ## 为什么是宽的解析，而不是严的校验
 *
 * 宿主那份 `SummonListing` 今天只有基础身份、说明、成员与来源，**展示面那七栏解析器认得但不产出**
 * （`summon.ts` 自己的注释，已知口子 ⑦）。它们随时可能落地，而落地的那一刻界面
 * 不该需要同一轮改动才显示得出来。所以这里每一栏都是可选的，**缺席走回退**：
 *
 *  - 职业退到主 agent 名（`lead`）——认不出的原样显示标识，与 `agent-identity.ts` 同一条；
 *  - 一句话退到模型面那份 `description`（D1：回退这件事要在界面上无痕）；
 *  - **人名缺席就是空串**，界面据此**不摆那一行**。退到职业的话，卡片上会出现
 *    一大一小两行同样的字，而用户读不出那是「没有人名」。
 *
 * 反过来，**缺 `id` 的那一条丢掉**：它召唤不动（`summon.select` 要的就是这个），
 * 摆在目录里就是一张点了必然 `SUMMON_NOT_FOUND` 的卡。
 *
 * ## 分类从数据派生
 *
 * D5 原文：写死的表在第 15 个分类出现时不会报错，只会把它归到「全部」里。因此这里
 * 没有任何一张分类名单——档位是把 `category` 去重出来的，没有分类的落一个兜底档，
 * 而**兜底档只在真有无分类的卡时才出现**。
 */

import type { SummonRef } from '@topos/core/protocol';

import { forgetAvatarsWithPrefix, type AvatarRef } from '../../../shared/lib/avatar-source.js';

/**
 * 名单上一位的运行环境（召唤目录读出来的事实，形状由提供目录的插件给，这里只防御性解码）。
 */
export type SummonPersonExecution =
  | { readonly kind: 'topos' }
  | { readonly kind: 'local-cli'; readonly provider: string }
  | { readonly kind: 'a2a' };

/** 名单上的一位。`lead` 是主理人标记，**它只有一个真相源**：清单三处点名的那位。 */
export interface SummonPerson {
  readonly id: string;
  readonly expert?: string | undefined;
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
  readonly lead: boolean;
  /**
   * 这一位的头像引用。**两栏一起才是一个引用**：路径相对包根，包 id 是那张卡的 id。
   *
   * 只在这里合成一次，不让每个渲染点各拼一遍——拼漏 `id` 的那一处会去别的包里取图，
   * 而两个包里同名的 `avatars/expert.png` 真的存在（`avatars/expert.png` 是约定名）。
   */
  readonly avatar?: AvatarRef | undefined;
  /** 团队目录读取时这位成员配置的运行环境。 */
  readonly execution?: SummonPersonExecution | undefined;
}

/** 名单上一行的原始形状。`role` 是宿主给的主理人判定，**有它就以它为准**。 */
interface RawPerson {
  readonly expert?: string;
  readonly displayName?: string;
  readonly profession?: string;
  readonly role?: 'leader' | 'member';
  /** 这一位的头像，**相对包根**。取字节走 `summon.avatar`，见 `avatar-source.ts`。 */
  readonly avatar?: string;
  readonly execution?: SummonPersonExecution;
}

/** 卡片落在哪一栏：一位（`expert`）或一组（`group`，带名单）。由宿主目录的两栏决定。 */
export type SummonCardKind = 'expert' | 'group';

export interface SummonCard {
  readonly kind: SummonCardKind;
  /** 谁能解释这个 id（`expert-package` 或提供它的插件 id）；召唤时与 `id` 一起原样回传。 */
  readonly provider: string;
  readonly id: string;
  /** 被召唤之后说话的那一位。包那一路是主 agent 名，`TEAM.md` 那一路是团长。 */
  readonly lead: string;
  /** 模型面那一句（`description`）。展示面缺席时它顶上。 */
  readonly description?: string | undefined;
  readonly members: readonly string[];
  readonly removable?: true | undefined;
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
  readonly displayDescription?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly quickPrompts?: readonly string[] | undefined;
  readonly category?: string | undefined;
  /**
   * 这一条的头像路径（宿主 `SummonListing.avatar`）。**相对谁由 `workspaceId` 定**：
   * 缺席即相对包根（`avatars/expert.png`），给了即相对那个工作区的目录
   * （`agents/avatars/<id>.png`）。
   *
   * 出的是路径不是字节：那 41 张图共 10 MB，随清单发就是每开一次选择器推十几兆。
   * 字节按需单取，见 `avatar-source.ts`。**缺席即没有**，界面退到兜底图标。
   */
  readonly avatar?: string | undefined;
  /**
   * **这一条住在哪个工作区**（用户自建的那些）。缺席＝随仓 / 随插件来的包。
   *
   * 整段理由在宿主那一栏上（`SummonListing.workspaceId`）。这里只记它的**消费点**：
   * `cardAvatarOf` 据它决定合成哪一种头像引用，而那正是界面唯一需要分清两种来源的
   * 地方——判据只在那一处，不许渗进每个渲染点。
   */
  readonly workspaceId?: string | undefined;
  /** agent 名 → 那一位的人名、职业与头像。**清单没提的那位没有这一行**，不是一行空值。 */
  readonly people?: Readonly<Record<string, RawPerson>>;
}

export interface SummonCatalog {
  readonly experts: readonly SummonCard[];
  readonly groups: readonly SummonCard[];
}

/** 没有分类的那些落这一档。**它只在真有无分类的卡时出现。** */
export const UNCATEGORIZED = '未分类';

/** 卡片上摆得下几个 tag。第四个会把网格撑得参差不齐。 */
const MAX_TAGS = 3;

export function emptySummonCatalog(): SummonCatalog {
  return { experts: [], groups: [] };
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function listOf(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [];
}

function optionalListOf(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = listOf(value);
  return items.length === 0 ? undefined : items;
}

/**
 * 成员表。**两种写法都认**：今天是一串 agent 名，而展示面落地之后它可能变成一串
 * 带人名与职业的对象。认一种的后果不是报错，是团队详情里一位都叫不出名字。
 */
function membersOf(value: unknown): {
  readonly members: readonly string[];
  readonly people: SummonCard['people'];
} {
  if (!Array.isArray(value)) {
    return { members: [], people: undefined };
  }
  const members: string[] = [];
  const people: Record<string, RawPerson> = {};
  for (const entry of value) {
    if (typeof entry === 'string') {
      members.push(entry);
      continue;
    }
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const raw = entry as Record<string, unknown>;
    const id = textOf(raw.id) ?? textOf(raw.name);
    if (id === undefined) {
      continue;
    }
    members.push(id);
    const person = personOf(raw);
    if (person !== undefined) {
      people[id] = person;
    }
  }
  return {
    members,
    people: Object.keys(people).length === 0 ? undefined : people,
  };
}

/**
 * 一位的人名、职业与角色。
 *
 * **`name` 是人名那一栏**（清单实物里成员的 `name` 就是人名，而索引这张表的键是
 * `id`），因此它与 `displayName` 是同一件事的两个写法。
 *
 * **`role` 有就以它为准**：宿主那侧（`summon.ts` 的 `SummonMemberListing`）已经按
 * 「三处点名」算出了谁是主理人，界面再拿 `lead` 字段比对一次就是第二处判定，
 * 而两份说法不一致时没有任何一处会报错。
 */
function personOf(raw: Record<string, unknown>): RawPerson | undefined {
  const displayName =
    textOf(raw.displayName) ?? (textOf(raw.id) === undefined ? undefined : textOf(raw.name));
  const profession = textOf(raw.profession);
  const expert = textOf(raw.expert);
  const role = raw.role === 'leader' || raw.role === 'member' ? raw.role : undefined;
  const avatar = textOf(raw.avatar);
  const execution = executionOf(raw.execution);
  if (
    displayName === undefined &&
    profession === undefined &&
    expert === undefined &&
    role === undefined &&
    avatar === undefined &&
    execution === undefined
  ) {
    return undefined;
  }
  return {
    ...(displayName === undefined ? {} : { displayName }),
    ...(profession === undefined ? {} : { profession }),
    ...(expert === undefined ? {} : { expert }),
    ...(role === undefined ? {} : { role }),
    ...(avatar === undefined ? {} : { avatar }),
    ...(execution === undefined ? {} : { execution }),
  };
}

function executionOf(value: unknown): SummonPersonExecution | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (raw.kind === 'topos' || raw.kind === 'a2a') {
    return { kind: raw.kind };
  }
  return raw.kind === 'local-cli' && typeof raw.provider === 'string'
    ? { kind: 'local-cli', provider: raw.provider }
    : undefined;
}

/** 后端另给一张 `people` 表时（`ExpertPackageDisplay.people` 序列化后的形状）读它。 */
function peopleTableOf(value: unknown): SummonCard['people'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const table: Record<string, RawPerson> = {};
  for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const person = personOf({ id, ...(entry as Record<string, unknown>) });
    if (person !== undefined) {
      table[id] = person;
    }
  }
  return Object.keys(table).length === 0 ? undefined : table;
}

/**
 * 一条清单 → 一张卡。**`kind` 以外层那一栏为准**，不听数据自己声明的形状；`provider` 缺席的
 * 条目召唤不了（宿主拒收），整张不画。
 */
function cardOf(raw: unknown, kind: SummonCardKind): SummonCard | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const item = raw as Record<string, unknown>;
  const id = textOf(item.id);
  const provider = textOf(item.provider);
  if (id === undefined || provider === undefined) {
    return undefined;
  }
  const { members, people } = membersOf(item.members);
  const table = peopleTableOf(item.people) ?? people;
  return {
    kind,
    provider,
    id,
    lead: textOf(item.lead) ?? '',
    members,
    ...(item.removable === true ? { removable: true as const } : {}),
    ...(textOf(item.description) === undefined ? {} : { description: textOf(item.description) }),
    ...(textOf(item.displayName) === undefined ? {} : { displayName: textOf(item.displayName) }),
    ...(textOf(item.profession) === undefined ? {} : { profession: textOf(item.profession) }),
    ...(textOf(item.displayDescription) === undefined
      ? {}
      : { displayDescription: textOf(item.displayDescription) }),
    ...(optionalListOf(item.tags) === undefined ? {} : { tags: optionalListOf(item.tags) }),
    ...(optionalListOf(item.quickPrompts) === undefined
      ? {}
      : { quickPrompts: optionalListOf(item.quickPrompts) }),
    ...(textOf(item.category) === undefined ? {} : { category: textOf(item.category) }),
    ...(textOf(item.avatar) === undefined ? {} : { avatar: textOf(item.avatar) }),
    ...(textOf(item.workspaceId) === undefined ? {} : { workspaceId: textOf(item.workspaceId) }),
    ...(table === undefined ? {} : { people: table }),
  };
}

function bucketOf(raw: unknown, kind: SummonCardKind): readonly SummonCard[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((one) => cardOf(one, kind)).filter((one): one is SummonCard => one !== undefined);
}

export function asSummonCatalog(raw: unknown): SummonCatalog {
  if (typeof raw !== 'object' || raw === null) {
    return emptySummonCatalog();
  }
  const body = raw as Record<string, unknown>;
  return {
    experts: bucketOf(body.experts, 'expert'),
    groups: bucketOf(body.groups, 'group'),
  };
}

/** 一处身份的两行字。**大字永远非空，小字空串即整行不摆。** */
export interface SummonLines {
  readonly title: string;
  readonly subtitle: string;
}

/**
 * 两行字的唯一拼法。
 *
 * **小字与大字逐字相同就没有小字**：一大一小印着同一个词时，用户读不出那是「另一栏
 * 也叫这个名字」，只会当成一次渲染事故——实测形态就是一张写着 `data-analyst
 * data-analyst` 的卡。判据放在这一层而不是各个组件里：写两遍必然有一处漏改，
 * 而漏掉的那一处不报错，只是继续把同一个词印两遍。
 */
function twoLines(title: string, subtitle: string | undefined): SummonLines {
  const second = subtitle ?? '';
  return { title, subtitle: second === title ? '' : second };
}

/**
 * 卡片上那两行字：**大字 `displayName`，缺席退到源里的 `name`；小字是职业**。
 *
 * 用户的原话：「界面上应该展示 `displayName`、`displayDescription` 中的 zh，没有这个
 * 字段再降级展示：`name`、`description`」。**退的是 `name` 而不是主 agent 名**——
 * `expert.json` 的 `name` 就是包 id（`summon.ts` 头注释那张表），落到这一层是
 * `card.id`；`card.lead` 是清单里的 `agentName`，两者在 `data-analysis` 这样的包里
 * 根本不是同一个词，退错了摆在卡上的就是另一个标识。
 *
 * **职业不再参与大字**：它此前是大字，于是没写职业的包退到 agent 名、写了职业又没写
 * 人名的包在卡上只有职业——同一格里两种语义，用户读不出这一行说的到底是谁。
 */
export function summonLinesOf(card: SummonCard): SummonLines {
  return twoLines(card.displayName ?? card.id, card.profession);
}

/** 团队名单里一行的两行字，与卡片同一条：人名缺席退到 agent 名，职业摆第二行。 */
export function memberLinesOf(person: SummonPerson): SummonLines {
  return twoLines(person.displayName ?? person.id, person.profession);
}

/** 给用户看的那一句。缺席时退到模型面那一份（D1），**不显示「未提供简介」**。 */
export function summonBlurbOf(card: SummonCard): string {
  return card.displayDescription ?? card.description ?? '';
}

export function summonTagsOf(card: SummonCard): readonly string[] {
  return (card.tags ?? []).slice(0, MAX_TAGS);
}

export interface SummonCategory {
  readonly id: string;
  readonly count: number;
}

/**
 * 分类档位。**按第一次出现的顺序**，兜底档恒在最后。
 *
 * 排序不按数量：数量会随着装了什么插件而变，于是同一个人两次打开目录页看到的
 * 页签顺序不一样——而页签是靠位置记住的。
 */
export function categoriesOf(cards: readonly SummonCard[]): readonly SummonCategory[] {
  const counts = new Map<string, number>();
  let loose = 0;
  for (const card of cards) {
    if (card.category === undefined) {
      loose += 1;
      continue;
    }
    counts.set(card.category, (counts.get(card.category) ?? 0) + 1);
  }
  const named = [...counts].map(([id, count]) => ({ id, count }));
  return loose === 0 ? named : [...named, { id: UNCATEGORIZED, count: loose }];
}

export function cardsInCategory(
  cards: readonly SummonCard[],
  category: string,
): readonly SummonCard[] {
  if (category === UNCATEGORIZED) {
    return cards.filter((one) => one.category === undefined);
  }
  return cards.filter((one) => one.category === category);
}

/**
 * 团队成员名单：**主理人在最前并被标出来**，其余按清单顺序。
 *
 * 主理人不在 `members` 里时也要出现——他是被召唤之后说话的那一位，名单上没有他
 * 的话，用户会以为这个团里没人负责。
 *
 * **谁是主理人以宿主给的 `role` 为准**（`SummonMemberListing.role`），它没给时才退回
 * 与 `lead` 比对。反过来（永远自己比对）等于在界面上再答一遍同一个问题，而两份说法
 * 不一致时没有任何一处会报错。
 */
export function rosterOf(card: SummonCard): readonly SummonPerson[] {
  const lead = card.lead;
  const rest = card.members.filter((one) => one !== lead);
  const ids = lead === '' ? rest : [lead, ...rest];
  return ids.map((id) => {
    const person = card.people?.[id];
    return {
      id,
      lead: person?.role === undefined ? id === lead : person.role === 'leader',
      ...(person?.displayName === undefined ? {} : { displayName: person.displayName }),
      ...(person?.expert === undefined ? {} : { expert: person.expert }),
      ...(person?.profession === undefined ? {} : { profession: person.profession }),
      ...(person?.avatar === undefined ? {} : { avatar: { id: card.id, path: person.avatar } }),
      ...(person?.execution === undefined ? {} : { execution: person.execution }),
    };
  });
}

/**
 * 这张卡搭不搭这根针。**职业、人名、一句话、标识、tag 都算**——只搜标识的话，
 * 用户得先知道标识才找得到，而目录页正是他用来「还不知道有谁」的那一页。
 */
export function summonMatches(card: SummonCard, needle: string): boolean {
  const trimmed = needle.trim().toLowerCase();
  if (trimmed === '') {
    return true;
  }
  const lines = summonLinesOf(card);
  const haystack = [
    card.id,
    card.lead,
    lines.title,
    card.profession ?? '',
    summonBlurbOf(card),
    ...(card.tags ?? []),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(trimmed);
}

/** 两个引用指的是不是同一位。 */
export function sameSummon(left: SummonRef | null, right: SummonRef | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return left.provider === right.provider && left.id === right.id;
}

/** 这张卡的召唤引用（召唤 / 取消 / 删除都原样回传这两栏）。 */
export function summonRefOfCard(card: Pick<SummonCard, 'provider' | 'id'>): SummonRef {
  return { provider: card.provider, id: card.id };
}

/** 引用指到的那张卡，且它是「一组」；不是一组或找不到即 `undefined`。 */
export function summonedGroupOf(
  catalog: SummonCatalog,
  ref: SummonRef | null | undefined,
): SummonCard | undefined {
  const card = cardOfRef(catalog, ref ?? null);
  return card?.kind === 'group' ? card : undefined;
}

/** 引用指到的那张卡（两栏一起找）。 */
export function cardOfRef(catalog: SummonCatalog, ref: SummonRef | null): SummonCard | undefined {
  return ref === null
    ? undefined
    : [...catalog.experts, ...catalog.groups].find((card) =>
        sameSummon(summonRefOfCard(card), ref),
      );
}

/**
 * **工作区那一路的头像引用，在 `AvatarRef.id` 上的写法。**
 *
 * `AvatarRef` 只有 `{ id, path }` 两格，而 `id` 的语义是「包 id」——自建那一路根本
 * 没有包。这里给它一个**带前缀的命名空间**，而不是塞一个空串：
 *
 *  - 空串会与「忘了填」同形，而那一种取不到图时退回兜底图标，一个字都不报；
 *  - `AvatarRef` 同时是**缓存键**（`avatarKeyOf` 是 `<id>/<path>`）。把工作区 id
 *    编进去，两个工作区里各有一份 `agents/avatars/reviewer.png` 时才不会互相顶掉
 *    ——那一种的现象是切完工作区看到上一个工作区那张脸。
 *
 * 冒号不会与包 id 撞：包 id 是目录名，逐段过 `isSafePathSegment`。
 */
const WORKSPACE_AVATAR_PREFIX = 'workspace:';

/**
 * 这一条头像引用指的是哪个工作区；不是工作区那一路时回 `undefined`。
 *
 * **取字节那一侧（`avatar-source.ts`）唯一的判据**：D3 定下 `summon.avatar` 按
 * 「给没给 `id`」分叉，于是界面得在发请求前答出这一问。判据与合成写在同一个文件里
 * ——分在两处的话，改了前缀而另一处没跟上不会报错，只会让所有自建头像取不到。
 */
/**
 * 丢掉这个工作区里那几张头像的缓存。**上传之后必须调它**，否则覆盖一张同格式的图
 * 之后目录卡上还是旧的（键是 `<id>/<path>`，路径没变、键就没变）。
 *
 * **出口开在这里而不是 `avatar-source`**：`workspace:` 这条前缀是本文件的规则，
 * 让调用方自己去拼等于把那条规则抄到第二处——本批为此专门撤过一次别处的合成。
 */
export function forgetWorkspaceAvatars(workspaceId: string): void {
  forgetAvatarsWithPrefix(`${WORKSPACE_AVATAR_PREFIX}${workspaceId}/`);
}

export function avatarWorkspaceOf(ref: AvatarRef): string | undefined {
  return ref.id.startsWith(WORKSPACE_AVATAR_PREFIX)
    ? ref.id.slice(WORKSPACE_AVATAR_PREFIX.length)
    : undefined;
}

/**
 * 这张卡自己的头像引用。**没声明就是没有**，界面据此退到兜底图标。
 *
 * 与 `rosterOf` 那一份同一条纪律：引用只在这一层合成，渲染点不拼。**两种来源的
 * 差别也只在这一层**（`workspaceId` 给没给）——让每个渲染点各判一次"这是随仓的
 * 还是自建的"，漏判的那一处不报错，只是永远画兜底图标。
 */
export function cardAvatarOf(card: SummonCard): AvatarRef | undefined {
  if (card.avatar === undefined) {
    return undefined;
  }
  const id =
    card.workspaceId === undefined ? card.id : `${WORKSPACE_AVATAR_PREFIX}${card.workspaceId}`;
  return { id, path: card.avatar };
}

/**
 * agent 名 → 那一位的头像引用，**横跨整份目录**。
 *
 * 运行期那三处（转录里的子代理行、团队成员行、活动面板）手里只有一个专家名——
 * 它来自事件（`GuiRow.expert`），既没有包 id 也没有路径。这张表是那三处唯一的落点。
 *
 * **专家名在整份目录里当作全局唯一**，这与运行时的事实一致：`expertDefinitionsOf`
 * 把所有包的 agent 并进同一个命名空间，派发工具的 `expert` 认的就是那个名字。
 * 撞名时先出现的赢——与那一侧的行为对齐，而不是在这里另发明一条规则。
 */
export function avatarsByAgentOf(catalog: SummonCatalog): ReadonlyMap<string, AvatarRef> {
  const table = new Map<string, AvatarRef>();
  for (const card of [...catalog.experts, ...catalog.groups]) {
    for (const person of rosterOf(card)) {
      if (person.avatar !== undefined && !table.has(person.id)) {
        table.set(person.id, person.avatar);
      }
    }
    /*
     * 单专家包的名册是空的（一位专家没有成员），它的头像挂在包级那一栏上，
     * 而它被派出去时用的名字就是 `lead`。少了这一行，随仓那 18 个单专家一个都没有脸。
     */
    const own = cardAvatarOf(card);
    if (own !== undefined && card.lead !== '' && !table.has(card.lead)) {
      table.set(card.lead, own);
    }
  }
  return table;
}
