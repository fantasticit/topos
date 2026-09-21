/**
 * 团队配置的解析：一份 `TEAM.md` 的文本 → `TeamConfig`。
 *
 * 只有一条不可动摇的规则：
 *
 * > **读不出来就抛，绝不给一个兜底的团队。**
 *
 * 兜底在这里的失败形态比专家配置更糟：团队定义的是**编排权**。一份"解析失败就退回
 * 一个空团队"的分支意味着某天有人手滑改坏了 `TEAM.md`，团长与成员的界线当场消失，
 * 每个成员都能给别人派活，而日志里一行异常都没有。因此本文件里没有 try/catch 吞错，
 * 也没有任何字段的兜底值。
 *
 * 三条与兄弟模块一致的纪律：
 *
 *  1. **格式是词法的，不是自然语言的**（与 `workflow/parse.ts` 同规矩）。团长是
 *     frontmatter 里的 `leader:`，不是正文里那句"老张牵头"。
 *  2. **未知的键 / 章节 / 标记不得被静默忽略**。把 `leader` 拼成 `leadr`、把 `[可写]`
 *     拼成 `[可寫入]`，若被静默放过，丢掉的分别是团长与写权限，而没有任何地方会报错。
 *  3. **这里不填缺省**。没写 `[可写]` 就是没写，不是 `false`——"成员默认不可写"这条
 *     缺省只在实例化那一处发生，两个地方各填一次，迟早有一处填成别的值。
 *
 * **本文件不产出团队，只翻译团队。** 唯一的入口要求先给它一段用户写下的文本；
 * 运行时没有任何"新建团队"的路径，这是审计用例钉住的事（tasks 4.2）。
 */
import type { ExpertName } from '@topos/core';
import { isSafePathSegment } from '@topos/core';

import {
  TEAM_FRONTMATTER_KEYS,
  TEAM_MEMBER_ATTRS,
  TEAM_MEMBER_MARKERS,
  TEAM_SECTIONS,
  isTeamSectionTitle,
  teamHeadingOf,
} from './grammar.js';
import { TeamError, type TeamConfig, type TeamMember, type TeamName } from './types.js';

/*
 * 三个闭集住在 `grammar.ts`，序列化那一侧（`serialize.ts`）用的是同一份——两边各写
 * 一份键名与标题，改一个字就会出现「写得出、读不回」的配置。
 *
 * **在这里原样再导出一次**：它们是本模块公开表面的一部分，而那张表被一条审计用例
 * 逐字钉着（`test/team/parse.test.ts`）。搬走它们等于悄悄改了那张表。
 */
export {
  TEAM_FRONTMATTER_KEYS,
  TEAM_MEMBER_ATTRS,
  TEAM_MEMBER_MARKERS,
  TEAM_SECTIONS,
} from './grammar.js';

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const FIELD = /^([A-Za-z][A-Za-z0-9_-]*)[ \t]*:[ \t]*(.*)$/;
const HEADING = /^##[ \t]+(.+?)[ \t]*$/;
/** `- 成员名: 专家名 [标记]…`。标记可以有多个，但每一个都要认得。 */
const MEMBER_LINE = /^-[ \t]+([^:[\]]+?)[ \t]*:[ \t]*([^\s[\]]+)((?:[ \t]*\[[^\]]*\])*)[ \t]*$/;
const MARKER = /\[([^\]]*)\]/g;

function invalid(message: string, cause?: unknown): TeamError {
  return new TeamError('team-invalid', message, cause === undefined ? undefined : { cause });
}

// ── frontmatter ───────────────────────────────────────────────────────────

function parseFields(block: string, name: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of block.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }
    const matched = FIELD.exec(trimmed);
    if (matched === null) {
      throw invalid(`团队 ${name} 的 frontmatter 解析不了这一行：${trimmed}；只支持 键: 值 形式`);
    }
    const key = matched[1] as string;
    if (!(TEAM_FRONTMATTER_KEYS as readonly string[]).includes(key)) {
      // 未知键**不忽略**：拼错的 `leadr` 若被放过，丢掉的是团长本身。
      throw invalid(
        `团队 ${name} 的 frontmatter 出现不认识的键 ${key}；只认：${TEAM_FRONTMATTER_KEYS.join(' / ')}`,
      );
    }
    if (fields.has(key)) {
      throw invalid(`团队 ${name} 的 frontmatter 里 ${key} 出现了两次；哪一份算数没人答得出`);
    }
    fields.set(key, matched[2] as string);
  }
  return fields;
}

