/**
 * 提示词的「节」：类型、md 解析、以及带 order 区间约束的注册表（design §9）。
 *
 * 三条设计取舍值得写下来：
 *
 * 1. **`order` 必须显式写在 frontmatter 里**，文件名前缀（`00-`、`40-`）只给人看。
 *    若允许从文件名推断，`git mv` 一次就能悄悄改变系统提示词的语义，而 review 里
 *    看到的只是一个文件重命名。定序是语义，语义要写在文件内容里。
 *
 * 2. **`when` 只认标志名，不做表达式求值**。提示词文件是插件可以贡献的**数据**；
 *    一旦在其中支持表达式，就等于开了一条从数据到代码的路径，而这条路径上跑的是
 *    "任何装了插件的人"的进程。代价是条件表达力有限——需要复杂条件的节，
 *    由宿主在代码里注册（那里本来就是可信代码）。
 *
 * 3. **引用未声明的标志抛错，而不是当作 false**。`when: toolz` 这种拼写错误若静默
 *    退化成"这一节永远不启用"，最坏情况是安全约束节整节消失且没有任何征兆。
 *
 * 正文一律来自 md 文件，本文件不含任何提示词文本（`test/prompt/no-inline-prompt.test.ts`
 * 对此有机检）。
 */
import type { Disposer } from '../registry/disposer.js';
import { createDisposer } from '../registry/disposer.js';

import type { PromptFileSystem } from './ports.js';

export type PromptErrorCode =
  /** md 文件没有 frontmatter——一节提示词必须自报顺序。 */
  | 'MISSING_FRONTMATTER'
  /** frontmatter 里有解析不了的行。 */
  | 'INVALID_FRONTMATTER'
  /** `id` 缺失或含非法字符。 */
  | 'INVALID_ID'
  /** `order` 缺失或不是整数。 */
  | 'INVALID_ORDER'
  /** `when` 不是"标志名"或"!标志名"。 */
  | 'INVALID_CONDITION'
  /** 正文为空。 */
  | 'EMPTY_SECTION'
  /** 同一个 id 出现两次。 */
  | 'DUPLICATE_SECTION_ID'
  /**
   * 一份外来正文点名替换了白名单之外的节（`prompt/override.ts`）。
   *
   * **这是「专家碰了一节它不该碰的」如今唯一的那一道。** 从前还有一道
   * `CAPABILITY_SECTION_NOT_PICKABLE`（专家从 `prompts/optional/` 里点名主目录的
   * 能力节），随 `promptSections` 那条死机制一起删了——两条轴合成一条不是取巧：
   * 「挑不挑得进来」那条轴今天已经不存在，专家能碰提示词的地方只剩「换不换得掉」。
   */
  | 'SECTION_NOT_OVERRIDABLE'
  /** 节的 order 超出其来源允许的区间。 */
  | 'ORDER_OUT_OF_RANGE'
  /**
   * 插件贡献的节 id 没带 `<净化过的插件 id>.` 前缀。
   *
   * 它与 `DUPLICATE_SECTION_ID` 是同一件事的两个时刻：不带前缀的节撞上核心的 id
   * （比如 `safety`）时，`register` 确实会抛重复——但**谁先注册谁活**，而注册顺序是
   * 目录枚举顺序，换台机器就变；且那条重复错只知道两个 source，说不出该改的是谁。
   * 前缀把它提前到注册那一刻，且拒的一定是插件那一方。
   */
  | 'SECTION_ID_NOT_PREFIXED'
  /** 配置出来的插件区间本身不合法（越过安全约束节等）。 */
  | 'INVALID_PLUGIN_RANGE'
  /**
   * 一个提示词目录没说清自己算谁贡献的。
   *
   * 从前这里缺省落回核心，而那让 [50, 89] 那道闸**形同虚设**：把一个插件的
   * prompts 目录当普通 `promptDirs` 传进去、忘了标 origin，它的正文就能落到
   * order 0–39——包括安全约束节之前，且没有任何一处报错。
   */
  | 'MISSING_SECTION_ORIGIN'
  /** `when` 引用了上下文没有声明的标志。 */
  | 'UNKNOWN_FLAG'
  /**
   * 插件 id 净化完一个字母数字都不剩（`@/`、`___` 这类纯符号 id）。
   *
   * **不能静默产出空串**：空前缀是 `.`，而合成标志会变成 `plugin.`——一个所有此类
   * 插件共用的名字。那等于这道闸不存在，且不存在得毫无声息。
   */
  | 'INVALID_PLUGIN_ID'
  /** 插值引用了上下文没有提供的变量。 */
  | 'MISSING_VAR'
  /** 一节都没启用——空系统提示词是配置事故，不是合法结果。 */
  | 'EMPTY_ASSEMBLY';

