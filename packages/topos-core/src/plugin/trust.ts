/**
 * D7 授信门禁的**判定层**：账本 + 一份内容摘要 → 这次该不该放行。
 *
 * ## 它挡的是一条真实的路，不是假想威胁
 *
 * `.topos` 已经对模型开放可写。第一道闸在：可写根是**列举**出来的（今天只有
 * `themes`），`bin` / `plugins` / `users` / `config.json` 从未被包含，因此 `Write`/`Edit`
 * 写不进 `plugins/`，有跳闸用例守着。**但 `Bash` 在 `danger-full-access` 下没有硬拦**
 * （已记在 `topos-runtime-home-access/tasks.md` 的已知口子里）。于是这条路是通的：
 * 用户选完全访问档 → 模型往 `plugins/` 写一个包 → 下次启动它就与 core 同权限。
 *
 * 因此运行时装载必须配一道授信，照 `skill_install` 的既有形态：装一份技能等于让模型
 * 改自己此后的行为指引，而**内核级插件更进一步——它改的是运行时本身**。
 *
 * ## 四条裁决
 *
 *  1. **拒绝是默认。** 没有记录就不加载，不是"加载了再问"。`import()` 会跑插件的
 *     顶层代码，"加载了再问"这句话在物理上就是"跑完了再问"。
 *  2. **记录带内容摘要。** 内容变了要重新确认——否则"确认过一次"就成了永久后门。
 *     摘要范围见 `node/kernel-plugins.ts`（整棵目录树，含依赖）。
 *  3. **一个 id 只留一条记录**（{@link upsertTrustRecord}）。留历史记录等于把内容
 *     改回旧版本变成一条免确认的路。
 *  4. **账本自己在保护区里**（{@link assertTrustLedgerProtected}）。
 *
 * ## 沙箱在这里一个字都不参与
 *
 * 内核级插件按定义就在沙箱之外——它与 core 同进程同权限，没有可施加限制的边界。
 * 闸口只有授信这一道。写死这一句是为了挡住将来那句「反正有沙箱兜着」：没有。
 */
import path from 'node:path';

import type { AgentHomeLayout } from '../scope/home.js';
import { runtimeCriticalReason } from '../scope/runtime-access.js';

import {
  PluginError,
  type KernelPluginInterceptor,
  type KernelPluginPromptSection,
  type KernelPluginRegistrations,
  type PluginId,
} from './types.js';

/**
 * 账本里的一条：**这个 id、这份内容**，人在这一刻点过头。
 *
 * `registers` 是留痕不是判据——判据只有 `digest`。存它是为了让账本本身能回答
 * "当初批的是什么"，而不必回去重新算一遍插件的声明。
 */
export interface PluginTrustRecord {
  readonly id: PluginId;
  /** 内容摘要，形如 `sha256:<hex>`。 */
  readonly digest: string;
  readonly approvedAt: number;
  readonly registers: KernelPluginRegistrations;
}

/**
 * 判定结果。**三态而不是布尔**：`unknown` 与 `changed` 对加载的处置相同（都要问），
 * 但问法必须不同——"这是个没见过的插件"和"你批过的那个插件内容变了"对用户
 * 是完全不同的两件事，合成一个布尔就只能问出前一句。
 */
export type PluginTrustVerdict =
  | { readonly kind: 'trusted' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'changed'; readonly approvedDigest: string };

export function pluginTrustVerdict(
  records: readonly PluginTrustRecord[],
  id: PluginId,
  digest: string,
): PluginTrustVerdict {
  const found = records.find((one) => one.id === id);
  if (found === undefined) {
    return { kind: 'unknown' };
  }
  return found.digest === digest
    ? { kind: 'trusted' }
    : { kind: 'changed', approvedDigest: found.digest };
}

/**
 * **把一次点头收回去**：账本里删掉这个 id 的记录。
 *
 * 撤销之后 {@link pluginTrustVerdict} 对它的答案回到 `unknown`——与"从未批过"
 * **同一个结论**，因此下一次加载会重新停在那道闸前面。这不是巧合：撤销要的正是
 * 这件事，所以这里不需要第四种判定，删掉记录就够了。
 *
 * **幂等**：本来就不在账本里时原样返回。一次撤销撞上另一处刚删过的并发写入，
 * 正确的处置是"结果一样"而不是抛——调用方对着一个已经不存在的授信无事可做。
 *
 * 与 {@link upsertTrustRecord} 成对：两者都不碰 I/O，落盘由 `PluginTrustStore` 那一侧做。
 */