function requiredField(fields: ReadonlyMap<string, string>, key: string, name: string): string {
  const value = fields.get(key)?.trim();
  if (value === undefined || value === '') {
    throw invalid(`团队 ${name} 的 ${key} 缺失或为空；它是这份配置的必填项`);
  }
  return value;
}

/** 逗号分隔的名字表。**键写了就必须有值**——空表与没写不是一回事。 */
function nameList(
  fields: ReadonlyMap<string, string>,
  key: string,
  name: string,
): readonly string[] | undefined {
  const raw = fields.get(key);
  if (raw === undefined) {
    return undefined;
  }
  const values = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (values.length === 0) {
    throw invalid(`团队 ${name} 声明了 ${key} 却没给任何名字；不要就整行删掉`);
  }
  for (const value of values) {
    assertName(value, `团队 ${name} 的 ${key}`);
  }
  // 去重但保留声明顺序：顺序是人写的，重复只是手滑。
  return [...new Set(values)];
}

/**
 * 一段展示面文本（`displayName` / `displayDescription` / `avatar` / `category`）。
 *
 * **写了键就必须有值**，与 `nameList` 同一条：`displayName:` 后面空着是手滑，
 * 静默当成没写，作者会以为自己填了，而卡片上是回退值，没人会告诉他这件事。
 *
 * **不过 `assertName`**：这些字段不进路径，人名里带空格与标点是正常的。
 * `avatar` 是个例外方向的问题——它进路径，但那条判定属于**真去取这个文件的那一处**
 * （宿主的资源路由已经有 `resolveWithinWorkspace`），在这里再判一次就是两套路径判定。
 */
function displayText(
  fields: ReadonlyMap<string, string>,
  key: string,
  name: string,
): string | undefined {
  const raw = fields.get(key);
  if (raw === undefined) {
    return undefined;
  }
  const value = raw.trim();
  if (value === '') {
    throw invalid(`团队 ${name} 声明了 ${key} 却没给值；不要就整行删掉`);
  }
  return value;
}

/**
 * 逗号分隔的**文本**表（`tags`）。与 `nameList` 分开的唯一理由：标签不进路径，
 * 走 `assertName` 会把「代码 审阅」这种带空格的标签当成非法名字拒掉。
 */
function textList(
  fields: ReadonlyMap<string, string>,
  key: string,
  name: string,
): readonly string[] | undefined {
  const raw = fields.get(key);
  if (raw === undefined) {
    return undefined;
  }
  const values = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (values.length === 0) {
    throw invalid(`团队 ${name} 声明了 ${key} 却没给任何值；不要就整行删掉`);
  }
  // 去重但保留声明顺序：顺序是人写的（也是卡片上的顺序），重复只是手滑。
  return [...new Set(values)];
}

/**
 * 名字要过安全片段校验。
 *
 * 专家 / 技能 / 流程的名字都会被拼进路径（`experts/<name>.json` 等），一个没被拦住的
 * `../../` 会让「按名取配置」变成「按路径读任意文件」，而团队配置可以来自插件。
 * 校验复用 `src/scope/paths.ts` 那一份实现，不在这里另写——两套路径判定必然漂移。
 */
function assertName(value: string, label: string): void {
  if (!isSafePathSegment(value)) {
    throw invalid(`${label} 不是合法的名字：${JSON.stringify(value)}；不得含路径分隔符或首尾空白`);
  }
}

// ── 正文 ──────────────────────────────────────────────────────────────────

type Sections = ReadonlyMap<string, readonly string[]>;

/**
 * 井号数不对的标题，**在它被当成正文吞掉之前拦下来**。
 *
 * 用户实测撞的就是这一条：模型写了 `### 团章`，拿回的却是「正文里有游离在任何章节
 * 之外的文字」——那句话里没有任何线索指向井号的数量，模型据它改，只会去删自己刚写下
 * 的标题，或者把整节挪个位置，然后再撞一次。更阴的是「团章写对、成员写成三级」：
 * 报出来的是「缺少 ## 成员 这一节」，而模型明明写了成员。
 *
 * **只拦两种**，其余的标题照常是正文——团章里的 `### 目标` 完全合法，
 * 序列化那一侧正是这么教模型的：
 *
 *  1. 标题正文正好是一个章节名 → 那是级别写错，不是正文；
 *  2. 它游离在任何章节之外 → 本来就要报错，只是那句话此前没提井号。
 */
