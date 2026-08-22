/**
 * 专家包的清单：一份 `expert.json` 的文本 → **谁是主 agent、谁是 subagent、
 * 它们的定义与自带技能落在包里的哪个目录**。
 *
 * ## 判据是三处点名，不是 `agents[]`
 *
 * 这一条第一版设计写错过，评审对着实物纠正：
 *
 * > `agentName` / `teamInfo.leadAgent` / `teamInfo.memberAgents[]` 三处点到的名字
 * > 集合，就是全集；**`agents` 字段只用来定位文件，不参与「装不装」**。
 *
 * 实物证据：`third/team/product-strategy-team` 的 `"agents": "./agents/"` 是**一个
 * 目录字符串不是数组**，`third/team/software-company` **连 `agents` 字段都没有**。
 * 把 `agents` 当候选池的写法，第一个撞上的人会去给那个目录字符串写一个 glob 解析器
 * ——而那个解析器一行都不需要。
 *
 * | 清单里的位置 | 它是什么 |
 * | --- | --- |
 * | `agentName` / `teamInfo.leadAgent` | **主 agent**：被召唤时正文替换 `persona` |
 * | `teamInfo.memberAgents[]` | **subagent**：主理人派得动 |
 * | 三处都没点到 | **不装** |
 *
 * 最后一行是刻意的：默认装上的话，作者往 `agents/` 里放一份草稿就会多出一个模型
 * 看得见的执行者，**而他没有声明过**。与 `plugin/types.ts` 那条既有裁决同构——
 * 「看不到它要注册什么，那次确认就是走过场」，而确认卡片上念的正是声明。
 *
 * ## 闭集二十三个键，产出名册、定位与展示面三样
 *
 * 与 `agent-file.ts` 逐字同构的一条纪律：「认得」与「产出字段」是两件事。
 * 闭集取的是实测分布（`third/` 下 17 份清单的键并集）。
 *
 * **产出面放宽过两次，理由写在 `package-display.ts` 的文件头**：原来的裁决是
 * 「展示面一个都不产出，真相源是 `ExpertConfig` 那七栏」，那句话对单专家成立、
 * **对专家团不成立**——一个团队没有 `ExpertConfig`，它的团名与每一位的人名、职业
 * 此前住在 `TEAM.md` 里，而 `TEAM.md` 已经退役；第二次放宽收下了包级 `profession`
 * 与 `quickPrompts`（目录卡与「试试这样问我」要摆的正是它们）。
 * `avatar` / `defaultInitPrompt` / `members[].role` 仍然不产出（逐条理由同上）。
 *
 * **闭集之外一律抛**，其中 `commands` / `hooks` / `plugin` 值得点名（别家生态的
 * 清单里真的有）：让一份 json 看起来声明得了命令与钩子而实际一条都不生效，
 * 是所有静默里最贵的一种。理由与 agent 定义拒收 `tools:` / `mode:` 一字不差。
 */
import { isSafePathSegment } from '../scope/paths.js';

import { localizedTextOf } from './localized.js';
import { expertPackageDisplayOf, type ExpertPackageDisplay } from './package-display.js';
import { ExpertError } from './types.js';

/** 专家包清单的固定文件名，落在**包根**（不是 `<ws>/experts/<name>.json`，那是另一种东西）。 */
export const EXPERT_PACKAGE_FILE = 'expert.json';

/** `agents` 字段缺席时去哪儿找定义。实物里 17 份清单的目录**无一例外**是它。 */
export const DEFAULT_AGENTS_DIRNAME = 'agents';

/** agent 定义的固定扩展名。三处点名按 `<agentsDir>/<name>.md` 取文件。 */
export const AGENT_FILE_EXTENSION = '.md';

export const EXPERT_PACKAGE_KINDS = ['agent', 'team'] as const;
export type ExpertPackageKind = (typeof EXPERT_PACKAGE_KINDS)[number];

/**
 * 清单认识的全部键。**唯一真相**，错误信息也从这里取。
 *
 * 顺序是有意的：产出的六个在前，认得但不产出的在后（展示面 → 包元信息）。
 */
