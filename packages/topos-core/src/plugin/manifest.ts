/**
 * 内核插件清单的解析：一份 `package.json` 文本 → `KernelPluginManifest`。
 *
 * 与 `src/expert/parse.ts` / `src/workflow/parse.ts` 同一条规矩：**读不出来就抛，
 * 不填缺省、不兜底**。这里的兜底格外贵——清单是确认卡片上念给用户听的那份声明，
 * 一份坏掉的清单若静默退化成「什么都没声明」，卡片就对着一份空声明说不出任何东西，
 * 门禁于是退化成"你信不信它"。因此本文件里没有 try/catch 吞错，也没有任何字段的兜底值。
 *
 * 三条形状上的裁决：
 *
 *  1. **身份与版本取自 npm 字段**（顶层 `name` / `version`），声明面全在
 *     `toposKernel` 字段里。包名即插件 id：装包与装插件是同一件事，同一份磁盘上的
 *     东西有两个名字，授信记录就钉不住"用户批的到底是谁"。
 *  2. **声明字段里的未知键报错**。清单里若能写下一个被静默忽略的键，作者会以为自己
 *     声明了什么，而卡片上根本不会出现它——两份说法必然漂移，漂移方向永远是更松。
 *  3. **本文件吃文本，不吃路径**。它不认识文件系统，因此"审计要不要先加载插件代码"
 *     这个问题在这里根本提不出来——没有可用来加载的东西。有一条跳闸用例扫本文件的
 *     源码确认这一点（`node-kernel-plugins` 那边），不该为一句注释放松它。
 *
 * **这里曾经还有一半：沙箱插件那条路**（`topos` 字段、`PLUGIN_CAPABILITIES` /
 * `PLUGIN_CONTRIBUTIONS` / `PLUGIN_ACTIVATIONS` 三张词汇表、`pluginPolicyOf` 由能力
 * 声明推出沙箱策略、`auditPluginManifest`）。整条机制已经退役——「只有一种插件：
 * 内核级、与 core 同进程同信任级」的裁决之后，那一半描述的是一个不存在的差别。
 */
import { isSafePathSegment } from '../scope/paths.js';

import {
  PluginError,
  type KernelPluginManifest,
  type KernelPluginInterceptor,
  type KernelPluginPromptSection,
  type KernelPluginRegistrations,
  type PluginId,
} from './types.js';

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
 * 一条路径是不是**逃出了包根**。
 *
 * 只写这一份：入口与前端入口（`registers.ui`）用的是同一条规矩，而两份"哪些写法
 * 算越界"的判定必然漂移，漂移方向永远是更松——那一头拿到的是这个包被批过的授信。
 */
function escapesPackageRoot(value: string): boolean {
  const segments = value.split('/');
  return (
    value.startsWith('/') ||
    value.includes('\\') ||
    value.includes('\0') ||
    /^[A-Za-z]:/.test(value) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  );
}

/**
 * 入口路径：**必须是包根下的相对路径**。
 *
 * 解析阶段一个字节都不读它，但它随后会被拼到包根上、由加载器动态引进来——一个
 * `/bin/sh` 或 `../../etc/x` 若能活到那一步，"插件跑在自己的包里"就是句空话，
 * 而它此后享受的是这个包被批过的那份授信。拦截放在解析处而不是加载处：加载处只有
 * 一个，而"从清单拿到 entry 的地方"迟早会有第二个。
 *
 * （这里刻意不写出那个动态加载表达式的字面形态：`kernel-manifest.test.ts` 有一条跳闸
 * 扫本文件的源码，确认解析路径上不存在任何加载插件代码的手段。那条跳闸是对的，
 * 不该为一句注释放松它。）
 */
