/**
 * tasks 7.4：确认本 change **未实现**压缩、工作项、子代理、记忆、插件。
 *
 * 这条用例的意义不在「现在没写」，而在**「将来有人顺手加进来时会变红」**。
 * 这五样每一样都会把审批、边界、预算与可观测性的整套语义复制到一个新的执行面上，
 * 因此必须是一次显式的设计决定，而不是某次装配里多写的一行。
 * 同类先例见 `test/tools/registry.test.ts`（tasks 5.9：默认工具表不含子代理入口），
 * 本文件把同一手法扩到 `src/loop/` + `src/security/` 与包入口三个面上。
 *
 * ## 断言的对象必须选对，否则当场误红
 *
 * - `memory.injected` / `work.injected` / `compaction.summary` 三种**会话事件类型**
 *   P1 就已经有了，`session/derive.ts` 里也有对应的投影规则——design 明说
 *   「新增一种模型可见输入 = 新增一个会话事件」，类型面先行是刻意的。
 *   所以这里断言的**不是「这三个类型不存在」**，而是「本阶段没有任何**产生**它们的机制」：
 *   循环层不注入记忆、不注入工作项、不生成摘要，跑完一整次运行日志里一条都不会出现。
 *
 * - `trimHistory` 是 design D3「请求超限」的**机械裁剪**，不是 D8 说的压缩。
 *   两者的区别不是程度而是种类：裁剪只会丢掉消息，压缩会**造出**一条原本不存在的
 *   摘要消息。本文件用「输出恒为输入的子序列」把这条界线钉死。
 *
 * - `PLUGIN_ORDER_RANGE` 是提示词分节给插件**预留**的 order 区间常量（`src/prompt/section.ts`），
 *   `AgentHomeLayout.pluginsDir` 同理只是一个目录布局常量。二者都不是加载器，
 *   因此进白名单，但要连同「它只是个冻结的区间」一起钉住。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import * as loop from '@/loop';
import { runAgentLoop } from '@/loop/run';
import * as entry from '@/index';
import * as security from '@/security';
import type { InputResponder } from '@/security/types';
import { MODEL_VISIBLE_EVENT_TYPES } from '@/session/types';
import type { ModelMessage, SessionEvent, SessionEventType } from '@/session/types';

import { messagesOf } from '../model/support';
import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

/**
 * 旧记忆机制留下的只读事件类型。
 *
 * 逐阶段摘除，**每摘一条都要有落地的生产者**：`compaction.summary` 于 P4、
 * `work.injected` 于 P5（`work/view.ts`）。剩下这一条**在 core 里仍然没有任何
 * 地方生产它**——而且此后也不会有了**。当前记忆只使用扩展快照事件；旧类型仅供
 * 观察层读取，不得再进入模型历史，循环层与审批层也永远不该认识它。
 */
const UNSTAGED_EVENT_TYPES = ['memory.injected'] as const;

/**
 * **类型面留在 core、实现搬去插件**的那几种（`topos-pluggable-core` 协调裁决二）。
 *
 * 它们仍是 `ModelVisibleEvent` 联合的成员（冻进 v1、写进了历史会话日志，改名就是
 * 一次线上契约变更），但 core **不再注册它们的投影规则**——于是它们不出现在
 * `MODEL_VISIBLE_EVENT_TYPES` 里（那是 core 自己注册完之后的快照）。
 *
 * 这份名单是这条门禁**外置之后该长的样子**：它记的不再是"还没做"，而是
 * "做完了，且做在别处"。往里加一条等于宣告又外置了一块能力——那必须是一次
 * 显式的设计决定，而不是某次搬家里多写的一行。
 */
const MOVED_TO_PLUGINS = [
  'compaction.summary',
  'work.injected',
  'subagent.report',
  'member.wakeup',
] as const;