export function removeTrustRecord(
  records: readonly PluginTrustRecord[],
  id: PluginId,
): readonly PluginTrustRecord[] {
  return Object.freeze(records.filter((one) => one.id !== id));
}

/** 一个 id 只留一条记录：留着旧的等于"内容改回去"是一条免确认的路（裁决 3）。 */
export function upsertTrustRecord(
  records: readonly PluginTrustRecord[],
  next: PluginTrustRecord,
): readonly PluginTrustRecord[] {
  return Object.freeze([...records.filter((one) => one.id !== next.id), next]);
}

// ── 账本的落盘格式 ────────────────────────────────────────────────────────

export const PLUGIN_TRUST_LEDGER_FILE = 'plugin-trust.json';
/** 账本格式版本。**认不出就拒绝**，不当成"没有记录"。 */
export const PLUGIN_TRUST_LEDGER_VERSION = 1;

function invalid(message: string, cause?: unknown): PluginError {
  return new PluginError('manifest-invalid', message, cause === undefined ? undefined : { cause });
}

function requiredString(raw: Record<string, unknown>, field: string): string {
  const value = raw[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw invalid(`授信账本的记录缺少 ${field}，或它不是非空字符串。`);
  }
  return value;
}

function nameArray(raw: unknown, field: string): readonly string[] {
  if (raw === undefined) {
    return Object.freeze([]);
  }
  if (!Array.isArray(raw) || raw.some((one) => typeof one !== 'string')) {
    throw invalid(`授信账本的记录里 ${field} 不是字符串数组。`);
  }
  return Object.freeze([...(raw as string[])]);
}

/**
 * 结构化两档（`prompts` / `interceptors`）的回读。
 *
 * 与 `nameArray` 同一条纪律——**坏了就抛，不静默丢弃那一项**：一条被丢掉的声明
 * 意味着用户当初点头时看见过、而下次启动看不见的东西，那正是这道闸最不该有的
 * 失衡方向。`withWhen` 区分两档：`prompts` 每项多一个 `when`。
 */
function structuredArray(
  raw: unknown,
  field: string,
  withWhen: boolean,
): readonly { readonly id: string; readonly order: number; readonly when?: string }[] {
  if (raw === undefined) {
    return Object.freeze([]);
  }
  if (!Array.isArray(raw)) {
    throw invalid(`授信账本的记录里 ${field} 不是数组。`);
  }
  return Object.freeze(
    raw.map((one) => {
      const entry = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>;
      if (typeof entry.id !== 'string' || entry.id.trim() === '') {
        throw invalid(`授信账本的记录里 ${field} 有一项缺少 id。`);
      }
      if (typeof entry.order !== 'number' || !Number.isInteger(entry.order)) {
        throw invalid(`授信账本的记录里 ${field} 的 ${entry.id} 缺少整数 order。`);
      }
      if (!withWhen) {
        return Object.freeze({ id: entry.id, order: entry.order });
      }
      if (typeof entry.when !== 'string' || entry.when.trim() === '') {
        throw invalid(`授信账本的记录里 ${field} 的 ${entry.id} 缺少 when。`);
      }
      return Object.freeze({ id: entry.id, order: entry.order, when: entry.when });
    }),
  );
}

