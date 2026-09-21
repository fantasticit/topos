/**
 * `TEAM.md` 的**文法常量**，解析与序列化共用这一份。
 *
 * 从 `parse.ts` 抽出来，不是为了整洁：`team_create` 要把一份阵容写回同样的格式，
 * 而两边各写一份键名与标题，改一个字就会出现「写得出、读不回」的配置——
 * 那种失败发生在用户召集团队的时候，现场早就不在了。
 *
 * **共用常量本身不是保证**。语义照样能漂（序列化多写一个空行、解析时被吃掉），
 * 真正的保证是 `test/team/serialize.test.ts` 那条往返用例。这个文件只是让两边
 * 至少在字面上同源。
 *
 * `parse.ts` 仍然把这三个名字**原样再导出一次**：它们是它公开表面的一部分，
 * 而那张表被一条审计用例逐字钉着（`test/team/parse.test.ts`）。
 */

/** frontmatter 里认得的键。**闭集**：写别的键就报错，拼错一个字不能等于丢一个字段。 */
export const TEAM_FRONTMATTER_KEYS = [
  'name',
  'description',
  'leader',
  'skills',
  'workflows',
  /*
   * 展示面（`topos-expert-market` D1 / 第 7 步）。**全是可选的、全有回退**
   * （回退唯一定义在 `display.ts`）：仓里已有三份内置 `TEAM.md`，一次要求全部重写
   * 等于把这条改动卡在文案上。
   *
   * `description` 与专家那侧同一条裁决——**它是模型面**（团队清单，模型据它选团），
   * 一个字不改；给用户看的是 `displayDescription`。
   */
  'displayName',
  'displayDescription',
  'avatar',
  'tags',
  /*
   * 「试试这样问我」那几句。**与专家那一侧同一栏**（`ExpertConfig.quickPrompts`）：
   * 点一下就填进输入框并召唤的开场白。此前团队这一侧表达不出来，于是同一张目录页上
   * 专家卡有开场白、团队卡永远没有，而没有任何一处说得出为什么。
   *
   * 形态**照 `tags`**：逗号分隔的文本表，不进路径因此不走 `assertName`
   * （开场白里带空格与标点是正常的）。另起一种形态（换个分隔符、或允许多行）
   * 只会让这份 frontmatter 里出现两套读法。
   */
  'quickPrompts',
  'category',
] as const;

/** 正文里认得的章节。**闭集**：出现别的标题就报错，而不是把用户写的东西丢掉。 */
export const TEAM_SECTIONS = ['团章', '成员'] as const;

/** 成员行上认得的**光标记**（不带值）。目前只有一个，但仍走闭集校验——拼错必须报出来。 */
export const TEAM_MEMBER_MARKERS = ['可写'] as const;

/**
 * 成员行上认得的**带值属性**（`[人名: 小满]`），即那位成员的展示面。
 *
 * 与光标记共用同一副方括号，是因为它们在词法上本来就是同一件事——另造一副括号
 * 会让 `- 定位: debugger [可写] (小满)` 这种半新半旧的写法出现，而两副括号的
 * 转义规则迟早各走各的。**闭集同样成立**：`[人名]` 拼成 `[姓名]` 必须报出来，
 * 静默丢掉的后果是名单上那一位没有人名，而没有任何地方会说为什么。
 *
 * **没有「是不是主理人」这一项**：那由 frontmatter 的 `leader` 决定，
 * 在成员行上再写一遍就等于给同一件事开了两个入口，而两个入口迟早打架。
 */
export const TEAM_MEMBER_ATTRS = ['人名', '职业', '头像'] as const;

/** 带值属性的分隔符：`[键: 值]`。与成员行本身的冒号同形，但它在方括号里。 */
export const TEAM_MEMBER_ATTR_SEPARATOR = ': ';

/** 名字表的分隔符（`skills` / `workflows` / `tags`）。 */
export const TEAM_NAME_SEPARATOR = ', ';

/** 二级标题行。序列化要拿它判"这段正文会不会被当成新章节"。 */
export const TEAM_HEADING = /^##[ \t]+\S/;

/** 任意级别的标题行：井号数 + 标题正文。 */
const ANY_HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*$/;

export interface TeamHeading {
  /** 井号的个数。**只有 2 是章节**，其余都是正文里的普通标题。 */
  readonly level: number;
  readonly title: string;
}

/**
 * 认一行标题（任意级别）。
 *
 * 解析与序列化都要它，且**必须是同一份**：解析那一侧要在「井号数不对」时说得出
 * 「章节标题只认二级」——此前它把 `### 团章` 报成「游离在章节之外的文字」，那句话里
 * 没有任何线索指向井号的数量，模型据它改只会把标题删掉再撞一次（用户实测撞到的正是
 * 这一条）。序列化那一侧则要拒掉团章里与章节同名的标题：`### 成员` 写出去之后，
 * 解析那一侧只会把它报成级别写错，于是配置召集不了。
 */
export function teamHeadingOf(line: string): TeamHeading | undefined {
  const matched = ANY_HEADING.exec(line.trim());
  if (matched === null) {
    return undefined;
  }
  return { level: (matched[1] as string).length, title: matched[2] as string };
}

/** 这个标题正文是不是一个章节名。**只看正文**，级别由调用方判。 */
export function isTeamSectionTitle(title: string): boolean {
  return (TEAM_SECTIONS as readonly string[]).includes(title);
}