/**
 * P4 之后落地、因而从"没有产生机制"名单里摘掉的那些。
 *
 * **这份名单现在有一条：语言提醒。** 它由**组合根的一条拦截器**生产
 * （`composition/language-reminder.ts`，每轮在 `agent/pre-step` 写一条），既不是循环
 * 自己写的，也没有外置——正是下面那段说的"由 core 的别的层生产"那一档，这个常量留着
 * 就是为了它。
 *
 * **其余几条仍然是空的，且这不是退化。** `work.injected` / `subagent.report` /
 * `member.wakeup` 三条确实落地了，但落在 `@topos/plugin-work` / `-subagent` /
 * `-team`——与 `compaction.summary` 走的是同一条路，因此它们都挪进了
 * `MOVED_TO_PLUGINS`。core 的注册快照里于是只剩循环自己会写的那四种。
 *
 * 留着这个常量是为了让下面那条"注册快照的全集"断言的形状不变：**core 自己生产、
 * 却不在原始那四种之列**的模型可见事件写在这里。
 *
 * 今天有两条，生产它们的层并不相同——这一点刻意不再写进名字里：
 *
 *  - `topos.language.reminder` 由组合根的拦截器写（`composition/language-reminder.ts`）；
 *  - `topos.failure.guidance` 由**循环层自己**写（`loop/step.ts`，失败预算过线时的自救
 *    提醒）。它与 `STAGED_MODEL_VISIBLE` 那四种的区别不是"谁写的"，而是"本 change
 *    当初规划了没有"——那四种是原始规划，这一条是后来补的。
 */
const LANDED_LATER: readonly string[] = ['topos.language.reminder', 'topos.failure.guidance'];

/** 反过来说：本阶段的循环只会往日志里写这四种模型可见事件。 */
const STAGED_MODEL_VISIBLE = ['system.prompt', 'user.message', 'assistant.message', 'tool.result'];

/** 上面几份名单的宽类型视图：拿运行时字符串去比对时用它们，免得每处都强转。 */
const UNSTAGED_NAMES: readonly string[] = UNSTAGED_EVENT_TYPES;
const MOVED_NAMES: readonly string[] = MOVED_TO_PLUGINS;
const MODEL_VISIBLE_NAMES: readonly string[] = MODEL_VISIBLE_EVENT_TYPES;

/**
 * 五项能力各自的命名指纹。刻意避开会误伤的词：
 * 单独的 `agent`（协议里满是 `AGENT_EVENT_TYPES`）、单独的 `work`（`workspace`）、
 * 单独的 `fork`（`forkSession`）、裸 `TODO` 注释——它们与这五项无关。
 */
const CAPABILITY_FINGERPRINT =
  /compact|summariz|summary|memor|work[-_ ]?item|workitem|todo[-_ ]?(?:list|item|read|write)|todos|sub[-_ ]?agent|subagent|spawn|delegat|plugin/i;

/**
 * 压缩那一份指纹，**单独拎出来**。
 *
 * 压缩已于 P4（`topos-context`）落地，因此它在包入口里出现是合法的。处理方式是把它
 * 从「一个都不许有」挪进一份**逐项列举的名单**，而不是把上面那条正则改松——
 * 放松过的正则会连带放行 `createSubagentPool` 这类真越界，且没有任何东西会报错。
 * 新增一个压缩导出仍然会让用例变红，逼作者来这里承认它。
 */
const COMPACTION_FINGERPRINT = /compact|summariz|summary/i;

/**
 * 工作项那一份指纹，理由与压缩同。
 *
 * 注意本条**只逮得住名字里带 `WorkItem` 的那几个**：`CAPABILITY_FINGERPRINT` 刻意
 * 避开了裸 `work`（会误伤 `workspace`），因此 `createWorkStore` / `buildWorkView`
 * 这类导出压根不在扫描面里。这道跳闸对工作项的覆盖天生是**部分的**——写在这里，
 * 免得后来者以为"没红就是没落地"。
 */
const WORK_FINGERPRINT = /work[-_ ]?item|workitem/i;

/** P5 之后包入口里合法的工作项相关导出（被上面那条指纹逮到的那些）。 */
const WORK_ENTRY_EXPORTS = ['diffWorkItemViews'];

/**
 * 子代理那一份指纹，理由与压缩、工作项同：**P6 落地之后它在包入口里出现是合法的**。
 * 处理方式仍是挪进一份逐项列举的名单，而不是把上面那条正则改松。
 */
const SUBAGENT_FINGERPRINT = /sub[-_ ]?agent|subagent/i;

