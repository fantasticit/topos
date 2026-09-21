/**
 * `TeamConfig` → 一份 `TEAM.md` 的文本。`parse.ts` 的反方向。
 *
 * ## 为什么它现在存在，以及 P7 那条裁决怎么处置
 *
 * P7 写着「专家团：**配置，不是临时组队**。模型不能在运行时叫几个人来帮忙——那样
 * 每次组出来的阵容都不一样，事后没人答得出上次是谁干的」。这条裁决的理由一个字都没变。
 *
 * 变的只是**谁写这份文本**。`team_create` 让模型也能写一份阵容，但它写出去的是一份
 * 落在工作区里的 `TEAM.md`：可版本化、可 diff、可审计，与人手写的那份没有任何区别。
 * 而产出 `TeamConfig` 的入口**仍然只有 `parseTeamConfig(text)` 一条**——那三条审计
 * 用例因此原样留在 `parse.test.ts` 里，本模块也刻意不住在 `parse.ts` 内。
 *
 * ## 表达不出来的当场拒
 *
 * 这个文法有它表达不了的东西：团章里的 `## 标题` 与一个新章节在词法上是同一件事；
 * 成员名里的 `:` 与成员行的分隔符是同一件事；描述里的换行会把 frontmatter 劈成两个键。
 *
 * 写出去再让解析器报错是最坏的选择：用户看到的是"我建的团队召集不了"，而现场
 * （谁写的、写了什么）早就不在了。因此这里**当场拒绝**，与 `exec/backends/windows-acl.ts`
 * 拒绝表达不出的额外可写根同一条规矩——不许假装表达了。
 *
 * 唯一的**归一**是团章首尾的空白：解析那一侧本来就 `trim()`，这里跟着 trim，
 * 于是往返仍然成立。归一与拒绝的界线是"这件事解析方有没有明确口径"。
 */
import { isSafePathSegment } from '@topos/core';

import {
  TEAM_MEMBER_ATTR_SEPARATOR,
  TEAM_NAME_SEPARATOR,
  TEAM_SECTIONS,
  isTeamSectionTitle,
  teamHeadingOf,
} from './grammar.js';
import { TeamError, type TeamConfig, type TeamMember } from './types.js';

function invalid(message: string): TeamError {
  return new TeamError('team-invalid', message);
}

/** frontmatter 是一行一个键：值里出现换行会把它劈成两个键，而多出来的那个是攻击面。 */
function assertSingleLine(value: string, label: string): string {
  if (value.trim() === '') {
    throw invalid(`${label} 是空的；解析那一侧会拒它，这里先拒`);
  }
  if (/[\r\n]/.test(value)) {
    throw invalid(`${label} 里有换行，而 frontmatter 一行只放一个键：${JSON.stringify(value)}`);
  }
  return value.trim();
}

/** 会被拼进路径的名字（专家 / 技能 / 流程 / 团队本身）走与解析同一份校验。 */
function assertName(value: string, label: string): string {
  if (!isSafePathSegment(value)) {
    throw invalid(`${label} 不是合法的名字：${JSON.stringify(value)}；不得含路径分隔符或首尾空白`);
  }
  return value;
}

/** 成员名不进路径，但它要落在 `- 名字: 专家 [标记]` 这一行里，分隔符与标记不能出现在里面。 */
function assertMemberName(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') {
    throw invalid('有一个没有名字的成员');
  }
  if (/[:[\]]/.test(trimmed) || /[\r\n]/.test(trimmed)) {
    throw invalid(
      `成员名 ${JSON.stringify(value)} 里有冒号、方括号或换行——那正是成员行的分隔符与标记`,
    );
  }
  return trimmed;
}

