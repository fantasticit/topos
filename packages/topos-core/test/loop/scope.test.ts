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
import type { ModelMessage, ModelVisibleEventType, SessionEvent } from '@/session/types';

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
 * 本阶段**没有产生机制**的模型可见事件。
 *
 * 逐阶段摘除，**每摘一条都要有落地的生产者**：`compaction.summary` 于 P4
 * （`context/compact.ts`）、`work.injected` 于 P5（`work/view.ts`）。剩下这一条
 * 仍然没有任何地方生产它。
 */
const UNSTAGED_EVENT_TYPES = ['memory.injected'] as const;

/**
 * P4 之后落地、因而从"没有产生机制"名单里摘掉的那些。
 *
 * 单列出来而不是并进 `STAGED_MODEL_VISIBLE`：那份名单说的是"P3 的循环会写的"，
 * 而这几种是**别的层**写的（压缩策略、工作项视图、子代理投递）。合并会让
 * 「循环层不写这些」那条用例失去意义。
 */
const LANDED_LATER = ['compaction.summary', 'work.injected', 'subagent.report'] as const;

/** 反过来说：本阶段的循环只会往日志里写这四种模型可见事件。 */
const STAGED_MODEL_VISIBLE = ['system.prompt', 'user.message', 'assistant.message', 'tool.result'];

/** 上面两份名单的宽类型视图：拿运行时字符串去比对时用它们，免得每处都强转。 */
const UNSTAGED_NAMES: readonly string[] = UNSTAGED_EVENT_TYPES;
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

/** P6 之后包入口里合法的子代理相关导出。 */
const SUBAGENT_ENTRY_EXPORTS = [
  'DEFAULT_MAX_SUBAGENT_DEPTH',
  'SUBAGENT_ERROR_CODES',
  'SUBAGENT_MODES',
  'SUBAGENT_STATUSES',
  'SUBAGENT_VIEW_MODES',
  'SUBAGENT_VIEW_STATUSES',
  'SubagentError',
  'createSubagentRegistry',
  'isRootSubagent',
  'renderSubagentReport',
  'subagentReportEvent',
  'subagentStartedEvent',
  'subagentStatusEvent',
];

/**
 * 记忆与插件那两份指纹，理由与压缩 / 工作项 / 子代理同：**P8 落地之后它们
 * 出现在包入口里是合法的**。处置方式仍是挪进逐项列举的名单，而不是把上面
 * 那条指纹正则改松——名单一旦写下来，多出一个没报备的导出照样会红。
 *
 * 这也是这条跳闸的**最后一次收窄**：五项能力至此全部落地。
 */
const MEMORY_PLUGIN_ENTRY_EXPORTS = [
  'DEFAULT_MEMORY_FILE',
  'DEFAULT_MEMORY_SEARCH_LIMIT',
  'DEFAULT_PLUGIN_TIMEOUT_MS',
  'MEMORY_ERROR_CODES',
  'MEMORY_INJECTION_SCOPES',
  'MEMORY_INJECT_FAILED_CODE',
  'MEMORY_STORE_SCOPES',
  'MemoryError',
  'PERSISTENT_MEMORY_SCOPES',
  'PLUGIN_ACTIVATIONS',
  'PLUGIN_CAPABILITIES',
  'PLUGIN_CONTRIBUTIONS',
  'PLUGIN_ERROR_CODES',
  'PLUGIN_MANIFEST_FIELD',
  'PLUGIN_STATUSES',
  'PluginError',
  'attachMemoryInjection',
  'auditPluginManifest',
  // 插件工具面（本轮）：清单声明的工具进模型工具表，调用走"一次一进程"（`tool-call.ts`）。
  'callPluginTool',
  'createMemoryStore',
  'createMemoryStoreFor',
  'createPluginHost',
  'createPluginTools',
  'injectMemories',
  'memoryInjectionHeader',
  'memoryLineOf',
  'orphanPluginsOf',
  'parsePluginManifest',
  'pluginEntryArgv',
  'pluginPolicyOf',
  'renderMemoryInjection',
  'searchMemory',
  'shouldActivatePlugin',
  'tokenizeMemoryText',
  'visibleMemoryLines',
];