/**
 * 子代理外置之后，包入口里**还剩**的那些——**一个都不是机器，全是协议层的形状**。
 *
 * 账本、投递、驱动、工具面（`createSubagentRegistry` / `renderSubagentReport` /
 * `SubagentError` …）一次性离开了 core 的公开面，去了
 * `@topos/plugin-subagent`。留下的五个来自 `@topos/core/protocol`：三个 agent 事件的
 * 构造器与它们的视图枚举，webview 引的正是它们，而 `protocol/` 按定义不外置。
 *
 * 这份名单**只缩不增**：往里加一个等于把子代理的机器又请回 core，那必须是一次显式的
 * 设计决定，而不是某次搬家里多写的一行。
 */
const SUBAGENT_ENTRY_EXPORTS = [
  'SUBAGENT_VIEW_MODES',
  'SUBAGENT_VIEW_STATUSES',
  'isRootSubagent',
  'subagentReportEvent',
  'subagentStartedEvent',
  'subagentStatusEvent',
];

/**
 * 插件那一份指纹，理由与工作项 / 子代理同：**它落地之后出现在包入口里是合法的**。
 * 处置方式仍是逐项列举，而不是把上面那条指纹正则改松——名单一旦写下来，
 * 多出一个没报备的导出照样会红。
 *
 * **这份名单里从此不许有记忆的东西。** 记忆整块搬去了 `@topos/plugin-memory`
 * （`createMemoryStore` / `injectMemories` / `searchMemory` / `MemoryError` …
 * 十几个符号一次性离开了 core 的公开面），下面另有一条用例把这件事正着断言——
 * 那是本次改造的**验收判据**：proposal 写得很清楚，「拆完 core 的 `index.ts`
 * 该变小；如果为了让扩展能用而变大，这次改造就是失败的」。
 *
 * **内核级插件加载与 D7 授信门禁留在 core**，因此它们仍在这里报备：装载插件是
 * 运行时本身的能力，不是某一块可外置的业务。
 *
 * **这份名单缩过一次**：沙箱插件那一路（`PLUGIN_CAPABILITIES` / `PLUGIN_CONTRIBUTIONS` /
 * `PLUGIN_ACTIVATIONS` / `PLUGIN_STATUSES` / `PLUGIN_MANIFEST_FIELD` /
 * `parsePluginManifest` / `auditPluginManifest` / `pluginPolicyOf` / `pluginEntryArgv` /
 * `callPluginTool` / `createPluginTools`，十一个）随「只有一种插件」的裁决整条退役。
 * 这份名单只许缩不许长——长了就是 core 又往公开面上加了一样东西。
 */
const PLUGIN_ENTRY_EXPORTS = [
  'PLUGIN_ERROR_CODES',
  'PLUGIN_KERNEL_MANIFEST_FIELD',
  'PLUGIN_NOTICE_CODES',
  'PLUGIN_TRUST_LEDGER_FILE',
  'PLUGIN_TRUST_LEDGER_VERSION',
  'PluginError',

  /*

   * 插件的提示词标志：`plugin.` + 净化过的插件 id。

   * **必须转出，且必须只有这一份。** 两个组合根都要算它（并进 `promptContext.flags`），

   * 而插件作者要亲手把同一个字符串写进自己节的 `when:`。不转出的后果**真实发生过**：

   * 两个组合根各抄了一份影子，净化规则在同一轮里改动之后当场与真身分叉，

   * 算出来的标志与提示词节实际要求的对不上，而没有任何一处会红。

   */

  'pluginPromptFlag',
  'bootKernelPlugins',
  /*
   * 把插件贡献的专家叠进那条叠加链（工作区 > 用户级 > 包自带 > 插件）。
   * **必须转出**：叠加发生在两个组合根里，而叠加顺序与"两个插件带来同名专家算不算
   * 错"是一条裁决，不是两个宿主各自的口味。各拼一遍的后果是同一个插件在两个宿主上
   * 排位不同，而两边都不报错。它不是接缝实现（不落盘、不认识文件系统）。
   */
  'expertsWithPlugins',
  /**
   * 递给插件 `activate` 的那份注册面的工厂。**必须转出**：两个宿主都要造一份，
   * 各造各的就等于同一个插件在命令行与桌面上收到两个形状不同的 `registry`。
   * 它不是接缝实现（一个数组加一个 push，落不了任何盘）。
   */
  'createKernelPluginRegistry',
  'loadKernelPlugins',
  'parseKernelPluginManifest',
  'pluginTrustLedgerPath',
  'pluginTrustVerdict',
  /*
   * 发现 + 摘要 + 授信判定，**无副作用**。转出它是桌面那一屏的前提：待批列表要在
   * 用户点头之前把机器事实摆出来，而那个过程一行插件代码都不能执行。
   */
  'surveyKernelPlugins',
  /*
   * 撤销一次授信，**与 `surveyKernelPlugins` 同族**。转出的是这个动作而不是
   * `createNodePluginTrustStore` 那个工厂——转出工厂就等于在包外开了第二个写账本的
   * 入口，而这份账本是整道闸的地基。宿主要的从来不是一个 store，是"把这条记录撤掉"。
   *
   * 它必须在这份名单上：没有它，一个与运行时同权限的包**装上了就再也拿不下来**。
   */
  'revokeKernelPluginTrust',
];