export class PromptError extends Error {
  readonly code: PromptErrorCode;
  /** 结构化补充信息（如允许区间），供调用方分流，不必去匹配文案。 */
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: PromptErrorCode,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'PromptError';
    this.code = code;
    this.details = details;
  }
}

/** 装配上下文：`vars` 供插值，`flags` 供 `when` 判定。两者都必须显式声明。 */
export interface PromptContext {
  readonly vars?: Readonly<Record<string, string>>;
  readonly flags?: Readonly<Record<string, boolean>>;
}

/** 一节提示词。正文只经 `render()` 产生，本接口不持有文本字段。 */
export interface PromptSection {
  readonly id: string;
  readonly order: number;
  /** 这一节从哪来（md 路径，或代码注册时的自述标识）。遥测靠它定位版本。 */
  readonly source: string;
  /**
   * 插件来源的节由谁贡献（插件 id）。目录加载与代码注册时由来源盖上，核心节没有。
   *
   * 插件目录里的节用短 id（与 core 协调过），装配面上单看 id 认不出所有者；
   * 延迟加载要按「所有者 + id」认节（`composition/deferred-prompt.ts`）。
   */
  readonly owner?: string;
  /** 缺省即恒为真。 */
  readonly when?: (context: PromptContext) => boolean;
  readonly render: (vars: Readonly<Record<string, string>>) => string;
}

export interface OrderRange {
  readonly min: number;
  readonly max: number;
}

/** 全部提示词节的取值范围。 */
export const CORE_ORDER_RANGE: OrderRange = Object.freeze({ min: 0, max: 99 });

/** 安全约束节的位置（design §9 的 `40-safety.md`）。插件区间必须严格在它之后。 */
export const SAFETY_SECTION_ORDER = 40;

/**
 * 插件可用的区间：下界高于安全约束节（插不到约束之前），
 * 上界给收尾的核心节（`90-language.md` 一类）留位。
 */
export const PLUGIN_ORDER_RANGE: OrderRange = Object.freeze({ min: 50, max: 89 });

export type SectionOrigin =
  { readonly kind: 'core' } | { readonly kind: 'plugin'; readonly plugin: string };

export const CORE_ORIGIN: SectionOrigin = Object.freeze({ kind: 'core' });

/** 插件 id 里**不能**原样出现在标志与节 id 前缀里的字符。 */
const PLUGIN_ID_UNSAFE = /[^A-Za-z0-9_]/g;
/** 换出来的前导下划线：留着就过不了节 id 那条正则（见下）。 */
const PLUGIN_ID_LEADING_UNDERSCORE = /^_+/;

/**
 * 把插件 id 净化成一个**以字母或数字开头、只含 `[A-Za-z0-9_]`** 的形态。
 *
 * **这是全仓那一套净化规则的唯一定义**，`composition/plugin-prompt-flag.ts` 的
 * `pluginPromptFlag`（合成提示词标志）与本文件的 `pluginSectionIdPrefix`（节 id 前缀）
 * 都从这里长出来。两处各抄一遍会分叉，而分叉的形态是：插件作者按标志的拼法写 `when`、
 * 按前缀的另一种拼法写 id，其中一处对、另一处错，且错的那一处才报错。
 *
 * ## 两条正则，不是一条——首字符那一位上它们不一样
 *
 * 换字符这一步由 `FLAG_CONDITION`（`/^(!?)([A-Za-z_][A-Za-z0-9_.]*)$/`）逼出来：插件 id
 * 是 npm 包名，`topos-plugin-weather` 带连字符、`@acme/thing` 还带 `@` 与 `/`，一个都
 * 过不了。**但产出还要拼成节 id 的前缀**，而节 id 的正则是
 * `/^[A-Za-z0-9][A-Za-z0-9._-]*$/`——**首字符不许是下划线**。
 *
 * 只顾前一条的后果实测过：`@acme/thing` 净化成 `_acme_thing`，唯一合法的前缀因此是
 * `_acme_thing.`，而它首字符是下划线，于是**任何 `@scope/name` 形态的三方插件从目录
 * 那条路（`addPromptDirectory`，三方唯一在用的那条）一节提示词都发不出来**，报
 * `INVALID_ID`。npm 上带作用域的包名极其常见，这是一条真死路。
 *
 * **裁决是改这里，不是放宽节 id 的正则**：那条正则是所有节（含 core 自己的）共用的
 * 语法，为一条只影响插件的需求去放宽它，代价面大得多。做法是把开头那些被换成 `_`
 * 的字符直接丢掉（`@acme/thing` → `acme_thing`）——**可预测**是硬判据，这个名字要由
 * 插件作者亲手写进自己节的 `when:` 与节 id，带哈希、带序号、带计数器的方案作者算不
 * 出来，等于没有名字。
 *
 * ## 撞车面因此比从前更宽
 *
 * 从前 `@acme/thing` 独占 `_acme_thing`；现在它与 `acme-thing`、`acme_thing`、
 * `_acme_thing` 挤进同一格 `acme_thing`。**这不在这一层解决**：撞车的几个插件提示词节
 * 一个都不装、并说清是哪几个，那条裁决落在组合根（`topos-cli` / `topos-host` 的
 * `promptContributionsOf`）。挑一个装等于让"谁生效"取决于目录枚举顺序。
 *
 * ## 空产出当场拒
 *
 * 一个纯符号的 id（`@/`、`___`）净化完什么都不剩。**不返回空串**：空前缀是 `.`、
 * 合成标志是 `plugin.`，那等于这道闸不存在，且不存在得毫无声息。
 */
