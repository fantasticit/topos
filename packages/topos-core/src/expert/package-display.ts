/**
 * 专家包清单的**展示面**：`displayName` / `profession` / `displayDescription` /
 * `category` / `tags` / `quickPrompts`，以及 `members[]` 里那几位的人名与职业。
 *
 * ## 为什么这一半要产出，而它此前不产出
 *
 * `package.ts` 原来的裁决是「展示面一个都不产出，真相源是 `ExpertConfig` 那七栏」。
 * 那句话对**单专家**成立——每一位成员都会被 `expertPackageSource` 序列化成一份
 * `ExpertConfig`，回退链在 `display.ts` 那一份，收第二份就是第二个真相源。
 *
 * **对专家团不成立。** 一个团队没有 `ExpertConfig`：它的团名、给用户看的那句话、
 * 以及「这个团里那位叫什么、干什么」此前住在 `TEAM.md` 的 frontmatter 与
 * `[人名: 析客] [职业: 需求分析师]` 里。`TEAM.md` 退役之后，清单是这些字段**唯一**
 * 还可能的落点。不产出的后果不是"少一个字段"，是团队详情里一位都叫不出名字。
 *
 * **`profession` 与 `quickPrompts` 是第二次放宽**（`tasks.md` 已知口子 ⑦）。它们此前
 * 以「那是第 9 步目录页才有的位置」为由留在闸集里不产出，而目录页正是眼下要做的
 * 那件事：一份清单里躺着「像素君 / UI设计师 / 试试这样问我」，**今天没有任何一处
 * 代码读得到它们**，卡片上于是一个字都摆不出来。
 *
 * ## 仍然不产出的那几个，逐条说明理由
 *
 * | 键 | 不产出的理由 |
 * | --- | --- |
 * | `defaultInitPrompt` | 实物里它**逐字等于 `quickPrompts[0]`**。收下它就是同一句话的第二个真相源，而两份不一致时没有任何一处会报错 |
 * | `members[].role` | 谁是主理人由 `teamInfo` 三处点名回答。在这里再答一遍就是第二个真相源，而两份说法不一致时没有任何一处会报错 |
 *
 * ## `avatar` 是第三次放宽，因为原来那条理由的前提已经不成立
 *
 * 这里曾写着「头像一张都没进仓（实测：`packages/topos-experts/assets` 下零个图片
 * 文件）。产出它就是产出一条取不到的路径」。**那句话今天是假的**：盘上有 41 张头像
 * （`avatars/expert.png` / `avatars/team.png` / `avatars/<成员名>.png`），而
 * 「取不到」正是因为没有任何一处代码读得到这一栏——理由与现象互为因果，谁都不动它。
 *
 * 产出的是**相对包根的那条路径**，不是字节、也不是 URL。这一层不认识文件系统
 * （`parseExpertPackage` 收的是一份文本），把它变成可显示的东西是宿主那一跳的事。
 * 路径过 `normalizeRelativePath`：一条 `../../../etc/passwd` 在这里就得死，
 * 而不是等到宿主按它去读盘——两套「哪些写法算越界」的判定必然漂移。
 *
 * ## 双语对象走 `localized.ts` 那一条降级，不在这里另写
 *
 * 实物里这些字段**全是 `{en, zh}` 对象**（`third/` 逐字照抄进来的那 15 份）。
 * 降级次序（zh → en → 声明顺序第一个非空）是一条裁决，它只该有一处实现。
 */
import { localizedListOf, localizedTextOf } from './localized.js';
import { normalizeRelativePath } from './package-paths.js';
import { ExpertError } from './types.js';

/**
 * 清单里某一位在界面上叫什么。**三栏都可选**——回退链（人名回退到职业、职业回退到
 * 成员名）在消费方那一份（`@topos/plugin-team` 的 `display.ts`），这里只报事实。
 */
export interface ExpertPackagePerson {
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
  /** 这一位的头像，**相对包根**。没写就缺席，界面据此退到兜底图标。 */
  readonly avatar?: string | undefined;
}

/** 包级那六栏 + 每一位那两栏。全可选，`people` 缺席即空表。 */
export interface ExpertPackageDisplay {
  readonly displayName?: string | undefined;
  /**
   * 这个包在目录卡上的职业（「UI设计师」「产品战略与管理」）。
   *
   * **与 `members[].profession` 不是同一栏**：那一栏说的是「团里这一位干什么」，
   * 这一栏说的是「这个包整体干什么」。一个团队两栏都有值且值不同
   * （`product-strategy-team` 是「产品战略与管理」，它的主理人是「产品舵手」）。
   */
  readonly profession?: string | undefined;
  readonly displayDescription?: string | undefined;
  readonly category?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  /** 「试试这样问我」：点一下就发的开场白，与 `ExpertConfig.quickPrompts` 同一栏。 */
  readonly quickPrompts?: readonly string[] | undefined;
  /**
   * 这个包在目录卡上的头像，**相对包根**（`avatars/expert.png` / `avatars/team.png`）。
   *
   * 出的是路径不是字节：本层收的是一份文本，不认识文件系统。缺席即没有，
   * 界面退到兜底图标——**不许在这里编一条约定路径**：一个"猜"出来的
   * `avatars/expert.png` 在没有那个文件的包上会变成一张永远加载不出来的图，
   * 而"没写头像"与"写了但文件丢了"从此分不开。
   */
  readonly avatar?: string | undefined;
  /** agent 名 → 那一位的人名、职业与头像。**清单没提的那位没有这一行**，不是一行空值。 */
  readonly people: ReadonlyMap<string, ExpertPackagePerson>;
}