function parseRecord(value: unknown): PluginTrustRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid('授信账本的记录不是对象。');
  }
  const raw = value as Record<string, unknown>;
  const approvedAt = raw.approvedAt;
  if (typeof approvedAt !== 'number' || !Number.isFinite(approvedAt)) {
    throw invalid('授信账本的记录缺少 approvedAt，或它不是有限数字。');
  }
  const registers = (
    typeof raw.registers === 'object' && raw.registers !== null ? raw.registers : {}
  ) as Record<string, unknown>;
  return Object.freeze({
    id: requiredString(raw, 'id'),
    digest: requiredString(raw, 'digest'),
    approvedAt,
    /*
     * **每一档都要在这里出现一次。**
     *
     * 写是整体 `JSON.stringify`（`serializeTrustLedger`），读是逐字段挑——两边一
     * 分家，新加的档就成了"写得进、读不回"：那条记录落盘时是全的，回读之后少一半，
     * 现象是批过的插件下次启动显示成"它没声明过专家"，而没有任何一处会报错。
     * `trust.test.ts` 有一条往返用例钉着这件事。
     */
    registers: Object.freeze({
      tools: nameArray(registers.tools, 'registers.tools'),
      events: nameArray(registers.events, 'registers.events'),
      experts: nameArray(registers.experts, 'registers.experts'),
      ui: nameArray(registers.ui, 'registers.ui'),
      commands: nameArray(registers.commands, 'registers.commands'),
      connectors: nameArray(registers.connectors, 'registers.connectors'),
      ...(registers.mcpConnectors === undefined
        ? {}
        : { mcpConnectors: nameArray(registers.mcpConnectors, 'registers.mcpConnectors') }),
      /*
       * 结构化两档回读时也逐档挑，理由同上一段；**但它们不能用 `nameArray`**
       * ——那条判据要的是字符串数组，而这两档每一项是 `{ id, order }`（`prompts`
       * 还多一个 `when`）。用错判据的后果不是报错，是把一批合法记录判成"账本坏了"，
       * 而那正是本文件下面刚说过的、最不该发生的那种误判。
       */
      prompts: structuredArray(
        registers.prompts,
        'registers.prompts',
        true,
      ) as readonly KernelPluginPromptSection[],
      interceptors: structuredArray(
        registers.interceptors,
        'registers.interceptors',
        false,
      ) as readonly KernelPluginInterceptor[],
    }),
  });
}

/**
 * 读账本。**坏了就抛，不退化成空表。**
 *
 * 空表看起来只是"全部要重新确认"（吵，但安全），可它同时掩盖了一次篡改：
 * 一个被改坏的账本与一个被清空的账本在现象上完全一样，而后者正是攻击者
 * 想要的中间态——先把账本弄坏，再赌用户对着弹窗按同意。
 *
 * **文件不存在**不走这里：那是首次运行的正常状态，由存储那一层返回空表。
 */
export function parseTrustLedger(text: string): readonly PluginTrustRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw invalid('授信账本不是合法 JSON。', error);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw invalid('授信账本的顶层不是对象。');
  }
  const raw = parsed as Record<string, unknown>;
  if (raw.version !== PLUGIN_TRUST_LEDGER_VERSION) {
    throw invalid(
      `授信账本的版本是 ${JSON.stringify(raw.version)}，本运行时只认 ${PLUGIN_TRUST_LEDGER_VERSION}。`,
    );
  }
  if (!Array.isArray(raw.records)) {
    throw invalid('授信账本的 records 不是数组。');
  }
  return Object.freeze(raw.records.map(parseRecord));
}

export function serializeTrustLedger(records: readonly PluginTrustRecord[]): string {
  return `${JSON.stringify({ version: PLUGIN_TRUST_LEDGER_VERSION, records }, null, 2)}\n`;
}

// ── 账本的落点 ────────────────────────────────────────────────────────────

/**
 * 账本落在 `<home>/users/plugin-trust.json`。
 *
 * ## 为什么在 `users/` 底下，而不是 `plugins/` 里
 *
 * **不能与它守的东西同处一地**：账本若在 `plugins/` 里，能写插件目录的人一次写入
 * 就同时拿到了代码与它的许可证。`users/` 在保护名单里的理由是"审计链的根——
 * 它可写就等于历史可以被改，而改过之后没有任何地方看得出来"，这句话对授信记录
 * **一字不差地成立**，因此不是借地方放，是同一类东西放在同一个保护区。
 *
 * ## 一处如实的代价
 *
 * 本轮没有给它在 `scope/runtime-access.ts` 里单开一条命名条目（那份名单本轮由
 * 另一路在改，两边同时动必然撞车）。因此它的保护来自 `users` 那一整条：那条若
 * 将来被收窄成只护 `users/<uid>/`，这份账本就会失去覆盖。
 * **{@link assertTrustLedgerProtected} 是这件事出声的地方**——失去覆盖的那一刻
 * 运行时当场拒绝加载任何插件，而不是默默信任一份可写的账本。
 */