export function sanitizePluginId(pluginId: string): string {
  const sanitized = pluginId
    .replace(PLUGIN_ID_UNSAFE, '_')
    .replace(PLUGIN_ID_LEADING_UNDERSCORE, '');
  if (sanitized === '') {
    throw new PromptError(
      'INVALID_PLUGIN_ID',
      `插件标识 ${JSON.stringify(pluginId)} 里一个字母或数字都没有，无法为它命名提示词节与标志：` +
        '请把这个包的标识改成含字母或数字的形态。',
      { plugin: pluginId },
    );
  }
  return sanitized;
}

/**
 * 插件贡献的节 id 必须带的前缀：净化过的插件 id 加一个点。
 *
 * **点是前缀的一部分，不是分隔符上的洁癖**：没有它，插件 `x` 能注册 `xylophone`，
 * 而那照样撞得上一节真叫 `xylophone` 的核心节——前缀就白加了。
 */
export function pluginSectionIdPrefix(pluginId: string): string {
  return `${sanitizePluginId(pluginId)}.`;
}

// ── md 解析 ───────────────────────────────────────────────────────────────

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const FIELD = /^([A-Za-z][A-Za-z0-9_-]*)[ \t]*:[ \t]*(.*)$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const INTEGER = /^-?\d+$/;
const FLAG_CONDITION = /^(!?)([A-Za-z_][A-Za-z0-9_.]*)$/;
const VARIABLE = /\{\{[ \t]*([A-Za-z_][A-Za-z0-9_.]*)[ \t]*\}\}/g;
/** 文件名主干里的排序前缀（`00-identity` → `identity`）。 */
const NUMERIC_PREFIX = /^\d+[-_]/;

function unquote(value: string): string {
  const trimmed = value.trim();
  const quoted =
    trimmed.length >= 2 &&
    (trimmed.startsWith('"') || trimmed.startsWith("'")) &&
    trimmed.endsWith(trimmed[0] as string);
  return quoted ? trimmed.slice(1, -1) : trimmed;
}

function parseFields(block: string, source: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }
    const matched = FIELD.exec(trimmed);
    if (matched === null) {
      throw new PromptError(
        'INVALID_FRONTMATTER',
        `${source} 的 frontmatter 解析不了这一行：${trimmed}；只支持 键: 值 形式`,
      );
    }
    // 未知键一律忽略而非报错：与协议层的前向兼容同一态度，将来加字段不必改所有旧文件。
    fields.set(matched[1] as string, unquote(matched[2] as string));
  }
  return fields;
}

/** 从路径取出文件名主干，并去掉排序用的数字前缀。 */
export function sectionIdFromSource(source: string): string {
  const name = source.split(/[\\/]/).pop() ?? source;
  const stem = name.endsWith('.md') ? name.slice(0, -3) : name;
  return stem.replace(NUMERIC_PREFIX, '');
}

function compileCondition(expression: string, source: string): (context: PromptContext) => boolean {
  const matched = FLAG_CONDITION.exec(expression);
  if (matched === null) {
    throw new PromptError(
      'INVALID_CONDITION',
      `${source} 的 when 只支持"标志名"或"!标志名"，收到：${expression}；提示词文件是数据，不做表达式求值`,
    );
  }
  const negated = matched[1] === '!';
  const flag = matched[2] as string;
  return (context: PromptContext): boolean => {
    const flags = context.flags ?? {};
    if (!Object.hasOwn(flags, flag)) {
      throw new PromptError(
        'UNKNOWN_FLAG',
        `${source} 的 when 引用了未声明的标志 ${flag}；拼错一个字就会静默丢掉整节`,
        { flag, source },
      );
    }
    return negated ? flags[flag] !== true : flags[flag] === true;
  };
}

