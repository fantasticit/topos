/**
 * 插件清单的解析与**加载前审计**：一份 `package.json` 文本 → `PluginManifest` +
 * 由它推出的 `PluginPolicy`。
 *
 * 与 `src/expert/parse.ts` / `src/workflow/parse.ts` 同一条规矩：**读不出来就抛，
 * 不填缺省、不兜底**。这里的兜底比那两处更贵——清单是权限声明，一份坏掉的清单
 * 若静默退化成「没有能力声明」，得到的就是一个**不声明任何限制**的插件，而
 * "清单驱动"这套设计（design §14）的全部意义正是防这件事。因此本文件里没有
 * try/catch 吞错，也没有任何字段的兜底值。
 *
 * 三条形状上的裁决（spec 只写了"在其包描述中静态声明"，其余在此说明取舍）：
 *
 *  1. **身份与版本取自 npm 字段**（顶层 `name` / `version`），声明面全在
 *     `topos` 字段里。包名即插件 id：装包与装插件是同一件事，同一份磁盘上的
 *     东西有两个名字，审批记录就钉不住"用户批的到底是谁"。
 *  2. **声明字段里的未知键报错**。这是"策略与声明同源"能落地的前提：清单里
 *     若能写下一个被静默忽略的 `policy` / `mode`，作者会以为自己配了什么，
 *     而真正生效的是另一份数据——两份配置必然漂移，漂移方向永远是更松。
 *  3. **本文件吃文本，不吃路径**。它不认识文件系统，因此"审计要不要先加载
 *     插件代码"这个问题在这里根本提不出来——没有可用来加载的东西。
 */
import {
  PLUGIN_ACTIVATIONS,
  PLUGIN_CAPABILITIES,
  PLUGIN_CONTRIBUTIONS,
  PluginError,
  type PluginActivation,
  type PluginCapability,
  type PluginContribution,
  type PluginId,
  type PluginManifest,
  type PluginPolicy,
  type PluginToolDeclaration,
} from './types.js';

/** 清单在包描述里的字段名。 */
export const PLUGIN_MANIFEST_FIELD = 'topos';

/**
 * 声明字段里认识的键。**未知键报错**，理由见文件头第 2 条。
 *
 * 插件自己的运行期配置不该塞进这里：这个字段的读者是审批的人，多一个键
 * 就多一行他得判断"这会不会影响权限"的东西。
 */
const DECLARATION_KEYS = [
  'name',
  'description',
  'capabilities',
  'contributions',
  'activation',
  'entry',
  'tools',
] as const;

function invalid(message: string, cause?: unknown): PluginError {
  return new PluginError('manifest-invalid', message, cause === undefined ? undefined : { cause });
}

function asObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return dieOn(what, value);
  }
  return value as Record<string, unknown>;
}

function dieOn(what: string, value: unknown): never {
  throw invalid(
    `插件清单的 ${what} 缺失或类型不对，收到：${JSON.stringify(value) ?? 'undefined'}。`,
  );
}

function requiredString(raw: Record<string, unknown>, field: string, what: string): string {
  const value = raw[field];
  if (typeof value !== 'string' || value.trim() === '') {
    return dieOn(`${what} ${field}`, value);
  }
  return value;
}

/**
 * 词汇表数组：能力 / 贡献点 / 激活事件三者同一套判定。
 *
 * **类型不对与取值未知是两个 code**（与专家配置同规矩）：`capabilities: "network"`
 * 是清单写坏了（`manifest-invalid`），`capabilities: ["netwrok"]` 是引用了一个不存在
 * 的能力（`manifest-unknown-capability`，并附上认识哪几个）。合成一个码，
 * "我打错字了"与"我把结构写坏了"在诊断里就分不开，而这两者的修法完全不同。
 */