export const EXPERT_PACKAGE_KEYS = [
  // ── 产出 ────────────────────────────────────────────────
  'name',
  'version',
  'description',
  'expertType',
  'agentName',
  'agents',
  'skills',
  'teamInfo',
  // ── 认得，但产出面归展示层（D1 / D5，真相源是 ExpertConfig 那七栏）──
  'members',
  'displayName',
  'profession',
  'displayDescription',
  'avatar',
  'category',
  'categoryId',
  'defaultInitPrompt',
  'tags',
  'quickPrompts',
  // ── 认得，但属于包的元信息，本运行时一处都不消费 ──────────
  'author',
  'homepage',
  'license',
  'keywords',
  'repository',
] as const;

const TEAM_INFO_KEYS = ['leadAgent', 'memberAgents'] as const;

/**
 * 一份专家包清单：**名册、定位与展示面**，不含任何缺省人格、不含任何工具面。
 */
export interface ExpertPackageManifest extends ExpertPackageDisplay {
  /** 清单的路径。进错误信息与归因，排障靠它定位是哪一个包。 */
  readonly source: string;
  /** 包名即包 id。自带技能的命名空间前缀用的就是它（第 5 步）。 */
  readonly id: string;
  readonly kind: ExpertPackageKind;
  /**
   * **模型面**的一句话（团队清单里念的那句），与 `ExpertConfig.description` 同一栏。
   *
   * **可选，且这一条是被一个实测的回归逼出来的**：把它做成必填之后，一份没写
   * `description` 的第三方专家包会整个进 `rejected`——它带来的专家与技能一个都不装，
   * 而现象只是"这个专家没了"。为一个**有明确回退**的字段付这个代价不值得：
   * 团队那一侧回退到主理人的 `description`（`teamFromExpertPackage`，只此一处），
   * 单专家那一侧本来就用每位 agent 自己那份。
   *
   * 给用户看的那句是 `displayDescription`。
   */
  readonly description?: string | undefined;
  /** 主 agent 的名字。被召唤时它的正文替换 `persona` 那一节。 */
  readonly lead: string;
  /** subagent 的名字，按声明顺序。主理人派得动它们。 */
  readonly members: readonly string[];
  /** agent 定义所在目录，**相对包根**、已规范化（`./agents/` → `agents`）。 */
  readonly agentsDir: string;
  /** 声明过的自带技能目录，**相对包根**、已规范化。没声明就是空表。 */
  readonly skillDirs: readonly string[];
}

function invalid(message: string): ExpertError {
  return new ExpertError('expert-invalid', message);
}

function asObject(value: unknown, what: string, source: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(`专家包清单 ${source} 的 ${what} 缺失或类型不对，收到：${JSON.stringify(value)}`);
  }
  return value as Record<string, unknown>;
}

function assertKnownKeys(
  raw: Record<string, unknown>,
  known: readonly string[],
  what: string,
  source: string,
): void {
  const unknown = Object.keys(raw).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    throw invalid(
      `专家包清单 ${source} 的${what}里有不认识的键：${unknown.join(' / ')}；只认：` +
        `${known.join(' / ')}——一份看起来声明得了命令、钩子、工具面，而实际一条都不` +
        '生效的清单，是所有静默里最贵的一种',
    );
  }
}

function requiredString(raw: Record<string, unknown>, key: string, source: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw invalid(`专家包清单 ${source} 的 ${key} 缺失或不是非空字符串`);
  }
  return value.trim();
}

/** 这个名字会被按 `<agentsDir>/<name>.md` 取文件，因此它必须是一个安全的路径段。 */
function assertAgentName(name: unknown, what: string, source: string): string {
  if (!isSafePathSegment(name)) {
    throw invalid(
      `专家包清单 ${source} 的${what}不是合法的名字：${JSON.stringify(name)}；` +
        '不得为空、不得含路径分隔符或首尾空白——一个没被拦住的 ../ 会把「按名取定义」' +
        '变成「按路径读任意文件」',
    );
  }
  return name;
}

/**
 * 一条相对包根的路径 → 规范化的相对路径。**越出包根一律抛**。
 *
 * `./skills/xlsx` → `skills/xlsx`；`./agents/` → `agents`；`../x` → 抛。
 * 逐段过 `isSafePathSegment`：那一份实现同时拦掉 `''` / `.` / `..` / 反斜杠 /
 * 首尾空白，而两套"哪些写法算越界"的判定必然漂移，漂松的方向是拿包外的文件冒充。
 */