function assertNotMisleveledHeading(line: string, inSection: boolean, name: string): void {
  const heading = teamHeadingOf(line);
  if (heading === undefined) {
    return;
  }
  if (isTeamSectionTitle(heading.title)) {
    throw invalid(
      `团队 ${name} 的章节标题只认二级（恰好两个井号）：这一行是「${line.trim()}」，` +
        `应当写成「## ${heading.title}」——井号数不对时它不算章节，` +
        `这一节的内容会连着标题一起落到别处`,
    );
  }
  if (!inSection) {
    throw invalid(
      `团队 ${name} 的正文里有一个游离在任何章节之外的标题：${line.trim()}；` +
        `章节标题只认二级，且只认这两节：${TEAM_SECTIONS.map((title) => `## ${title}`).join(' / ')}`,
    );
  }
}

/** 按 `## 标题` 切正文。**游离在任何章节之外的文字要报错**：那是没人会读的一段话。 */
function splitSections(body: string, name: string): Sections {
  const sections = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of body.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading === null) {
      assertNotMisleveledHeading(line, current !== null, name);
      if (current === null) {
        if (line.trim() === '') {
          continue;
        }
        throw invalid(`团队 ${name} 的正文里有游离在任何章节之外的文字：${line.trim()}`);
      }
      current.push(line);
      continue;
    }
    const title = heading[1] as string;
    if (!(TEAM_SECTIONS as readonly string[]).includes(title)) {
      throw invalid(
        `团队 ${name} 出现不认识的章节 ## ${title}；只认：${TEAM_SECTIONS.join(' / ')}——` +
          `静默丢掉等于用户写的东西没人读`,
      );
    }
    if (sections.has(title)) {
      throw invalid(`团队 ${name} 的章节 ## ${title} 出现了两次；哪一份算数没人答得出`);
    }
    current = [];
    sections.set(title, current);
  }
  return sections;
}

function requiredSection(sections: Sections, title: string, name: string): readonly string[] {
  const lines = sections.get(title);
  if (lines === undefined) {
    throw invalid(`团队 ${name} 缺少 ## ${title} 这一节`);
  }
  return lines;
}

/** 带值属性：`[人名: 小满]`。**第一个冒号分键值**，值里再有冒号照收（那是人写的字）。 */
const ATTR = /^([^:]+):([\s\S]*)$/;

type MemberExtras = Pick<TeamMember, 'writable' | 'displayName' | 'profession' | 'avatar'>;

/** 属性键 → 落在 `TeamMember` 上的哪个字段。**闭集的另一半**，两者必须同步。 */
const ATTR_FIELDS: Readonly<Record<string, 'displayName' | 'profession' | 'avatar'>> = {
  人名: 'displayName',
  头像: 'avatar',
  职业: 'profession',
};

/**
 * 一个方括号里的东西：要么是光标记（`[可写]`），要么是带值属性（`[人名: 小满]`）。
 *
 * **两者都走闭集**，理由一模一样：拼错一个字若被静默放过，丢掉的分别是写权限与
 * 那位成员的人名，而没有任何地方会报错。错误信息把两张表都摆出来——用户写
 * `[姓名: 小满]` 时，他要的下一步是"哦，叫人名"，不是"这一行不认识"。
 */
function parseMarkers(raw: string, name: string, member: string): MemberExtras {
  const extras: { -readonly [K in keyof MemberExtras]?: MemberExtras[K] } = {};
  for (const matched of raw.matchAll(MARKER)) {
    const body = (matched[1] as string).trim();
    const attr = ATTR.exec(body);
    if (attr === null) {
      assertKnownMarker(body, name, member);
      extras.writable = true;
      continue;
    }
    const field = attrFieldOf((attr[1] as string).trim(), name, member);
    const value = (attr[2] as string).trim();
    if (value === '') {
      throw invalid(`团队 ${name} 的成员 ${member} 写了 [${body}] 却没给值；不要就把它删掉`);
    }
    if (extras[field] !== undefined) {
      throw invalid(`团队 ${name} 的成员 ${member} 的 ${attr[1]} 写了两次；哪一份算数没人答得出`);
    }
    extras[field] = value;
  }
  return extras;
}

function assertKnownMarker(marker: string, name: string, member: string): void {
  if (!(TEAM_MEMBER_MARKERS as readonly string[]).includes(marker)) {
    throw invalid(
      `团队 ${name} 的成员 ${member} 带了不认识的标记 [${marker}]；只认：` +
        `${TEAM_MEMBER_MARKERS.map((known) => `[${known}]`).join(' / ')}，` +
        `以及带值的 ${TEAM_MEMBER_ATTRS.map((known) => `[${known}: …]`).join(' / ')}——` +
        `拼错一个字就会静默丢掉写权限`,
    );
  }
}