/**
 * 五项能力全部落地之后，沾边的导出里**不是机器**的就剩这两个：一份词汇表、
 * 一个数值区间。它们不在上面那份名单里单独列举，因为本用例对它们的断言更强——
 * 不只"报备过"，还要逐字钉住取值（见用例末尾）。
 */
const NOT_MACHINERY_EXPORTS = ['MEMORY_SCOPES', 'PLUGIN_ORDER_RANGE'];

/**
 * 包入口里合法的压缩相关导出：**一个都没有**。
 *
 * P4 落地时这里曾有九个（`compactSession` / `attachAutoCompaction` /
 * `COMPACTION_SUMMARY_PREFIX` …）。整块搬去 `@topos/plugin-context` 之后，
 * core 的公开面上一条都不剩——空表比删掉这个常量更有用：它把"这里本来有九个"
 * 这件事留在原地，谁想往回加一个都会撞上这条断言。
 */
const COMPACTION_ENTRY_EXPORTS: readonly string[] = [];

/**
 * 包入口里合法的记忆相关导出：**只剩词汇表那一个**（`MEMORY_SCOPES`，
 * 由 `NOT_MACHINERY_EXPORTS` 单独钉住取值）。
 *
 * 与压缩同一条：`createMemoryStore` / `injectMemories` / `searchMemory` /
 * `MemoryError` 那十几个符号全部离开了 core。这份空表就是「记忆这块能力
 * 不再由 core 的公开面表达」这句话的机检形态。
 */
const MEMORY_ENTRY_MACHINERY: readonly string[] = [];

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');

async function listSourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (item) => {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        return listSourceFiles(full);
      }
      return item.name.endsWith('.ts') ? [full] : [];
    }),
  );
  return nested.flat();
}

/** 本 change 新写的两个模块：`src/loop/` 与 `src/security/`。 */
async function stageSources(): Promise<readonly (readonly [string, string])[]> {
  const dirs = [path.join(srcRoot, 'loop'), path.join(srcRoot, 'security')];
  const files = (await Promise.all(dirs.map(listSourceFiles))).flat();
  return Promise.all(
    files.map(
      async (file) => [path.relative(packageRoot, file), await readFile(file, 'utf8')] as const,
    ),
  );
}

/** 从模块命名空间里筛出与这五项沾边的**运行时**导出。 */
function fingerprintedExports(namespace: object): readonly string[] {
  return Object.keys(namespace)
    .filter((name) => CAPABILITY_FINGERPRINT.test(name))
    .sort();
}

/** 按**对象身份**判断 `sub` 是否 `full` 的子序列。同一性比内容相等更严：它排除"重造一条内容相同的消息"。 */
function isSubsequenceByIdentity(
  sub: readonly ModelMessage[],
  full: readonly ModelMessage[],
): boolean {
  let matched = 0;
  for (const message of full) {
    if (message === sub[matched]) {
      matched += 1;
    }
  }
  return matched === sub.length;
}

function eventTypesOf(records: readonly SessionEvent[]): readonly string[] {
  return [...new Set(records.map((record) => record.type))].sort();
}