function normalizeRelativePath(value: string, what: string, source: string): string {
  const segments = value.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.length === 0 || segments.some((segment) => !isSafePathSegment(segment))) {
    throw invalid(
      `专家包清单 ${source} 的 ${what} 不是包根下的相对路径：${JSON.stringify(value)}；` +
        '不得越出包根、不得含 .. 段',
    );
  }
  return segments.join('/');
}

/**
 * `agents` 三种实物形态 → **同一个目录**。
 *
 * 缺席（`third/team/software-company`）→ 缺省目录；目录字符串
 * （`third/team/product-strategy-team` 的 `"./agents/"`）→ 它本身；数组
 * （其余 14 份）→ 各条目所在的那个目录，**两个目录就抛**：「按名取定义」要有唯一
 * 一个去处，取到哪一份由数组顺序决定的话，那不是任何人做过的决定。
 */
function agentsDirOf(raw: Record<string, unknown>, source: string): string {
  const declared = raw.agents;
  if (declared === undefined) {
    return DEFAULT_AGENTS_DIRNAME;
  }
  if (typeof declared === 'string') {
    return normalizeRelativePath(declared, 'agents', source);
  }
  if (!Array.isArray(declared) || declared.some((one) => typeof one !== 'string')) {
    throw invalid(
      `专家包清单 ${source} 的 agents 只能是目录字符串或路径数组，收到：${JSON.stringify(declared)}`,
    );
  }
  const dirs = new Set(
    (declared as string[]).map((one) => {
      const normalized = normalizeRelativePath(one, 'agents 里的条目', source);
      const cut = normalized.lastIndexOf('/');
      return cut < 0 ? '' : normalized.slice(0, cut);
    }),
  );
  if (dirs.size > 1) {
    throw invalid(
      `专家包清单 ${source} 的 agents 指向了不止一个目录：${[...dirs].join(' 与 ')}；` +
        '「按名取定义」必须只有一个去处，否则取到哪一份由数组顺序决定',
    );
  }
  return [...dirs][0] ?? DEFAULT_AGENTS_DIRNAME;
}

/** 自带技能：**声明过的那些目录**。缺席即一个都没有（磁盘上躺着不算数）。 */
function skillDirsOf(raw: Record<string, unknown>, source: string): readonly string[] {
  const declared = raw.skills;
  if (declared === undefined) {
    return Object.freeze([]);
  }
  if (!Array.isArray(declared) || declared.some((one) => typeof one !== 'string')) {
    throw invalid(
      `专家包清单 ${source} 的 skills 必须是相对路径数组，收到：${JSON.stringify(declared)}`,
    );
  }
  const dirs = (declared as string[]).map((one) =>
    normalizeRelativePath(one, 'skills 里的条目', source),
  );
  const names = dirs.map(skillNameOf);
  const duplicated = names.filter((name, index) => names.indexOf(name) !== index);
  if (duplicated.length > 0) {
    // 技能名是模型按名加载时用的那个字符串。同一个包里两份同名，取到哪一份会由
    // 声明顺序决定，而**没有任何地方会报错**——那正是命名空间要抹平的那类事故。
    throw invalid(
      `专家包清单 ${source} 里有同名的自带技能：${[...new Set(duplicated)].join(' / ')}；` +
        '按名加载时取到哪一份会由声明顺序决定，而没有任何地方会报错',
    );
  }
  return Object.freeze(dirs);
}

/** 一个技能目录的最后一段，就是它的技能名（`skills/xlsx` → `xlsx`）。 */
export function skillNameOf(dir: string): string {
  return dir.slice(dir.lastIndexOf('/') + 1);
}

function kindOf(raw: Record<string, unknown>, source: string): ExpertPackageKind {
  const declared = requiredString(raw, 'expertType', source);
  if (!(EXPERT_PACKAGE_KINDS as readonly string[]).includes(declared)) {
    throw invalid(
      `专家包清单 ${source} 的 expertType 只认 ${EXPERT_PACKAGE_KINDS.join(' / ')}，收到：${declared}`,
    );
  }
  return declared as ExpertPackageKind;
}