/** 插值：`{{name}}` 换成变量值；缺变量抛错，绝不把占位符原样交给模型。 */
export function renderTemplate(
  template: string,
  vars: Readonly<Record<string, string>>,
  source: string,
): string {
  return template.replace(VARIABLE, (_match, name: string) => {
    const value = vars[name];
    if (value === undefined) {
      throw new PromptError('MISSING_VAR', `${source} 需要变量 ${name}，但装配上下文里没有它`, {
        name,
        source,
      });
    }
    return value;
  });
}

function readOrder(fields: Map<string, string>, source: string): number {
  const raw = fields.get('order');
  if (raw === undefined || !INTEGER.test(raw)) {
    throw new PromptError(
      'INVALID_ORDER',
      `${source} 必须在 frontmatter 里显式声明整数 order；文件名前缀只给人看，不参与定序`,
    );
  }
  return Number(raw);
}

/** 解析一份 md 提示词。`source` 同时用作错误定位与遥测里的来源标识。 */
export function parsePromptSection(source: string, contents: string): PromptSection {
  const matched = FRONTMATTER.exec(contents);
  if (matched === null) {
    throw new PromptError(
      'MISSING_FRONTMATTER',
      `${source} 缺少 frontmatter；每一节都必须自报 order`,
    );
  }
  const fields = parseFields(matched[1] as string, source);
  const id = fields.get('id') ?? sectionIdFromSource(source);
  if (!ID.test(id)) {
    throw new PromptError('INVALID_ID', `${source} 的 id 非法：${JSON.stringify(id)}`);
  }
  const order = readOrder(fields, source);
  const body = contents.slice(matched[0].length).trim();
  if (body === '') {
    throw new PromptError('EMPTY_SECTION', `${source} 正文为空；空节只会在装配结果里留下空行`);
  }
  const condition = fields.get('when');
  const section: PromptSection = {
    id,
    order,
    source,
    render: (vars: Readonly<Record<string, string>>) => renderTemplate(body, vars, source),
  };
  return condition === undefined
    ? section
    : { ...section, when: compileCondition(condition, source) };
}

const MARKDOWN = /\.md$/i;

/** 读取一个目录下的全部 md 提示词。目录不存在时端口会抛错，此处不兜底（fail-closed）。 */
export async function loadPromptSections(
  fs: PromptFileSystem,
  dir: string,
): Promise<readonly PromptSection[]> {
  const paths = [...(await fs.list(dir))].filter((path) => MARKDOWN.test(path)).sort();
  const contents = await Promise.all(paths.map((path) => fs.read(path)));
  return paths.map((path, index) => parsePromptSection(path, contents[index] as string));
}

// ── 注册表与 order 区间 ────────────────────────────────────────────────────

/** 定序：先 order 后 id。id 兜底是为了让相同 order 的结果可复现——否则指纹会飘。 */
export function compareSections(left: PromptSection, right: PromptSection): number {
  return left.order === right.order ? left.id.localeCompare(right.id) : left.order - right.order;
}

/** 撞 id 直接报错：后注册的悄悄顶掉先注册的，是最难查的提示词事故。 */
export function assertUniqueIds(sections: readonly PromptSection[]): void {
  const seen = new Map<string, string>();
  for (const section of sections) {
    const previous = seen.get(section.id);
    if (previous !== undefined) {
      throw new PromptError(
        'DUPLICATE_SECTION_ID',
        `提示词节 id 冲突：${section.id} 同时来自 ${previous} 与 ${section.source}`,
        { id: section.id },
      );
    }
    seen.set(section.id, section.source);
  }
}

function rangeOf(origin: SectionOrigin, pluginRange: OrderRange): OrderRange {
  return origin.kind === 'plugin' ? pluginRange : CORE_ORDER_RANGE;
}

/** 越界即拒绝，并把允许区间写进错误信息——只说"不行"帮不到插件作者。 */
export function assertOrderAllowed(
  section: PromptSection,
  origin: SectionOrigin,
  pluginRange: OrderRange = PLUGIN_ORDER_RANGE,
): void {
  const allowed = rangeOf(origin, pluginRange);
  if (section.order >= allowed.min && section.order <= allowed.max) {
    return;
  }
  const who = origin.kind === 'plugin' ? `插件 ${origin.plugin}` : '核心';
  throw new PromptError(
    'ORDER_OUT_OF_RANGE',
    `${who} 贡献的节 ${section.id}（来源 ${section.source}）声明 order=${section.order}，超出允许区间 [${allowed.min}, ${allowed.max}]`,
    { id: section.id, order: section.order, allowed },
  );
}