function invalid(message: string): ExpertError {
  return new ExpertError('expert-invalid', message);
}

/**
 * `category` 与 `categoryId` 是同一件事的两个写法（实物里用的是后者）。
 *
 * **两个都写且不一样时抛**：静默挑一个赢，等于把「这个包归到哪一类」这个决定
 * 写进代码里，而任何配置都看不出来。
 */
function categoryOf(raw: Record<string, unknown>, source: string): string | undefined {
  const named = localizedTextOf(raw.category, `专家包清单 ${source} 的 category`);
  const id = localizedTextOf(raw.categoryId, `专家包清单 ${source} 的 categoryId`);
  if (named !== undefined && id !== undefined && named !== id) {
    throw invalid(
      `专家包清单 ${source} 的 category（${named}）与 categoryId（${id}）说的不是同一类；` +
        '两个写法只该有一个答案',
    );
  }
  return named ?? id;
}

/** `members[]` 里的一项 → 那一位的展示面。**`id` 必填**，它是索引这张表的键。 */
function personOf(
  entry: unknown,
  index: number,
  source: string,
): readonly [string, ExpertPackagePerson] {
  const label = `专家包清单 ${source} 的 members 第 ${index + 1} 项`;
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    throw invalid(`${label} 不是一个对象，收到：${JSON.stringify(entry)}`);
  }
  const raw = entry as Record<string, unknown>;
  const id = localizedTextOf(raw.id, `${label} 的 id`);
  if (id === undefined) {
    // 没有 id 的那一行说的是谁？没人答得出，而它在名单上会占一行。
    throw invalid(`${label} 缺少 id；它是这一位在 agents/ 里的那个名字，也是索引这张表的键`);
  }
  const displayName = localizedTextOf(raw.name, `${label} 的 name`);
  const profession = localizedTextOf(raw.profession, `${label} 的 profession`);
  const avatar = avatarOf(raw.avatar, `${label} 的 avatar`, source);
  return [
    id,
    Object.freeze({
      ...(displayName === undefined ? {} : { displayName }),
      ...(profession === undefined ? {} : { profession }),
      ...(avatar === undefined ? {} : { avatar }),
    }),
  ];
}

/**
 * 一条头像路径 → 归一化的相对路径。**缺席即没有，写了就必须落在包根之内。**
 *
 * 不是字符串（实物里没有 `{en, zh}` 形态的头像，也不该有：一张图不分语言）就抛。
 * 静默丢掉的话，一个把 `avatar` 写成对象的包会「没有头像」，而作者看着自己写的那一行
 * 找不出原因。
 */
function avatarOf(value: unknown, what: string, source: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw invalid(`专家包清单 ${source} 的${what}必须是一条相对包根的路径字符串`);
  }
  return normalizeRelativePath(value, what, source);
}

/**
 * `members[]` → 一张按 agent 名索引的表。**缺席即空表**，不是 `undefined`：
 * 空表让调用方少一条 `?.`，而那条 `?.` 迟早有一处忘了写。
 */
function peopleOf(
  raw: Record<string, unknown>,
  source: string,
): ReadonlyMap<string, ExpertPackagePerson> {
  const declared = raw.members;
  if (declared === undefined || declared === null) {
    return Object.freeze(new Map());
  }
  if (!Array.isArray(declared)) {
    throw invalid(
      `专家包清单 ${source} 的 members 必须是一张表，收到：${JSON.stringify(declared)}`,
    );
  }
  const people = new Map<string, ExpertPackagePerson>();
  declared.forEach((entry, index) => {
    const [id, person] = personOf(entry, index, source);
    if (people.has(id)) {
      // 「这一位叫什么」不能有两个答案，而取到哪一份会由数组顺序决定。
      throw invalid(`专家包清单 ${source} 的 members 里 ${id} 出现了两次；哪一份算数没人答得出`);
    }
    people.set(id, person);
  });
  return Object.freeze(people);
}

/** 读出一份清单的展示面。**读不出来就抛**，与本层其余解析器同一条。 */
export function expertPackageDisplayOf(
  raw: Record<string, unknown>,
  source: string,
): ExpertPackageDisplay {
  const displayName = localizedTextOf(raw.displayName, `专家包清单 ${source} 的 displayName`);
  const profession = localizedTextOf(raw.profession, `专家包清单 ${source} 的 profession`);
  const displayDescription = localizedTextOf(
    raw.displayDescription,
    `专家包清单 ${source} 的 displayDescription`,
  );
  const category = categoryOf(raw, source);
  const tags = localizedListOf(raw.tags, `专家包清单 ${source} 的 tags`);
  const quickPrompts = localizedListOf(raw.quickPrompts, `专家包清单 ${source} 的 quickPrompts`);
  const avatar = avatarOf(raw.avatar, ' avatar ', source);
  return Object.freeze({
    people: peopleOf(raw, source),
    ...(avatar === undefined ? {} : { avatar }),
    ...(displayName === undefined ? {} : { displayName }),
    ...(profession === undefined ? {} : { profession }),
    ...(displayDescription === undefined ? {} : { displayDescription }),
    ...(category === undefined ? {} : { category }),
    ...(tags === undefined ? {} : { tags }),
    ...(quickPrompts === undefined ? {} : { quickPrompts }),
  });
}