/** 名册：主 agent 一个、subagent 若干。**三处点名之外一个都不收。** */
function rosterFieldsOf(
  raw: Record<string, unknown>,
  kind: ExpertPackageKind,
  source: string,
): { readonly lead: string; readonly members: readonly string[] } {
  const named =
    raw.agentName === undefined ? undefined : assertAgentName(raw.agentName, 'agentName', source);
  if (kind === 'agent') {
    if (raw.teamInfo !== undefined) {
      // 声明成一位专家、却从 teamInfo 里夹带出一队执行者：卡片上念的与实际装的
      // 不是同一件事，而这正是确认那道闸唯一守着的东西。
      throw invalid(
        `专家包清单 ${source} 声明 expertType: agent，却带着 teamInfo；` +
          '一位专家没有成员，要一队人请声明 expertType: team',
      );
    }
    if (named === undefined) {
      throw invalid(`专家包清单 ${source} 的 agentName 缺失；单专家包靠它点出主 agent`);
    }
    return { lead: named, members: Object.freeze([]) };
  }

  const teamInfo = asObject(raw.teamInfo, 'teamInfo', source);
  assertKnownKeys(teamInfo, TEAM_INFO_KEYS, ' teamInfo ', source);
  const lead = assertAgentName(teamInfo.leadAgent, 'teamInfo.leadAgent', source);
  if (named !== undefined && named !== lead) {
    // 「召唤这个包会变成谁」必须只有一个答案。挑一边赢就是把裁决写进代码里，
    // 而任何配置都看不出来。
    throw invalid(
      `专家包清单 ${source} 的 agentName（${named}）与 teamInfo.leadAgent（${lead}）` +
        '不是同一个人；「召唤它会变成谁」不能有两个答案',
    );
  }
  const declared = teamInfo.memberAgents;
  if (!Array.isArray(declared)) {
    throw invalid(`专家包清单 ${source} 的 teamInfo.memberAgents 必须是数组`);
  }
  const members = declared.map((one) =>
    assertAgentName(one, 'teamInfo.memberAgents 里的名字', source),
  );
  assertDistinct(members, lead, source);
  return { lead, members: Object.freeze(members) };
}

function assertDistinct(members: readonly string[], lead: string, source: string): void {
  if (members.includes(lead)) {
    throw invalid(
      `专家包清单 ${source} 里 ${lead} 既是主 agent 又是成员；` +
        '一个名字只能有一种身份，否则「主理人派不派得动它自己」没人答得出',
    );
  }
  const duplicated = members.filter((name, index) => members.indexOf(name) !== index);
  if (duplicated.length > 0) {
    throw invalid(
      `专家包清单 ${source} 的 memberAgents 里有重复的名字：${[...new Set(duplicated)].join(' / ')}`,
    );
  }
}

/**
 * 解析一份专家包清单。**读不出来就抛，不填缺省、不兜底。**
 *
 * 兜底在这条路上格外贵：清单是确认卡片上念给用户听的那份声明，一份坏掉的清单若
 * 静默退化成「什么都没声明」，多出来的执行者与多出来的技能就都没有被任何人批准过。
 */
export function parseExpertPackage(source: string, text: string): ExpertPackageManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ExpertError('expert-invalid', `专家包清单 ${source} 不是合法 JSON`, { cause: error });
  }
  const raw = asObject(parsed, '内容', source);
  assertKnownKeys(raw, EXPERT_PACKAGE_KEYS, '', source);

  const kind = kindOf(raw, source);
  const { lead, members } = rosterFieldsOf(raw, kind, source);
  const description = localizedTextOf(raw.description, `专家包清单 ${source} 的 description`);
  return Object.freeze({
    ...expertPackageDisplayOf(raw, source),
    source,
    id: requiredString(raw, 'name', source),
    kind,
    ...(description === undefined ? {} : { description }),
    lead,
    members,
    agentsDir: agentsDirOf(raw, source),
    skillDirs: skillDirsOf(raw, source),
  });
}

/**
 * 这个包**要装的全部执行者**：主 agent 在前，subagent 按声明顺序在后。
 *
 * 它就是那条判据的落点——`agents` 字段一个字都不参与。
 */
export function rosterOf(manifest: ExpertPackageManifest): readonly string[] {
  return Object.freeze([manifest.lead, ...manifest.members]);
}

/** 一个名字的定义文件落在包里的哪儿（相对包根）。 */
export function agentFileOf(manifest: ExpertPackageManifest, name: string): string {
  const file = `${name}${AGENT_FILE_EXTENSION}`;
  return manifest.agentsDir === '' ? file : `${manifest.agentsDir}/${file}`;
}