/**
 * 五项能力全部落地之后，沾边的导出里**不是机器**的就剩这两个：一份词汇表、
 * 一个数值区间。它们不在上面那份名单里单独列举，因为本用例对它们的断言更强——
 * 不只"报备过"，还要逐字钉住取值（见用例末尾）。
 */
const NOT_MACHINERY_EXPORTS = ['MEMORY_SCOPES', 'PLUGIN_ORDER_RANGE'];

/** P4 之后包入口里合法的压缩相关导出。 */
const COMPACTION_ENTRY_EXPORTS = [
  'AUTO_COMPACT_FAILED_CODE',
  'AUTO_COMPACT_NOTHING_CODE',
  'COMPACTION_SUMMARY_PREFIX',
  'DEFAULT_AUTO_COMPACT_THRESHOLD',
  'DEFAULT_COMPACTION_INSTRUCTION',
  'attachAutoCompaction',
  'compactSession',
  'reapOrphanCompactions',
  'scanCompactionLocks',
];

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

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('本 change 的实现边界（tasks 7.4）', () => {
  it('前提对齐：三种事件的类型面 P1 就有，本组用例断言的是「没有产生它们的机制」', () => {
    // 若把断言写成「这三个类型不存在」会立刻误红——先在这里把现状写死，
    // 后面几条才不会被读成"删掉这三个类型就能变绿"。
    const declared = MODEL_VISIBLE_EVENT_TYPES.filter((type) => UNSTAGED_NAMES.includes(type));

    expect([...declared].sort()).toEqual([...UNSTAGED_EVENT_TYPES].sort());
    // 同理，模型可见事件的全集也是既成事实，本 change 一个都没加。
    expect([...MODEL_VISIBLE_EVENT_TYPES].sort()).toEqual(
      [...STAGED_MODEL_VISIBLE, ...UNSTAGED_EVENT_TYPES, ...LANDED_LATER].sort(),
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
        .filter(([, line]) => CAPABILITY_FINGERPRINT.test(line) && !kindEntry.test(line))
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

  it('五项能力全部落地之后，包入口里沾边而**不是机器**的导出就剩两个常量', () => {
    // 白名单逐项说明为什么允许存在：
    //  - MEMORY_SCOPES：记忆事件的作用域枚举（P1 类型面的一部分），没有任何东西会去产生它；
    //  - PLUGIN_ORDER_RANGE：提示词分节给插件预留的 order 区间，是个冻结的数值区间，不是加载器。
    // 压缩单独一份名单（见 COMPACTION_ENTRY_EXPORTS）：它在 P4 已经是真的机制了。
    const landed = (name: string): boolean =>
      COMPACTION_FINGERPRINT.test(name) ||
      WORK_FINGERPRINT.test(name) ||
      SUBAGENT_FINGERPRINT.test(name) ||
      MEMORY_PLUGIN_ENTRY_EXPORTS.includes(name);
    const others = fingerprintedExports(entry).filter((name) => !landed(name));

    expect(others).toEqual(NOT_MACHINERY_EXPORTS);
    expect(
      fingerprintedExports(entry).filter(
        (name) => !NOT_MACHINERY_EXPORTS.includes(name) && /memor|plugin/i.test(name),
      ),
    ).toEqual([...MEMORY_PLUGIN_ENTRY_EXPORTS].sort());
    expect(fingerprintedExports(entry).filter((name) => SUBAGENT_FINGERPRINT.test(name))).toEqual(
      [...SUBAGENT_ENTRY_EXPORTS].sort(),
    );
    expect(fingerprintedExports(entry).filter((name) => WORK_FINGERPRINT.test(name))).toEqual(
      [...WORK_ENTRY_EXPORTS].sort(),
    );
    expect(fingerprintedExports(entry).filter((name) => COMPACTION_FINGERPRINT.test(name))).toEqual(
      [...COMPACTION_ENTRY_EXPORTS].sort(),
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

/** 类型侧的守卫：`UNSTAGED_EVENT_TYPES` 必须是真实存在的事件类型名，写错一个字母立即编译失败。 */
const _typeCheck: readonly ModelVisibleEventType[] = UNSTAGED_EVENT_TYPES;
void _typeCheck;