function attrFieldOf(
  key: string,
  name: string,
  member: string,
): 'displayName' | 'profession' | 'avatar' {
  const field = ATTR_FIELDS[key];
  if (field === undefined) {
    throw invalid(
      `团队 ${name} 的成员 ${member} 带了不认识的属性 [${key}: …]；只认：` +
        `${TEAM_MEMBER_ATTRS.map((known) => `[${known}: …]`).join(' / ')}`,
    );
  }
  return field;
}

function parseMembers(lines: readonly string[], name: string): readonly TeamMember[] {
  const members: TeamMember[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (line.trim() === '') {
      continue;
    }
    const matched = MEMBER_LINE.exec(line.trim());
    if (matched === null) {
      // 自然语言不产生成员——与流程的标记解析同一条纪律。
      throw invalid(
        `团队 ${name} 的成员节解析不了这一行：${line.trim()}；只支持 - 成员名: 专家名 [可写]`,
      );
    }
    const member = (matched[1] as string).trim();
    const expert = matched[2] as string;
    if (member === '') {
      throw invalid(`团队 ${name} 有一个没有名字的成员`);
    }
    if (seen.has(member)) {
      // 重名成员会让"指派给谁"永远有两个答案，而编排权正是按成员名判的。
      throw invalid(`团队 ${name} 的成员名 ${member} 重复了；团内成员名必须唯一`);
    }
    seen.add(member);
    assertName(expert, `团队 ${name} 的成员 ${member} 引用的专家名`);
    members.push(
      Object.freeze({ name: member, expert, ...parseMarkers(matched[3] ?? '', name, member) }),
    );
  }
  if (members.length === 0) {
    throw invalid(`团队 ${name} 一个成员都没有；那不是一个团队`);
  }
  return Object.freeze(members);
}

// ── 入口 ──────────────────────────────────────────────────────────────────

/**
 * 解析一份团队配置。
 *
 * `expectedName` **必填**且必须与 frontmatter 里的 `name` 一致。目录名即团队名，两者不符时
 * 报错而不是任选其一：静默以目录名为准，会让一份被复制粘贴后忘了改名的配置悄悄顶替
 * 另一个团队；静默以内容为准，则"按名字取到的东西不是这个名字的"。
 */
export function parseTeamConfig(text: string, expectedName: TeamName): TeamConfig {
  const matched = FRONTMATTER.exec(text);
  if (matched === null) {
    throw invalid(`团队 ${expectedName} 的配置缺少 frontmatter；团长与团名必须显式声明`);
  }
  const fields = parseFields(matched[1] as string, expectedName);

  const name = requiredField(fields, 'name', expectedName);
  if (name !== expectedName) {
    throw invalid(`团队配置自称 ${name}，但它登记的名字是 ${expectedName}；两者必须一致`);
  }
  const description = requiredField(fields, 'description', name);
  const leader = requiredField(fields, 'leader', name);
  assertName(leader, `团队 ${name} 的团长`);
  const skills = nameList(fields, 'skills', name);
  const workflows = nameList(fields, 'workflows', name);
  const display = displayFields(fields, name);

  const sections = splitSections(text.slice(matched[0].length), name);
  const charter = requiredSection(sections, '团章', name).join('\n').trim();
  if (charter === '') {
    // 团章是唯一的共享真相。它空着，成员之间就没有任何共同前提了。
    throw invalid(`团队 ${name} 的团章是空的；它是全团唯一的共享真相，不能缺`);
  }
  const members = parseMembers(requiredSection(sections, '成员', name), name);

  return Object.freeze({
    name,
    description,
    charter,
    leader,
    members,
    ...display,
    ...(skills === undefined ? {} : { skills }),
    ...(workflows === undefined ? {} : { workflows }),
  });
}

/**
 * 团队自己那六栏展示面。
 *
 * **与 `parseExpertConfig` 那侧同一条纪律：这里不填缺省。** 回退（`displayDescription`
 * → `description`、`displayName` → 团名）只发生在 `display.ts` 一处——填两遍，
 * 两遍会在不同的时候各自变，而两处都"看起来对"。
 */
function displayFields(fields: ReadonlyMap<string, string>, name: string): Partial<TeamConfig> {
  const displayName = displayText(fields, 'displayName', name);
  const displayDescription = displayText(fields, 'displayDescription', name);
  const avatar = displayText(fields, 'avatar', name);
  const category = displayText(fields, 'category', name);
  const tags = textList(fields, 'tags', name);
  const quickPrompts = textList(fields, 'quickPrompts', name);

  return {
    ...(displayName === undefined ? {} : { displayName }),
    ...(displayDescription === undefined ? {} : { displayDescription }),
    ...(avatar === undefined ? {} : { avatar }),
    ...(tags === undefined ? {} : { tags }),
    ...(quickPrompts === undefined ? {} : { quickPrompts }),
    ...(category === undefined ? {} : { category }),
  };
}