/**
 * 插件贡献的节 id 不带前缀即拒。**核心来源不受约束**——核心节本来就该叫 `safety`，
 * 它才是被保护的那一方。
 *
 * 错误里写出该写成什么前缀：只说"不行"帮不到插件作者，而这道闸拦下的一定是他的代码。
 *
 * ## 只有一个调用点：`createPromptRegistry().register()`
 *
 * **代码注册**的节，凡 plugin 来源一律要前缀。**目录**读进来的节（`watch.ts` 的
 * `loadDirectory`）不跑这一判：目录只来自发行目录，插件节使用各自声明的短名，与 core
 * 协调过。从前为运行时导入的三方目录留过 `PromptDirectory.thirdParty` 标记开闸，它的唯一
 * 写入点随旧 toposKernel 轨删除，D1 连字段带闸一并删去。
 *
 * **带作用域的包名从前在这里是一条死路**（`@acme/thing` → 前缀 `_acme_thing.`，而 `ID`
 * 首字符不许是下划线），已修：`sanitizePluginId` 现在保证产出以字母或数字开头，于是
 * 这类插件的前缀是 `acme_thing.`。`test/prompt/watch.test.ts` 有一条端到端用例钉着它。
 */
export function assertSectionIdAllowed(section: PromptSection, origin: SectionOrigin): void {
  if (origin.kind !== 'plugin') {
    return;
  }
  const prefix = pluginSectionIdPrefix(origin.plugin);
  if (section.id.startsWith(prefix)) {
    return;
  }
  throw new PromptError(
    'SECTION_ID_NOT_PREFIXED',
    `插件 ${origin.plugin} 贡献的节 ${section.id}（来源 ${section.source}）必须以 ${prefix} 开头：` +
      '不带前缀的节 id 撞上核心的节时，谁先注册谁活，而注册顺序是目录枚举顺序。',
    { id: section.id, prefix, plugin: origin.plugin },
  );
}

/** 插件来源的节盖上所有者；核心来源原样返回。 */
export function ownedSection(section: PromptSection, origin: SectionOrigin): PromptSection {
  return origin.kind === 'plugin' ? { ...section, owner: origin.plugin } : section;
}

export interface PromptRegistryOptions {
  /** 覆盖插件允许区间；下界仍必须严格高于安全约束节。 */
  readonly pluginRange?: OrderRange;
}

export interface PromptRegistry {
  /** 注册一节；缺省按核心来源处理。返回幂等的撤销句柄。 */
  register(section: PromptSection, origin?: SectionOrigin): Disposer;
  /** 已注册的节，按 (order, id) 排序。 */
  sections(): readonly PromptSection[];
}

function assertPluginRange(range: OrderRange): void {
  const legal =
    range.min > SAFETY_SECTION_ORDER &&
    range.min <= range.max &&
    range.max <= CORE_ORDER_RANGE.max &&
    range.min >= CORE_ORDER_RANGE.min;
  if (!legal) {
    throw new PromptError(
      'INVALID_PLUGIN_RANGE',
      `插件区间 [${range.min}, ${range.max}] 非法：下界必须严格大于安全约束节的 order（${SAFETY_SECTION_ORDER}），上界不得超过 ${CORE_ORDER_RANGE.max}`,
      { range },
    );
  }
}

export function createPromptRegistry(options: PromptRegistryOptions = {}): PromptRegistry {
  const pluginRange = options.pluginRange ?? PLUGIN_ORDER_RANGE;
  assertPluginRange(pluginRange);
  const entries = new Map<string, PromptSection>();

  return {
    register(section: PromptSection, origin: SectionOrigin = CORE_ORIGIN): Disposer {
      assertOrderAllowed(section, origin, pluginRange);
      assertSectionIdAllowed(section, origin);
      const existing = entries.get(section.id);
      if (existing !== undefined) {
        throw new PromptError(
          'DUPLICATE_SECTION_ID',
          `提示词节 id 冲突：${section.id} 已由 ${existing.source} 注册，${section.source} 不能再占用`,
          { id: section.id },
        );
      }
      const owned = ownedSection(section, origin);
      entries.set(section.id, owned);
      return createDisposer(() => {
        if (entries.get(section.id) === owned) {
          entries.delete(section.id);
        }
      });
    },

    sections: () => [...entries.values()].sort(compareSections),
  };
}