function vocabularyArray<T extends string>(
  raw: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
  allowEmpty: boolean,
): readonly T[] {
  const value = raw[field];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    return dieOn(`声明字段 ${field}`, value);
  }
  if (value.length === 0 && !allowEmpty) {
    throw invalid(`插件清单的 ${field} 是空表；可选：${allowed.join(' / ')}。`);
  }
  for (const item of value as string[]) {
    if (!(allowed as readonly string[]).includes(item)) {
      throw new PluginError(
        'manifest-unknown-capability',
        `插件清单声明了未知的 ${field}：${item}；可选：${allowed.join(' / ')}。`,
        { known: allowed },
      );
    }
  }
  // 去重但保留声明顺序：顺序是人写的（也是呈现给审批者的顺序），重复只是手滑。
  return Object.freeze([...new Set(value as T[])]);
}

/**
 * 入口路径：**必须是包根下的相对路径**。
 *
 * 审计阶段一个字节都不读它，但它在 §4 会被拼到包根上去拉起进程——一个
 * `/bin/sh` 或 `../../etc/x` 若能活到那一步，"插件跑在自己的包里"就是句空话。
 * 拦截放在解析处而不是拉起处：拉起处只有一个，而"从清单拿到 entry 的地方"
 * 迟早会有第二个。
 */
function parseEntry(raw: Record<string, unknown>): string {
  const entry = requiredString(raw, 'entry', '声明字段');
  const segments = entry.split('/');
  const escapes =
    entry.startsWith('/') ||
    entry.includes('\\') ||
    entry.includes('\0') ||
    /^[A-Za-z]:/.test(entry) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..');
  if (escapes) {
    throw invalid(
      `插件入口必须是包根下的相对路径（不得以 / 开头、不得含 \\ 或 . / .. 段），收到：${entry}。`,
    );
  }
  return entry;
}

function parseJson(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw invalid('插件的包描述不是合法 JSON。', error);
  }
  return asObject(parsed, '包描述');
}

/** 解析一份插件清单。入参是**包描述全文**，不是清单字段本身——见文件头第 1 条。 */
/** 工具名要能原样出现在模型的工具表里：与内置工具同一套字面量规矩。 */
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * 解析清单里的工具表。
 *
 * **两个方向都判**：声明了贡献却不写表，插件装了等于没装（宿主建不出任何工具）；
 * 写了表却没声明贡献，清单就自相矛盾——审计的人看到的与它实际能做的不是一回事。
 */
function parseTools(
  raw: Record<string, unknown>,
  id: PluginId,
  contributions: readonly PluginContribution[],
): readonly PluginToolDeclaration[] | undefined {
  const declared = raw.tools;
  const contributesTools = contributions.includes('tools');
  if (declared === undefined) {
    if (contributesTools) {
      throw invalid(`插件 ${id} 声明了贡献 tools，却没有写 tools 表——宿主建不出任何工具。`);
    }
    return undefined;
  }
  if (!contributesTools) {
    throw invalid(`插件 ${id} 写了 tools 表，却没有在 contributions 里声明 tools。`);
  }
  if (!Array.isArray(declared) || declared.length === 0) {
    throw invalid(`插件 ${id} 的 tools 必须是非空数组。`);
  }
  return Object.freeze(
    declared.map((one) => {
      const tool = asObject(one, `插件 ${id} 的 tools 项`);
      const name = requiredString(tool, 'name', `插件 ${id} 的工具`);
      if (!TOOL_NAME.test(name)) {
        throw invalid(`插件 ${id} 的工具名 ${name} 不合法：只许字母开头、字母数字下划线。`);
      }
      return Object.freeze({
        name,
        description: requiredString(tool, 'description', `插件 ${id} 的工具 ${name}`),
        inputSchema: asObject(tool.inputSchema, `插件 ${id} 的工具 ${name} 的 inputSchema`),
      });
    }),
  );
}