/**
 * 团长与成员引用的专家配置**必须都存在**。
 *
 * 为什么不在 `parseTeamConfig` 里做：解析是一次纯文本转换，手里没有专家清单；要在那里
 * 校验就得让它变成异步、或者注入一份注册表，于是"哪些专家存在"这件事有了两处判定。
 * 但"引用了不存在的专家"绝不能静默通过——那样召集出来的团队会少一个人，
 * 而少的那个人负责的活会安静地没人干。因此把它做成一个**显式的、纯的**校验，
 * 由装配点在实例化团队之前调用一次。
 */
export function assertTeamExpertsExist(config: TeamConfig, known: readonly ExpertName[]): void {
  assertNamesExist(config, [config.leader, ...config.members.map((one) => one.expert)], known);
}

/**
 * **只查成员**，不查团长。这一条是专家包那条路逼出来的，理由要写清楚。
 *
 * 一个专家团包的团长是**被召唤的那一位**：他的正文替换 `persona`，走
 * `AgentConfig.expert.definition` 那条路，而 `expertPackageSource` 的 `dispatchableOf`
 * **刻意不把他放进 `ExpertSource`**（放进去他就同时是一个派得动的子代理，而团章里
 * 「成员不许派子代理」那条规矩当场没有对象）。拿他去查专家清单，必然查不到。
 *
 * **这不是把闸放松了，因为那道闸本来就不是运行时判据。** 全仓没有任何一处按团长名
 * 去 `ExpertSource` 取东西：`resolveExpert` 只对成员调（`member.ts`），`display.ts`
 * 那次查找本来就可选、取不到就退回显示标识；唯一按团长名解析专家配置的是 `loadTeam`，
 * 而它**零产线调用者**。团长在不在专家清单里，今天只影响团队卡上那一行字。
 *
 * **完整那一条留给 `team_create`**（`assertTeamExpertsExist`）：那条路上团长确实是
 * 一个专家名，而「leader 填了成员名」是用户实测撞过的错——`memberNameHint` 那一整段
 * 就是为它写的，不能跟着一起丢。
 *
 * 代价如实说：`<ws>/teams/` 里手写的一份 `TEAM.md` 把团长名拼错时，装配不再当场拒，
 * 现象是团队详情最上面那一行写着原始标识。**看得见，且不放权。**
 */
export function assertTeamMembersExist(config: TeamConfig, known: readonly ExpertName[]): void {
  assertNamesExist(
    config,
    config.members.map((one) => one.expert),
    known,
  );
}

function assertNamesExist(
  config: TeamConfig,
  referenced: readonly ExpertName[],
  known: readonly ExpertName[],
): void {
  const available = new Set(known);
  const missing = [...new Set(referenced.filter((expert) => !available.has(expert)))];
  if (missing.length > 0) {
    throw invalid(
      `团队 ${config.name} 引用了不存在的专家：${missing.join(' / ')}；` +
        `已登记的有：${[...available].sort().join(' / ') || '（一个都没有）'}${memberNameHint(config, missing)}`,
    );
  }
}

/**
 * 同一个名字**既是这份配置里的成员名、又不是任何一个专家**时，把这件事点破。
 *
 * 用户实测撞的另一条：`leader` 要的是专家名，模型填了成员名。此前那句话只说
 * 「引用了不存在的专家：定位；已登记的有：debugger / implementer」——两个名字模型
 * 都不认识，它只能猜一个。而现场其实答得出来：「定位」就写在这份配置的成员表里，
 * 它用的专家是 `debugger`。本仓的规矩是错误信息要说得出**下一步**
 * （`ToolConfigError` / `sandboxRemedyOf` 都是这个路子）。
 *
 * **只在真是成员名时才给这一句**：无条件追加的话，它在最常见的那种错（专家名拼错
 * 一个字母）上是错的，而一条错的提示比没有提示更贵。
 */
function memberNameHint(config: TeamConfig, missing: readonly string[]): string {
  const hints = missing.flatMap((name) => {
    const member = config.members.find((one) => one.name === name);
    return member === undefined
      ? []
      : [`「${name}」是这份配置里的成员名，不是专家名，它用的专家是 ${member.expert}`];
  });
  if (hints.length === 0) {
    return '';
  }
  return `。注意：${hints.join('；')}——leader 与成员行冒号**后面**填的都是专家名，成员名只出现在成员行冒号前面`;
}