function nameListLine(key: string, values: readonly string[] | undefined): readonly string[] {
  if (values === undefined) {
    return [];
  }
  if (values.length === 0) {
    // 「没写」与「写了空表」在解析那一侧是两件事，后者直接被拒。这里不替它选一个。
    throw invalid(`${key} 是一张空表；不要就整个字段不给，而不是给一张空的`);
  }
  return [
    `${key}: ${values.map((value) => assertName(value, `${key} 里的名字`)).join(TEAM_NAME_SEPARATOR)}`,
  ];
}

/**
 * 团章正文。**先 trim 再查**：解析那一侧取的就是 trim 过的那一份，
 * 因此首尾空白是归一、内部的 `##` 才是拒绝。
 */
/**
 * 团章里这一行为什么写不出去。**返回下一步该怎么改**，不只是"不行"。
 *
 * 两种拒绝，改法完全不同，因此不能合成一句：
 *
 *  - **与章节同名**（`## 团章` / `### 成员`）：模型最常见的写法就是把章节标题连着
 *    正文一起塞进 charter。此时正确的下一步是**把这一行删掉**——标题由本模块自己写。
 *    照旧那句「改用三级标题」去改，得到的是一份 `## 团章` 里套着 `### 团章` 的怪文件，
 *    级别不对的那种还会被解析那一侧直接拒掉。
 *  - **普通的二级标题**（`## 达成标准`）：它与一个新章节在词法上是同一件事，
 *    降一级就好。
 */
function charterRejection(config: TeamConfig, line: string): string | undefined {
  const heading = teamHeadingOf(line);
  if (heading === undefined) {
    return undefined;
  }
  if (isTeamSectionTitle(heading.title)) {
    return (
      `团队 ${config.name} 的团章里有一行「${line.trim()}」，而「${heading.title}」是配置的章节名——` +
      `把它删掉：章节标题由配置自己写，团章只要正文`
    );
  }
  return heading.level === 2
    ? `团队 ${config.name} 的团章里有二级标题（${line.trim()}）——它与一个新章节在词法上是同一件事，` +
        `写出去就读不回来了。改用三级标题或去掉井号。`
    : undefined;
}

function charterOf(config: TeamConfig): string {
  const charter = config.charter.trim();
  if (charter === '') {
    throw invalid(`团队 ${config.name} 的团章是空的；它是全团唯一的共享真相，不能缺`);
  }
  for (const line of charter.split(/\r?\n/)) {
    const rejection = charterRejection(config, line);
    if (rejection !== undefined) {
      throw invalid(rejection);
    }
  }
  return charter;
}

/**
 * 一行 frontmatter 展示面文本。**缺席就整行不写**：写一个空值出去，解析那一侧会
 * 当场拒（「声明了 X 却没给值」），于是写得出去读不回来。
 *
 * 值里不许有换行（frontmatter 一行一个键），也不许有 `:` 之外的意外——
 * 那由 `assertSingleLine` 一处判，与 `description` 走的是同一条。
 */
function displayLine(key: string, value: string | undefined, name: string): readonly string[] {
  if (value === undefined) {
    return [];
  }
  return [`${key}: ${assertSingleLine(value, `团队 ${name} 的 ${key}`)}`];
}

/**
 * 逗号分隔的文本表（`tags`）。**逗号是分隔符**，标签里出现它就写不出去了——
 * 写出去的结果是一条标签被劈成两条，而两条都是半截话。
 */
function textListLine(key: string, values: readonly string[] | undefined, name: string): string[] {
  if (values === undefined) {
    return [];
  }
  if (values.length === 0) {
    throw invalid(`团队 ${name} 的 ${key} 是一张空表；不要就整个字段不给，而不是给一张空的`);
  }
  for (const value of values) {
    assertSingleLine(value, `团队 ${name} 的 ${key} 里的一项`);
    if (value.includes(',')) {
      throw invalid(
        `团队 ${name} 的 ${key} 里有一项带逗号（${JSON.stringify(value)}）——逗号是这张表的分隔符，` +
          `写出去会被劈成两条`,
      );
    }
  }
  return [`${key}: ${values.join(TEAM_NAME_SEPARATOR)}`];
}