export function parsePluginManifest(packageText: string): PluginManifest {
  const pkg = parseJson(packageText);
  const id: PluginId = requiredString(pkg, 'name', '包描述');
  const version = requiredString(pkg, 'version', '包描述');

  const declared = pkg[PLUGIN_MANIFEST_FIELD];
  if (declared === undefined) {
    // 一个没有清单的包**不是插件**。这里若返回一份"空清单"，「装了个包」就会
    // 悄悄变成「装了个没声明任何限制的插件」。
    throw invalid(`包 ${id} 的描述里没有 ${PLUGIN_MANIFEST_FIELD} 字段，它不是一个插件。`);
  }
  const raw = asObject(declared, `${PLUGIN_MANIFEST_FIELD} 字段`);
  const unknownKeys = Object.keys(raw).filter(
    (key) => !(DECLARATION_KEYS as readonly string[]).includes(key),
  );
  if (unknownKeys.length > 0) {
    throw invalid(
      `插件 ${id} 的清单里有不认识的键：${unknownKeys.join(' / ')}；可选：${DECLARATION_KEYS.join(' / ')}。`,
    );
  }

  const contributions = vocabularyArray<PluginContribution>(
    raw,
    'contributions',
    PLUGIN_CONTRIBUTIONS,
    false,
  );
  const tools = parseTools(raw, id, contributions);

  return Object.freeze({
    id,
    version,
    name: requiredString(raw, 'name', '声明字段'),
    description: requiredString(raw, 'description', '声明字段'),
    // **空能力表合法，但字段缺席不合法**：漏写与"我声明我什么都不要"必须分得开，
    // 否则一份被截断的包描述看起来会像一个规规矩矩的零权限插件。
    capabilities: vocabularyArray<PluginCapability>(raw, 'capabilities', PLUGIN_CAPABILITIES, true),
    // 这两个空表则是写错了：什么都不贡献的插件没有存在的理由，
    // 没有激活事件的插件永远拉不起来——两者都该在装的时候就被说破。
    contributions,
    activation: vocabularyArray<PluginActivation>(raw, 'activation', PLUGIN_ACTIVATIONS, false),
    entry: parseEntry(raw),
    ...(tools === undefined ? {} : { tools }),
  });
}

/**
 * 由能力声明**推出**限制策略。这是策略的**唯一**来源——清单里写不出第二份。
 *
 * `mode` 只有受限的两档：没有任何能力组合能把插件抬到 `danger-full-access`。
 * 不受限执行是部署级决定，不是数据能表达的东西（与专家配置同规矩）。
 */
export function pluginPolicyOf(manifest: PluginManifest): PluginPolicy {
  const has = (capability: PluginCapability): boolean => manifest.capabilities.includes(capability);
  return Object.freeze({
    mode: has('workspace-write') ? 'workspace-write' : 'read-only',
    network: has('network'),
    subprocess: has('subprocess'),
    askUser: has('ask-user'),
  });
}

/** 交给用户审批的一份材料：它是谁、要什么、因此会在什么限制下跑。 */
export interface PluginAudit {
  readonly manifest: PluginManifest;
  readonly policy: PluginPolicy;
}

/**
 * 加载前审计：从包描述直接得到「它声明了什么」与「它会被怎么关着跑」。
 *
 * 全程不碰插件的任何代码——静态声明的意义就在于此：一个"运行起来才知道它要
 * 什么"的插件，审计的时候它已经在跑了。
 */
export function auditPluginManifest(packageText: string): PluginAudit {
  const manifest = parsePluginManifest(packageText);
  return Object.freeze({ manifest, policy: pluginPolicyOf(manifest) });
}

/**
 * 这次该不该把它拉起来。**纯函数**，本节只判定，拉起是 §4 的事。
 *
 * 判定就是"声明过这个事件吗"。**不去猜**：清单里没有工具名 / 专家名这一级的
 * 信息，因此这里做不出"是不是它的工具被调了"的判断，也不该假装做得出。
 */
export function shouldActivatePlugin(manifest: PluginManifest, event: PluginActivation): boolean {
  return manifest.activation.includes(event);
}

/**
 * 插件包描述的来源。**只出文本，不出判定**——判定全在本文件，因此换成从数据库
 * 或注册表取插件时，上面那些解析一行都不用改（Node 实现见 `src/node/plugin-source.ts`）。
 */
export interface PluginPackageSource {
  /** 已装插件的目录名。「一个都没装」是正常状态，返回空表而不是抛错。 */
  list(): Promise<readonly string[]>;
  /** 取回包描述原文；没有这个插件时返回 null。 */
  read(name: string): Promise<string | null>;
}
