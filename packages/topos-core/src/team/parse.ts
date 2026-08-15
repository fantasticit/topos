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
import type { ExpertName } from '../expert/types.js';
import { isSafePathSegment } from '../scope/paths.js';

import { TeamError, type TeamConfig, type TeamMember, type TeamName } from './types.js';

/** frontmatter 里认得的键。**闭集**：写别的键就报错，拼错一个字不能等于丢一个字段。 */
export const TEAM_FRONTMATTER_KEYS = [
  'name',
  'description',
  'leader',
  'skills',
  'workflows',
] as const;

/** 正文里认得的章节。**闭集**：出现别的标题就报错，而不是把用户写的东西丢掉。 */
export const TEAM_SECTIONS = ['团章', '成员'] as const;

/** 成员行上认得的标记。目前只有一个，但仍走闭集校验——拼错必须报出来。 */
export const TEAM_MEMBER_MARKERS = ['可写'] as const;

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

/** 按 `## 标题` 切正文。**游离在任何章节之外的文字要报错**：那是没人会读的一段话。 */
function splitSections(body: string, name: string): Sections {
  const sections = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of body.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading === null) {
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

function parseMarkers(raw: string, name: string, member: string): { writable?: true } {
  const markers = [...raw.matchAll(MARKER)].map((matched) => (matched[1] as string).trim());
  for (const marker of markers) {
    if (!(TEAM_MEMBER_MARKERS as readonly string[]).includes(marker)) {
      throw invalid(
        `团队 ${name} 的成员 ${member} 带了不认识的标记 [${marker}]；只认：` +
          `${TEAM_MEMBER_MARKERS.map((known) => `[${known}]`).join(' / ')}——` +
          `拼错一个字就会静默丢掉写权限`,
      );
    }
  }
  return markers.includes('可写') ? { writable: true } : {};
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
    ...(skills === undefined ? {} : { skills }),
    ...(workflows === undefined ? {} : { workflows }),
  });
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
  const available = new Set(known);
  const missing = [config.leader, ...config.members.map((member) => member.expert)].filter(
    (expert) => !available.has(expert),
  );
  if (missing.length > 0) {
    throw invalid(
      `团队 ${config.name} 引用了不存在的专家：${[...new Set(missing)].join(' / ')}；` +
        `已登记的有：${[...available].sort().join(' / ') || '（一个都没有）'}`,
    );
  }
}