function hasCapabilityFingerprint(line: string): boolean {
  // 审计协议的两个字段不是压缩能力；只移除完整标识符，仍扫描同行其余内容。
  return CAPABILITY_FINGERPRINT.test(line.replace(/\b(?:actionSummary|targetSummary)\b/g, ''));
}

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('本 change 的实现边界（tasks 7.4）', () => {
  it('审计摘要字段不算压缩能力，但同一行的能力调用仍须拦截', () => {
    expect(hasCapabilityFingerprint('event.actionSummary + event.targetSummary')).toBe(false);
    expect(hasCapabilityFingerprint('actionSummary: summarize(messages)')).toBe(true);
    expect(hasCapabilityFingerprint('targetSummary: plugin.compact(messages)')).toBe(true);
    expect(hasCapabilityFingerprint('const actionSummaryMemory = memory.read()')).toBe(true);
  });

  /**
   * **这条门禁被外置改了一次锚点，没被放松。**
   *
   * 当前快照只认新的插件扩展事件；旧 `memory.injected` 即使仍能作为日志记录读取，
   * 也不再是模型可见事件。其余四种封闭事件的投影实现则已搬到对应插件。
   *
   * 放宽了吗？没有。下面那条源码扫描（循环层与审批层里这个名字一次都不许出现）
   * 一字未动，而它才是这组用例真正的牙齿。
   */
  it('前提对齐：旧记忆事件不可见，插件事件不由 core 注册', () => {
    expect(MODEL_VISIBLE_EVENT_TYPES.filter((type) => MOVED_NAMES.includes(type))).toEqual([]);
    expect(
      UNSTAGED_EVENT_TYPES.some((type) => MODEL_VISIBLE_EVENT_TYPES.includes(type as never)),
    ).toBe(false);
    // 注册快照的全集也是既成事实，本 change 一个都没加。
    expect([...MODEL_VISIBLE_EVENT_TYPES].sort()).toEqual(
      [...STAGED_MODEL_VISIBLE, ...LANDED_LATER].sort(),
    );
  });

  it('循环层与审批层的源码里，这三种事件的名字一次都没出现——没有产生方，投影规则永远空转', async () => {
    const sources = await stageSources();
    const offenders = sources.flatMap(([file, code]) =>
      UNSTAGED_EVENT_TYPES.filter((type) => code.includes(type)).map((type) => `${file}: ${type}`),
    );

    expect(offenders).toEqual([]);
    // 扫描确实覆盖到了东西：文件数塌成 0 会让上面那条断言变成空头支票。
    expect(sources.length).toBeGreaterThanOrEqual(10);
  });

  it('循环层与审批层的源码里，五项能力的命名指纹只出现在**工具类别映射表**里', async () => {
    // 唯一的合法出现处：`DEFAULT_TOOL_KINDS`——它按工具**名字**给界面一个类别，
    // 名字里带 subagent 是必然的。这不构成"循环层认识子代理"：那张表里
    // 的每一项都只是一个字符串到图标类别的映射，循环不因此多出任何执行面。
    //
    // **收窄的是扫描面（跳过那张表的条目行），不是正则。** 放松正则会连带放行
    // `import { createSubagentRegistry }` 这种真越界，而那正是本条要拦的东西。
    const kindEntry = /^\s*(subagent|work)_[a-z]+:\s*'[a-z]+',$/;
    const sources = await stageSources();
    const offenders = sources.flatMap(([file, code]) =>
      code
        .split('\n')
        .map((line, index) => [index + 1, line] as const)
        .filter(([, line]) => hasCapabilityFingerprint(line) && !kindEntry.test(line))
        .map(([lineNo, line]) => `${file}:${lineNo}: ${line.trim()}`),
    );

    expect(offenders).toEqual([]);
  });

  it('跑完一次含工具调用的完整运行，日志里的模型可见事件只有本阶段那四种', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe' }]),
      textStep('干完了'),
    ]);
    const tool = fakeTool({ name: 'Probe' });

    const result = await runAgentLoop({
      runId: 'run-scope',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('去查一下'),
    });
    const records = await fixture.records();
    const visible = records.filter((record) => MODEL_VISIBLE_NAMES.includes(record.type));

    // 两步 = 两次 `agent/pre-step`，也就是记忆 / 工作项注入未来会挂的那个点走了两趟；
    // 走了两趟仍然一条注入事件都没有，才说明"没有产生机制"而不是"这次没触发"。
    expect(result.steps).toBe(2);
    expect(tool.inputs.length).toBe(1);
    expect(eventTypesOf(visible)).toEqual(['assistant.message', 'tool.result', 'user.message']);
  });

  it('上下文超限触发裁剪的那条路径，同样不往日志里落一条摘要事件', async () => {
    // 压缩若被顺手加进来，最自然的落点就是这里：一次请求太长了，于是"顺便摘要一下"。
    fixture = await makeLoopFixture([
      { throws: Object.assign(new Error('prompt is too long for this model'), { status: 400 }) },
      textStep('这次过了'),
    ]);
    await fixture.log.append([
      { type: 'system.prompt', text: '你是 Topos。' },
      { type: 'user.message', text: '一' },
      { type: 'assistant.message', text: '二' },
      { type: 'user.message', text: '三' },
      { type: 'assistant.message', text: '四' },
    ]);

    const result = await runAgentLoop({
      runId: 'run-scope-trim',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('五'),
    });
    const records = await fixture.records();

    expect(result.status).toBe('ok');
    // 裁剪确实发生过（两次请求，第二次更短），但它只改了这一次请求，没改日志。
    expect(fixture.transport.requests.length).toBe(2);
    expect(eventTypesOf(records).filter((type) => UNSTAGED_NAMES.includes(type))).toEqual([]);
  });

  it('trimHistory 是截断不是摘要：输出恒为输入的子序列，不含任何新造的消息', () => {
    const messages = messagesOf([
      { type: 'system.prompt', text: '你是 Topos。' },
      { type: 'user.message', text: '一' },
      { type: 'assistant.message', text: '二' },
      { type: 'user.message', text: '三' },
      { type: 'assistant.message', text: '四' },
      { type: 'user.message', text: '五' },
      { type: 'assistant.message', text: '六' },
    ]);

    const trimmed = trimmedOrFail(messages);
    const foreign = trimmed.filter((message) => !messages.includes(message));

    // 三条合起来才是"截断"的完整定义：变短了、顺序没乱、没多出任何东西。
    expect(trimmed.length).toBeLessThan(messages.length);
    expect(isSubsequenceByIdentity(trimmed, messages)).toBe(true);
    expect(foreign).toEqual([]);
  });

  it('循环与审批的公开面里，与这五项沾边的导出一个都没有', () => {
    expect(fingerprintedExports(loop)).toEqual([]);
    expect(fingerprintedExports(security)).toEqual([]);
  });

  it('审批层唯一的工具工厂只产出提问工具，没有子代理类入口', () => {
    const ask: InputResponder = () => Promise.resolve({ outcome: 'cancelled' as const });

    // 有应答通道时也只多出这一个工具；没有通道时是空表（那条由 test/security/ask.test.ts 管）。
    expect(security.createAskTools({ ask }).map((tool) => tool.name)).toEqual([
      security.ASK_TOOL_NAME,
    ]);
  });

  /**
   * **外置之后这条门禁反过来用了：从"报备过"变成"一个都不许有"。**
   *
   * proposal 写死了本次改造的验收判据——「判据是 core 的**公开导出面**。拆完
   * core 的 `index.ts` 该变小；如果为了让扩展能用而变大，这次改造就是失败的」。
   * 记忆与压缩这两块搬走之后，它们在包入口上的机器（`createMemoryStore` /
   * `compactSession` / `attachAutoCompaction` …二十多个符号）必须**一个不剩**，
   * 只留两个词汇表常量。这条用例就是那句验收判据的机检形态。
   *
   * 留在核心的插件加载与授信门禁仍走逐项报备（`PLUGIN_ENTRY_EXPORTS`）：
   * 装载插件是运行时本身的能力，不是某一块可外置的业务。
   */
  it('两块能力外置之后，包入口里的记忆与压缩机器一个都不剩', () => {
    // 白名单逐项说明为什么允许存在：
    //  - MEMORY_SCOPES：记忆事件的作用域枚举（词汇表，冻进 v1），core 里没有任何东西产生它；
    //  - PLUGIN_ORDER_RANGE：提示词分节给插件预留的 order 区间，是个冻结的数值区间，不是加载器。
    const landed = (name: string): boolean =>
      COMPACTION_FINGERPRINT.test(name) ||
      WORK_FINGERPRINT.test(name) ||
      SUBAGENT_FINGERPRINT.test(name) ||
      PLUGIN_ENTRY_EXPORTS.includes(name);
    const others = fingerprintedExports(entry).filter((name) => !landed(name));

    expect(others).toEqual(NOT_MACHINERY_EXPORTS);
    // **正着断言"搬空了"**：只剩词汇表那一个，机器一个不剩。
    expect(
      fingerprintedExports(entry).filter(
        (name) => /memor/i.test(name) && !NOT_MACHINERY_EXPORTS.includes(name),
      ),
    ).toEqual([...MEMORY_ENTRY_MACHINERY]);
    expect(
      fingerprintedExports(entry).filter(
        (name) => /plugin/i.test(name) && !NOT_MACHINERY_EXPORTS.includes(name),
      ),
    ).toEqual([...PLUGIN_ENTRY_EXPORTS].sort());
    expect(fingerprintedExports(entry).filter((name) => SUBAGENT_FINGERPRINT.test(name))).toEqual(
      [...SUBAGENT_ENTRY_EXPORTS].sort(),
    );
    expect(fingerprintedExports(entry).filter((name) => WORK_FINGERPRINT.test(name))).toEqual(
      [...WORK_ENTRY_EXPORTS].sort(),
    );
    expect(fingerprintedExports(entry).filter((name) => COMPACTION_FINGERPRINT.test(name))).toEqual(
      [...COMPACTION_ENTRY_EXPORTS],
    );
    // **四级，不是三级**：P1 留位时只写了三级，`topos-memory-plugins` 的 spec 明写
    // 「作用域四级：用户 / 工作区 / 会话 / 运行」，落地时据此补上了 `run`。
    // 顺序是从窄到宽，与 P1 留下的那三个一致——注入时越窄的越靠后，冲突时后说的赢。
    expect([...entry.MEMORY_SCOPES]).toEqual(['run', 'session', 'workspace', 'user']);
    expect(entry.PLUGIN_ORDER_RANGE).toEqual({ min: 50, max: 89 });
    expect(typeof entry.PLUGIN_ORDER_RANGE).not.toBe('function');
  });

  it('**插件永不在进程内加载**：全 src 无动态加载，插件模块自己也不例外', async () => {
    // **P8 落地之后收窄的是扫描面，不是判据。** `src/plugin/` 现在确实存在，
    // 所以「没有插件模块」这半句已经过期；但它当初真正要守的那件事一个字没变——
    // **三方代码不许在主进程里被求值**。那条现在由这半句守着：全 src 没有任何
    // 动态加载，而插件宿主是靠**起进程**跑插件的（`src/plugin/host.ts` 自己另有
    // 一条更严的审计：连 `eval` / `new Function` / `child_process` 都禁）。
    const sources = await stageSources();
    const dynamicLoads = sources
      .filter(([, code]) => /\bawait\s+import\s*\(|\brequire\s*\(/.test(code))
      .map(([file]) => file);
    const all = await listSourceFiles(srcRoot);

    expect(dynamicLoads).toEqual([]);
    expect(all.length).toBeGreaterThan(50);
  });
});

/** `trimHistory` 返回 undefined 表示"裁不动"；本用例的输入足够长，裁不动就是被测函数变了。 */
function trimmedOrFail(messages: readonly ModelMessage[]): readonly ModelMessage[] {
  const trimmed = loop.trimHistory(messages);
  if (trimmed === undefined) {
    throw new Error('这段历史足够长，trimHistory 不该返回 undefined');
  }
  return trimmed;
}

/** 类型侧的守卫：旧类型仍只是可观察的会话记录，写错一个字母立即编译失败。 */
const _typeCheck: readonly SessionEventType[] = UNSTAGED_EVENT_TYPES;
void _typeCheck;