export function pluginTrustLedgerPath(layout: AgentHomeLayout): string {
  return path.join(layout.usersDir, PLUGIN_TRUST_LEDGER_FILE);
}

/**
 * 账本必须落在**模型改不动**的地方，否则它自己就是那个后门。
 *
 * 判定**复用** `runtimeCriticalReason`——不在这里另写一份"哪些路径受保护"。
 * 两套路径判定必然漂移，而漂移的方向永远是更松（本仓已经为这条吃过亏）。
 * 数据根之外的路径同样拒绝：那份名单只在数据根内生效，外面它一个字都保不住。
 */
export function assertTrustLedgerProtected(layout: AgentHomeLayout, ledgerPath: string): void {
  if (runtimeCriticalReason(layout.root, ledgerPath) === undefined) {
    throw new PluginError(
      'trust-ledger-exposed',
      `插件授信账本落在 ${ledgerPath}，而那里不在运行时保护名单之内——` +
        '一份模型改得动的授信账本等于没有授信：它可以给自己写一条记录。' +
        '把账本挪回保护区（缺省是 <AGENT_HOME>/users/），或先把那条保护补上。',
    );
  }
}

// ── 接缝 ──────────────────────────────────────────────────────────────────

/** 账本的读写口。**存储细节不进判定层**，Node 实现见 `node/kernel-plugins.ts`。 */
export interface PluginTrustStore {
  /** 全部记录。**没有账本是正常状态**（首次运行），返回空表。 */
  read(): Promise<readonly PluginTrustRecord[]>;
  /** 记下一次点头。同 id 覆盖。 */
  approve(record: PluginTrustRecord): Promise<void>;
  /**
   * **收回一次点头**：删掉这个 id 的记录，下一次加载重新停在闸前。
   *
   * 与 `approve` 成对。少了它，这一档「与 core 同进程、同权限、不受沙箱限制」的
   * 插件就是**装上了再也拿不下来**——用户对一段自己已经不再信任的代码毫无办法，
   * 而那正是这道闸存在的理由的反面。
   *
   * **幂等**：本来就没有那条记录时什么都不做，不抛。
   */
  revoke(id: PluginId): Promise<void>;
}

/** 交给用户过目的一次确认。**每一项都是机器事实**，理由见 {@link PluginTrustPrompt}。 */
export interface PluginTrustRequest {
  readonly id: PluginId;
  /** 来源路径：它到底是磁盘上的哪一个目录。 */
  readonly root: string;
  readonly digest: string;
  /** 它声明要注册什么。用户看不到这个，确认就是走过场。 */
  readonly registers: KernelPluginRegistrations;
  /** 之前批过的摘要；有值即"内容变了"，没有即"第一次见"。 */
  readonly approvedDigest?: string | undefined;
}

/**
 * 当场确认的通道。**它不是 agent 的 `ask`（`InputResponder`），这是有意的。**
 *
 * 两条理由，各自单独就足够：
 *
 *  1. **时序上没有那条通道。** `ask` 是从 `RunChannel` 派生出来的（见命令行组合根的
 *     `respondersOf`），也就是说它要等一次运行的应答通道建起来才存在；而插件加载
 *     必须发生在**造 agent 之前**——它注册的工具与提示词段要先在，模型才看得见。
 *     把确认挂在 `ask` 上，等于让门禁依赖一个那一刻还不存在的东西。
 *  2. **不该与模型共用一条通道。** `ask` 那条路上跑的是模型发起的提问，措辞由模型
 *     控制。而这道闸防的正是"模型给自己装了个插件"。让被防的那一方参与自己的
 *     准入流程，是把审批器交给申请人（`skill_install` 的注释里已经写过同一条：
 *     弹窗的说服力不能由模型控制）。
 *
 * 因此它是**宿主自己的确认路径**：命令行在造运行时之前走终端提问，桌面端走一次
 * 启动期的对话框。宿主给不出这条通道时**什么都不加载**——没有人可问，就没有人点头。
 */
export type PluginTrustPrompt = (request: PluginTrustRequest) => Promise<boolean>;