function parseEntry(raw: Record<string, unknown>): string {
  const entry = requiredString(raw, 'entry', '声明字段');
  if (escapesPackageRoot(entry)) {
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

/** 工具名要能原样出现在模型的工具表里：与内置工具同一套字面量规矩。 */
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * 内核插件的声明字段。
 *
 * **名字保持 `toposKernel` 不变**，尽管沙箱那条路（`topos` 字段）已经退役、名字空出来了。
 * 改回 `topos` 会让所有已经写好的内核插件在升级那一刻集体变成 `not-kernel-plugin`
 * ——现象是它们从插件页上消失，一个字都不报。省一个词不值这个价。
 */
export const PLUGIN_KERNEL_MANIFEST_FIELD = 'toposKernel';

/** 内核声明里认识的键。未知键报错，理由同文件头第 2 条。 */
const KERNEL_DECLARATION_KEYS = ['entry', 'registers'] as const;
/**
 * `registers` 认识的全部档位。**「全空即拒」按这张表算**，不按写死的那几张。
 *
 * 写成一张表再由它推出全空判定，是因为这条判定加过一次档就漏过一次：加了
 * `experts` 却仍按最早三张表算，一个只贡献专家的包会在"它什么都没注册"这句话上
 * 被拒——而它恰恰注册了东西。
 *
 * **它是转出去的**，因为两个宿主的授信确认卡片各自维护着一张"念哪几档"的标签表，
 * 而漏一档的现象是那一档从卡片上消失、用户仍然点了头——他批准的东西比他看到的多。
 * 转出来是为了让那两张表能**真的对着这一张数**，而不是各抄一份常量：抄一份就等于
 * 把"两处必然漂移"重犯一遍（桌面端那张卡漏了 `prompts` / `commands` 两档、还把
 * `interceptors` 念成「（无）」，正是这么坏的）。
 */
export const KERNEL_REGISTER_KEYS = [
  'tools',
  'events',
  'interceptors',
  'experts',
  'ui',
  'prompts',
  'commands',
  'capabilities',
  'control',
  'cli',
  'lifecycle',
  'diagnostics',
  'services',
  'runtime',
  'presentations',
] as const;
type KernelRegisterKey = (typeof KERNEL_REGISTER_KEYS)[number];

/**
 * 七档分两种形状。
 *
 * **五档纯名字**（`tools` / `events` / `experts` / `ui` / `commands`）是"非空字符串
 * 数组"，共用 `registerNames` + `NAME_RULES`。
 *
 * **两档结构化**（`prompts` / `interceptors`）每一项带 id 与 order（`prompts` 还多一个
 * `when`），由 `structuredItems` 解析。它们结构化的理由是同一条：**确认卡片要念得出
 * 座次**——一节提示词每一次请求都在里面，一个拦截器改写每一条进模型的消息，
 * 只念一个名字，用户看不出它插在哪。
 *
 * 两种形状都算在"全空即拒"的全集里。
 */
const STRUCTURED_REGISTER_KEYS = ['prompts', 'interceptors'] as const;
type StructuredRegisterKey = (typeof STRUCTURED_REGISTER_KEYS)[number];
type FlatRegisterKey = Exclude<KernelRegisterKey, StructuredRegisterKey>;
const FLAT_REGISTER_KEYS = KERNEL_REGISTER_KEYS.filter(
  (key): key is FlatRegisterKey => !(STRUCTURED_REGISTER_KEYS as readonly string[]).includes(key),
);

/**
 * 一张注册名表。**缺席合法**（不注册这一类东西是常态），**里面不许有空串**。
 *
 * 去重保序：顺序是人写的，也是确认卡片念给用户听的顺序；重复只是手滑。
 */
function registerNames(
  raw: Record<string, unknown>,
  field: string,
  id: PluginId,
): readonly string[] {
  const value = raw[field];
  if (value === undefined) {
    return Object.freeze([]);
  }
  if (!Array.isArray(value) || value.some((one) => typeof one !== 'string' || one.trim() === '')) {
    throw invalid(`插件 ${id} 的 registers.${field} 必须是非空字符串数组。`);
  }
  return Object.freeze([...new Set(value as string[])]);
}

/**
 * 逐档的字面量规矩。**没有条目的档只查"非空字符串"那一层**（`registerNames`）。
 *
 * 每一条都拦在解析处，理由同 `parseEntry`：卡片上念给用户听的那一行，必须与系统
 * 此后认的是同一个东西。一个叫 `../../etc/passwd` 的"专家名"读上去像个名字。
 */
const NAME_RULES: Partial<Record<FlatRegisterKey, (name: string, id: PluginId) => void>> = {
  tools(name, id) {
    if (!TOOL_NAME.test(name)) {
      throw invalid(`插件 ${id} 的工具名 ${name} 不合法：只许字母开头、字母数字下划线。`);
    }
  },
  experts(name, id) {
    // 专家名会被当成 `<name>.json` 去取（`node/expert-source.ts`），用同一份判定。
    if (!isSafePathSegment(name)) {
      throw invalid(
        `插件 ${id} 的专家名 ${name} 不合法：不得为空、'.'、'..'，不得含路径分隔符或首尾空白。`,
      );
    }
  },
  ui(entry, id) {
    if (escapesPackageRoot(entry)) {
      throw invalid(
        `插件 ${id} 的前端入口 ${entry} 越出了包根：它与 entry 同一条规矩——` +
          '不得以 / 开头、不得含 \\ 或 . / .. 段。',
      );
    }
  },
  commands(name, id) {
    /*
     * **与 `plugin/commands.ts` 的 `parsePluginCommand` 必须是同一道判据**，
     * 而不是这里松一点、那里严一点。松的那一侧是清单，而清单正是**念给用户听**
     * 的那份：一个只查"不含斜杠"的清单会让 `registers.commands: ["我的命令"]`
     * 通过审查、印上确认卡片、被用户点头，然后在注册时被拒——**那张卡片于是
     * 对用户撒了谎**，而它存在的唯一理由就是让用户知道自己在批什么。
     *
     * 复用 `TOOL_NAME` 而不是另写一条：斜杠命令与工具名的字符集本来就是同一套
     * （字母开头、字母数字下划线），它顺带把斜杠也挡在外面——斜杠由界面统一加，
     * 声明里自带会让"卡片上念的"与"实际匹配的"变成两份写法。
     */
    if (!TOOL_NAME.test(name)) {
      throw invalid(
        `插件 ${id} 的命令名 ${name} 不合法：须以字母开头，只能包含字母、数字与下划线` +
          '（不含前导斜杠——斜杠由界面统一加）。',
      );
    }
  },
};

/**
 * 结构化两档每一项认识的键。未知键报错，理由同 `registers` 本身。
 *
 * 两档共用一份解析（`structuredItems`）而不是各写一遍：它们的差别只有"要不要
 * `when`"这一处，而两份实现迟早在别的地方也不一样——本文件开头那段注释记着的
 * 事故（"这条判定加过一次档就漏过一次"）正是这么来的。
 */
const STRUCTURED_ITEM_KEYS = {
  prompts: ['id', 'order', 'when'],
  interceptors: ['id', 'order', 'phase'],
} as const satisfies Record<StructuredRegisterKey, readonly string[]>;

/**
 * `registers.prompts`：形状与其余六档不同。每一项要带 `id`、`order`、`when`——
 * 三者都要能被授信确认卡片念出来（`topos-plugin-open-surface` design 第四节）：
 * 一节提示词每一次请求都在里面，只给个名字念不出这句话。
 *
 * **`when` 的语义校验不在这里。** 设计要求它只许引用本插件那个合成标志
 * 那个合成标志，但它由组合根在装配阶段合成、合并进 `promptContext.flags`
 * 之后才有得比——解析清单文本这一刻根本不知道那张表里有什么。这里只保证
 * `when` 是一个非空字符串：形状对，不代表语义对，语义校验是装配阶段的事。
 * `id` 是否带 `<插件 id>.` 前缀、`order` 是否落在插件专用区间，同理不在这里判
 * ——那两道闸分别是撞车检测与 `assertOrderAllowed` 的事，且都需要跨插件的
 * 上下文，而清单解析一次只看得到一个包。
 */
function structuredItems(
  raw: Record<string, unknown>,
  field: StructuredRegisterKey,
  id: PluginId,
): readonly {
  readonly id: string;
  readonly order: number;
  readonly when?: string;
  readonly phase?: 'preparation' | 'extension';
}[] {
  const value = raw[field];
  if (value === undefined) {
    return Object.freeze([]);
  }
  if (!Array.isArray(value)) {
    throw invalid(`插件 ${id} 的 registers.${field} 必须是数组。`);
  }
  const allowed = STRUCTURED_ITEM_KEYS[field] as readonly string[];
  const items = value.map((item, index) => {
    const what = `插件 ${id} 的 registers.${field}[${index}]`;
    const entry = asObject(item, what);
    const unknownFields = Object.keys(entry).filter((key) => !allowed.includes(key));
    if (unknownFields.length > 0) {
      throw invalid(
        `${what} 里有不认识的键：${unknownFields.join(' / ')}；可选：${allowed.join(' / ')}。`,
      );
    }
    const entryId = requiredString(entry, 'id', what);
    const order = entry.order;
    if (typeof order !== 'number' || !Number.isInteger(order)) {
      throw invalid(
        `${what}（${entryId}）的 order 必须是整数，收到：${JSON.stringify(order) ?? 'undefined'}。`,
      );
    }
    const phase = entry.phase;
    if (phase !== undefined && phase !== 'preparation' && phase !== 'extension') {
      throw invalid(`${what} 的 phase 必须是 preparation 或 extension。`);
    }
    return Object.freeze(
      allowed.includes('when')
        ? { id: entryId, order, when: requiredString(entry, 'when', `${what}（${entryId}）`) }
        : { id: entryId, order, ...(phase === undefined ? {} : { phase }) },
    );
  });
  return Object.freeze(items);
}

function parseRegistrations(raw: Record<string, unknown>, id: PluginId): KernelPluginRegistrations {
  const declared = asObject(raw.registers, `插件 ${id} 的 registers`);
  const unknownKeys = Object.keys(declared).filter(
    (key) => !(KERNEL_REGISTER_KEYS as readonly string[]).includes(key),
  );
  if (unknownKeys.length > 0) {
    throw invalid(
      `插件 ${id} 的 registers 里有不认识的键：${unknownKeys.join(' / ')}；可选：${KERNEL_REGISTER_KEYS.join(' / ')}。`,
    );
  }
  /*
   * **这张骨架把"加了一档却漏改判定"变成编译错误**：对五档"纯名字数组"共用的
   * 骨架，`Record<FlatRegisterKey, …>` 要求每一档都在，往 `KERNEL_REGISTER_KEYS`
   * 里加一个纯名字档而不在这里补一格，当场编译不过——而漏掉的后果本来是
   * **不响**（那一档永远解析成空表）。`prompts` 与 `interceptors` 形状不同，
   * 在骨架外由 `structuredItems` 解析，但下面拼回 `KernelPluginRegistrations` 时，
   * 少了任何一档同样编译不过——`KernelPluginRegistrations` 本身才是那份骨架。
   */
  const flat: Record<FlatRegisterKey, readonly string[]> = {
    tools: [],
    events: [],
    experts: [],
    ui: [],
    commands: [],
    capabilities: [],
    control: [],
    cli: [],
    lifecycle: [],
    diagnostics: [],
    services: [],
    runtime: [],
    presentations: [],
  };
  for (const key of FLAT_REGISTER_KEYS) {
    const names = registerNames(declared, key, id);
    for (const name of names) {
      NAME_RULES[key]?.(name, id);
    }
    flat[key] = names;
  }
  const prompts = structuredItems(declared, 'prompts', id) as readonly KernelPluginPromptSection[];
  const interceptors = structuredItems(
    declared,
    'interceptors',
    id,
  ) as readonly KernelPluginInterceptor[];
  const registers: KernelPluginRegistrations = Object.freeze({ ...flat, prompts, interceptors });
  if (registers.ui.length > 1) {
    throw invalid(`插件 ${id} 只能声明一个前端入口；请在包内聚合界面贡献。`);
  }
  // **全空按全集算**：漏掉新加的那一档，等于那一档白加（一个只贡献专家的包仍被拒）。
  if (KERNEL_REGISTER_KEYS.every((key) => (registers[key]?.length ?? 0) === 0)) {
    /*
     * **全空即拒**，而且拒的理由恰恰不是"它没用"：把模块拉进本进程这个动作
     * 本身就会跑它的顶层代码，一个什么都不注册的包照样能在本进程里做任何事。
     * 那种包正是最该被看一眼的，而一份空声明让确认卡片无话可说——
     * 门禁于是退化成"你信不信它"。
     *
     * （这里不写出那个动态加载表达式的字面形态：`node-plugin-source.test.ts` 有一条
     * 跳闸用例扫本文件的源码，确认审计路径上不存在任何加载插件代码的手段。
     * 那条跳闸是对的，不该为一句注释放松它。）
     */
    throw invalid(
      `插件 ${id} 的 registers 一档都没填（可选：${KERNEL_REGISTER_KEYS.join(' / ')}）：` +
        '一个什么都不注册的包没有存在的理由，而它照样会在加载时跑自己的顶层代码——' +
        '确认卡片对着一份空声明说不出任何东西。',
    );
  }
  return registers;
}

/**
 * 解析一份**内核插件**清单。入参同样是包描述全文。
 *
 * "入口不得越出包根"那道判定只写一份（`parseEntry`）：写两份必然漂移，
 * 而这一条漂松的后果是拿包外的文件冒充入口。
 */
export function parseKernelPluginManifest(packageText: string): KernelPluginManifest {
  const pkg = parseJson(packageText);
  const id: PluginId = requiredString(pkg, 'name', '包描述');
  const version = requiredString(pkg, 'version', '包描述');

  const declared = pkg[PLUGIN_KERNEL_MANIFEST_FIELD];
  if (declared === undefined) {
    // 没有这个字段的包**不是内核插件**。返回一份"空声明"等于把「装了个包」
    // 悄悄变成「装了个没人看过声明的内核插件」。
    //
    // **单独一个码**（不是 `manifest-invalid`）：`<home>/plugins/` 是用户手放东西的
    // 目录，里面可能躺着退役之前装的旧插件、随手拷进去的 npm 包、或一个解压残骸，
    // 它们在这里必然一个都读不出这个字段——把"它不是插件"报成"它的清单坏了"，
    // 等于每次启动都为它们各留一条指向虚空的错误痕。
    throw new PluginError(
      'not-kernel-plugin',
      `包 ${id} 的描述里没有 ${PLUGIN_KERNEL_MANIFEST_FIELD} 字段，它不是一个内核插件。`,
    );
  }
  const raw = asObject(declared, `${PLUGIN_KERNEL_MANIFEST_FIELD} 字段`);
  const unknownKeys = Object.keys(raw).filter(
    (key) => !(KERNEL_DECLARATION_KEYS as readonly string[]).includes(key),
  );
  if (unknownKeys.length > 0) {
    throw invalid(
      `插件 ${id} 的内核清单里有不认识的键：${unknownKeys.join(' / ')}；可选：${KERNEL_DECLARATION_KEYS.join(' / ')}。`,
    );
  }

  return Object.freeze({
    id,
    version,
    entry: parseEntry(raw),
    registers: parseRegistrations(raw, id),
  });
}