/**
 * 一位成员的展示面，写成成员行末尾的带值属性。
 *
 * **方括号与冒号在这里是文法**：人名里带 `]` 会把这一行提前截断，写出去之后解析
 * 那一侧读到的是半个名字外加一段游离的文字。与成员名那一侧同一条规矩——表达不出来
 * 的当场拒，不许假装表达了。
 */
function memberAttrs(member: TeamMember, team: string): string {
  const pairs: readonly (readonly [string, string | undefined])[] = [
    ['人名', member.displayName],
    ['职业', member.profession],
    ['头像', member.avatar],
  ];
  return pairs
    .filter((pair): pair is readonly [string, string] => pair[1] !== undefined)
    .map(([key, value]) => {
      const trimmed = value.trim();
      if (trimmed === '' || /[[\]\r\n]/.test(trimmed)) {
        throw invalid(
          `团队 ${team} 的成员 ${member.name} 的${key} ${JSON.stringify(value)} 写不出去：` +
            `它是空的，或带了方括号 / 换行——而那正是成员行属性的分隔符`,
        );
      }
      return ` [${key}${TEAM_MEMBER_ATTR_SEPARATOR}${trimmed}]`;
    })
    .join('');
}

function memberLines(config: TeamConfig): readonly string[] {
  if (config.members.length === 0) {
    throw invalid(`团队 ${config.name} 一个成员都没有；那不是一个团队`);
  }
  const seen = new Set<string>();
  return config.members.map((member) => {
    const name = assertMemberName(member.name);
    if (seen.has(name)) {
      // 重名成员会让"指派给谁"永远有两个答案，而编排权正是按成员名判的。
      throw invalid(`团队 ${config.name} 的成员名 ${name} 重复了；团内成员名必须唯一`);
    }
    seen.add(name);
    const expert = assertName(member.expert, `团队 ${config.name} 的成员 ${name} 引用的专家名`);
    // 光标记排在带值属性**之前**：`[可写]` 是权限，一眼要看得见；展示面排在后面
    // 与它的分量一致（缺了只是卡片素一点，缺了写权限是干不了活）。
    const writable = member.writable === true ? ' [可写]' : '';
    return `- ${name}: ${expert}${writable}${memberAttrs(member, config.name)}`;
  });
}

/**
 * 把一份团队配置写成 `TEAM.md`。
 *
 * 写得出去的，`parseTeamConfig` 一定读得回来（`test/team/serialize.test.ts` 的往返用例）；
 * 读不回来的，这里抛 `team-invalid` 而不是产出一份坏文件。
 */
export function serializeTeamConfig(config: TeamConfig): string {
  const name = assertName(assertSingleLine(config.name, '团队名'), '团队名');
  const description = assertSingleLine(config.description, `团队 ${name} 的描述`);
  const leader = assertName(
    assertSingleLine(config.leader, `团队 ${name} 的团长`),
    `团队 ${name} 的团长`,
  );
  const [charterTitle, membersTitle] = TEAM_SECTIONS;

  return [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    `leader: ${leader}`,
    ...nameListLine('skills', config.skills),
    ...nameListLine('workflows', config.workflows),
    // 展示面排在运行时判据之后：frontmatter 的顺序是人读它的顺序，
    // 「这个团是谁牵头、带哪些技能」比「卡片上叫什么」先。
    ...displayLine('displayName', config.displayName, name),
    ...displayLine('displayDescription', config.displayDescription, name),
    ...displayLine('avatar', config.avatar, name),
    ...textListLine('tags', config.tags, name),
    // 「试试这样问我」与 `tags` 同形：同一条逗号分隔，同一条空表当场拒。
    ...textListLine('quickPrompts', config.quickPrompts, name),
    ...displayLine('category', config.category, name),
    '---',
    '',
    `## ${charterTitle}`,
    '',
    charterOf(config),
    '',
    `## ${membersTitle}`,
    '',
    ...memberLines(config),
    '',
  ].join('\n');
}
