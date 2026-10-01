/**
 * 模型可见事件的**装配期注册表**（`topos-pluggable-core` D1/D2/D3）。
 *
 * 它替换掉的是三件套里的两件：`MODEL_VISIBLE` 的闭合联合与 `PROJECTORS` 的键穷举。
 * 编译期穷举因此变成装配期强制——不变量的实质（每个模型可见事件都有一条确定的
 * 投影规则）一字未失，失去的只是 TS 的提醒。本文件就是补上那份提醒的三道闸：
 *
 *  1. **没有投影器的类型注册不进来**（签名逼的，不是约定）；
 *  2. **静态扫描**：`ModelVisibleEvent` 联合里的每一支都必须有人注册过投影器——
 *     这条补的正是"编译期穷举"退役之后留下的那个缺口；
 *  3. **D3 的可机检契约**：投影器的输出必须能在事件字段里**逐字**找到。
 *     凭空造出来的包裹文本当场红。
 *
 * 第三件套 `PROVENANCE` 一个字没动：投影器交出的是**纯数据**（`Projection`），
 * 印章由 `derive.ts` 在调用之后盖。扩展永远拿不到那个符号。
 */
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { deriveMessages } from '@/session/derive';
import { assertModelVisibleLogged } from '@/session/invariant';
import {
  MODEL_VISIBLE_DUPLICATE_CODE,
  ModelVisibleRegistryError,
  fabricatedStrings,
  modelVisibleKeys,
  modelVisibleProjectorOf,
  projectionKeyOf,
  registerModelVisibleEvent,
} from '@/session/model-visible';
import type { ExtensionEvent, ModelMessage, SessionEvent } from '@/session/types';
import { isModelVisible } from '@/session/types';
import type { StoredRecord } from '@/store/types';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, offset) => ({ seq: offset + 1, value }));
}

function textsOf(messages: readonly ModelMessage[]): string[] {
  return messages.flatMap((message) =>
    message.content.flatMap((block) => (block.kind === 'text' ? [block.text] : [])),
  );
}

// ── 闸 1：扩展事件走信封，投影器由注册表给 ────────────────────────────────

describe('扩展事件的注册（D1/D2）', () => {
  it('注册了投影器的扩展事件进得了模型历史，且带的是 core 盖的出身戳', () => {
    const key = 'topos-test.greeting';
    const off = registerModelVisibleEvent<ExtensionEvent>(key, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: String(event.payload.text) }],
    }));
    try {
      const history = deriveMessages(
        'sess-ext',
        recorded([
          { type: 'user.message', text: '开工' },
          { type: 'extension', extType: key, payload: { text: '扩展说的话' } },
        ]),
      );

      expect(textsOf(history.messages)).toEqual(['开工', '扩展说的话']);
      // 印章是 core 盖的：这条消息因此过得了不变量校验，而扩展自己造不出这样的对象。
      expect(history.messages[1]?.origin.sourceType).toBe(key);
    } finally {
      off();
    }
  });

  it('没有注册投影器的扩展事件被当作记账事实跳过——core 不解释它', () => {
    const history = deriveMessages(
      'sess-ext',
      recorded([
        { type: 'user.message', text: '开工' },
        { type: 'extension', extType: 'topos-unknown.thing', payload: { text: '没人认得' } },
      ]),
    );

    expect(textsOf(history.messages)).toEqual(['开工']);
    expect(isModelVisible({ type: 'extension', extType: 'topos-unknown.thing', payload: {} })).toBe(
      false,
    );
  });

  it('撤销注册之后那种事件立刻不再进模型历史', () => {
    const key = 'topos-test.transient';
    const off = registerModelVisibleEvent<ExtensionEvent>(key, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: String(event.payload.text) }],
    }));
    const events = recorded([{ type: 'extension', extType: key, payload: { text: '短命' } }]);
    const before = deriveMessages('sess-ext', events);
    off();
    const after = deriveMessages('sess-ext', events);

    expect(textsOf(before.messages)).toEqual(['短命']);
    expect(textsOf(after.messages)).toEqual([]);
  });

  it('同一个键重复注册被拒——后来者悄悄顶掉 core 的投影规则就是伪造', () => {
    const attempt = (): unknown =>
      registerModelVisibleEvent('user.message', () => ({
        kind: 'message',
        role: 'user',
        content: [{ kind: 'text', text: '我说了算' }],
      }));

    expect(attempt).toThrow(ModelVisibleRegistryError);
    expect(attempt).toThrow(new RegExp(MODEL_VISIBLE_DUPLICATE_CODE));
  });

  it('扩展事件经装配器出来仍过得了「模型可见即已记录」——印章不是绕过校验的口子', async () => {
    const key = 'topos-test.sealed';
    const off = registerModelVisibleEvent<ExtensionEvent>(key, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: String(event.payload.text) }],
    }));
    try {
      const records = recorded([
        { type: 'extension', extType: key, payload: { text: '合法内容' } },
      ]);
      const history = deriveMessages('sess-seal', records);
      const request = { sessionId: 'sess-seal', messages: history.messages, throughSeq: 1 };

      const report = assertModelVisibleLogged(
        request as never,
        deriveMessages('sess-seal', records),
        { mode: 'lenient', warn: () => undefined },
      );

      // 唯一的违规是"请求没盖封印"（我们手搓的请求对象），消息本身一条都不违规。
      expect(report?.violations.map((one) => one.code)).toEqual(['request.unsealed']);
    } finally {
      off();
    }
  });
});

// ── 闸 2：静态扫描，补上编译期穷举退役后的缺口 ────────────────────────────

/**
 * `ModelVisibleEvent` 联合里每一支自报的 `type` 字面量。
 *
 * 与 `seam-construction.test.ts` 同一手法：直接扫源码，不问运行时。
 */
async function declaredUnionTypes(): Promise<readonly string[]> {
  const source = await readFile(path.join(srcRoot, 'session', 'types.ts'), 'utf8');
  const union = /export type ModelVisibleEvent =([\s\S]*?);/.exec(source)?.[1] ?? '';
  const members = union
    .split('|')
    .map((one) => one.trim())
    .filter((one) => one !== '');
  return members.map((member) => {
    const declaration = new RegExp(
      `export interface ${member}[\\s\\S]*?readonly type: '([^']+)';`,
    ).exec(source);
    return declaration?.[1] ?? `<${member} 的 type 字面量没找到>`;
  });
}

const packagesRoot = path.resolve(srcRoot, '..', '..');

async function tsFilesUnder(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await tsFilesUnder(full)));
    } else if (entry.name.endsWith('.ts')) {
      found.push(full);
    }
  }
  return found;
}

/** `export const NAME = '字面量';` —— 插件把事件名导出成常量，注册点写的是常量名。 */
const STRING_CONST = /export const ([A-Z][A-Z0-9_]*) = '([^']+)';/g;
/** `registerModelVisibleEvent<X>('键', …)` 或 `registerModelVisibleEvent(常量名, …)`。 */
const REGISTRATION = /registerModelVisibleEvent(?:<[^>]*>)?\(\s*(?:'([^']+)'|([A-Za-z_$][\w$]*))/g;
/** 统一插件入口：`registrar.register('event', '键' | 常量名, projector)`。 */
const OWNED_EVENT_REGISTRATION =
  /registrar\.register\(\s*'event'\s*,\s*(?:'([^']+)'|([A-Za-z_$][\w$]*))/g;

interface ScanResult {
  /** 全仓注册过投影器的键。 */
  readonly keys: ReadonlySet<string>;
  /** 这些键分别由哪个包贡献。**用来防止扫描静默退化**。 */
  readonly packages: ReadonlySet<string>;
}

/**
 * 扫全仓每个包的 `src/` 里的 `registerModelVisibleEvent` 调用。
 *
 * ## 为什么问源码而不问运行时注册表
 *
 * core 单独跑用例时，进程里只有 core 自己的投影规则；`compaction.summary` 等
 * 能力事件的投影器住在对应插件，而 core **引不到它们**（那是一条反向依赖）。
 * 问运行时的话，这条跳闸对"类型面留在 core、实现搬去插件"这件正常状态永远是红的，
 * 于是唯一的活路是把断言放宽——而放宽之后它就什么都不守了。
 *
 * 换成扫源码之后它反而**比从前更强**：从前只能发现"core 自己漏注册"，现在能发现
 * **跨包的"有类型没实现"**——core 的联合里加一支、却没有任何一个包给它写投影器，
 * 当场红。这正是编译期穷举退役之后真正需要补的那个洞。
 *
 * ## 它守不住什么，如实写在这里
 *
 * 它证明的是仓内封闭事件都有投影实现，**不是**“这次运行装了它”；扩展事件的
 * 投影契约由插件自己的用例负责。
 */
async function runScan(): Promise<ScanResult> {
  const packages = (await readdir(packagesRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const constants = new Map<string, string>();
  const raw: { readonly pkg: string; readonly token: string; readonly literal: boolean }[] = [];

  for (const pkg of packages) {
    const src = path.join(packagesRoot, pkg, 'src');
    if (!existsSync(src)) {
      continue;
    }
    /*
     * **一个包里的文件并行读**。逐个 `await` 的话这一趟是十几个包乘上几百个文件的
     * 串行 IO——单跑 108ms，而 `pnpm test` 十五个包并行满载时它撞过 5 秒超时
     * （实测三次里红过两次）。判据一个字没改，改的是它读盘的方式。
     */
    const texts = await Promise.all(
      (await tsFilesUnder(src)).map((file) => readFile(file, 'utf8')),
    );
    for (const text of texts) {
      for (const [, name, value] of text.matchAll(STRING_CONST)) {
        constants.set(name as string, value as string);
      }
      for (const [, literal, identifier] of text.matchAll(REGISTRATION)) {
        if (literal !== undefined) {
          raw.push({ pkg, token: literal, literal: true });
        } else if (identifier !== undefined) {
          raw.push({ pkg, token: identifier, literal: false });
        }
      }
      for (const [, literal, identifier] of text.matchAll(OWNED_EVENT_REGISTRATION)) {
        if (literal !== undefined) {
          raw.push({ pkg, token: literal, literal: true });
        } else if (identifier !== undefined) {
          raw.push({ pkg, token: identifier, literal: false });
        }
      }
    }
  }

  const keys = new Set<string>();
  const contributors = new Set<string>();
  for (const entry of raw) {
    const key = entry.literal ? entry.token : constants.get(entry.token);
    if (key === undefined) {
      continue;
    }
    keys.add(key);
    contributors.add(entry.pkg);
  }
  return { keys, packages: contributors };
}

/**
 * **同一份扫描结果，两条用例共用。**
 *
 * 它是纯读盘、没有副作用，跑两遍除了把时间乘二什么都不多守。缓存在模块层，
 * 因此每个用例文件仍然是独立的一次（vitest 一个文件一个模块图）。
 */
let scanned: Promise<ScanResult> | undefined;

function scanRegistrations(): Promise<ScanResult> {
  scanned ??= runScan();
  return scanned;
}

describe('跳闸：模型可见事件的类型面与注册表不许脱节', () => {
  it('`ModelVisibleEvent` 联合里的每一支，全仓都有人给它注册过投影器', async () => {
    const declared = await declaredUnionTypes();
    const scanned = await scanRegistrations();

    // 两侧的扫描都必须真的认出东西：任一侧塌成空，下面那条就是空头支票。
    expect(declared.length).toBeGreaterThanOrEqual(8);
    expect(scanned.keys.size).toBeGreaterThanOrEqual(8);
    /*
     * **贡献者必须不止一个包。** 这条防的是扫描静默退化：包目录改名、`src` 布局
     * 变动、正则不再匹配插件那种"常量名"写法——任何一种都会让扫描悄悄缩回
     * core 一个包，而那时上面那条断言仍然可能碰巧成立（如果联合也同时缩了）。
     * 声明"这条不变量是跨包的"，就得有一条断言真的看着跨包这件事。
     */
    expect(scanned.packages.size).toBeGreaterThanOrEqual(3);

    expect(declared.filter((type) => !scanned.keys.has(type))).toEqual([]);
  });

  it('扫描认得出插件那种「注册点写常量名」的写法，而不只是字面量', async () => {
    const scanned = await scanRegistrations();

    /*
     * core 自带规则是**字面量**注册，插件是 `registerModelVisibleEvent(常量, …)`。
     * 只认字面量的正则会让上面那条跳闸对插件永远视而不见——它不会红，它会漏。
     * 这两个键正是只有解析了常量才拿得到的。
     */
    expect([...scanned.keys]).toContain('compaction.summary');
    expect([...scanned.keys]).toContain('work.injected');
  });

  it('反过来：这个进程的注册表里恰好就是 core 自带的那四条', () => {
    /*
     * **四条，不是八条。** 另外四种（`compaction.summary` / `work.injected` /
     * `subagent.report` / `member.wakeup`）的**类型**仍然留在 core
     * （它们已经冻进 v1、已经写进历史会话日志，搬走等于改线上契约），但**投影规则
     * 跟着实现搬走了**。于是"core 的类型面有几支"与"core 这个进程里注册了几条"
     * 从此是两个不同的数——上面那条跨包跳闸负责把两者接起来。
     *
     * 这里钉住的是"core 自己没多注册也没少注册"。扩展注册进来的键会让
     * `modelVisibleKeys()` 变长，那是本 change 的目的。
     */
    expect([...modelVisibleKeys()].sort()).toEqual(
      [
        'assistant.message',
        'system.prompt',
        'tool.result',
        // 失败预算的自救提醒：core 自带的第六条（`session/failure-guidance.ts`）。
        'topos.failure.guidance',
        // 语言提醒：core 自带的第五条（`session/language-reminder.ts`）。
        'topos.language.reminder',
        'user.message',
      ].sort(),
    );
  });
});

// ── 闸 3：D3 的可机检契约 ─────────────────────────────────────────────────

/**
 * **core 自己注册的**那四种事件的样本。字符串刻意写成一眼认得出来源的形状。
 *
 * 另外四种（`compaction.summary` / `work.injected` / `subagent.report` /
 * `member.wakeup`）**不在这里**：它们的投影器分别住在
 * `@topos/plugin-context` / `-work` / `-subagent` / `-team`，core 这个
 * 进程里根本取不到，留着只会让下面那条契约用例报"没有注册投影器"。D3 这条纪律在
 * 那四个键及记忆的新扩展键上由**插件自己**守——`fabricatedStrings` 正是为此从
 * `@topos/core/extension` 转出去的（五个包的 `test/events.test.ts` 各有一条）。
 *
 * 少写一个样本 = 少检一条投影规则，因此紧跟着有一条用例把这张表与
 * `modelVisibleKeys()` 绑死。
 */
const SAMPLES: Readonly<Record<string, SessionEvent>> = {
  /*
   * 语言提醒。**它进这张表才算被 D3 检到**：此前投影器在自己的文件里自注册，而这份
   * 用例的模块图里没有它，于是 `modelVisibleKeys()` 根本不含这个键，两条断言都恒真。
   */
  'topos.language.reminder': {
    type: 'extension',
    extType: 'topos.language.reminder',
    payload: { text: '样本·语言提醒正文', runId: '样本运行号' },
  },
  /*
   * 失败预算的自救提醒。正文整段进 payload，投影只搬 `text` 一个字段——D3 逐字比对
   * 因此咬得住它：哪天有人把"提醒："之类的包裹文本挪到投影里拼，这条当场红。
   */
  'topos.failure.guidance': {
    type: 'extension',
    extType: 'topos.failure.guidance',
    payload: {
      text: '样本·失败预算提醒正文',
      runId: '样本运行号',
      used: 6,
      limit: 12,
      level: 0,
      budget: 'tool',
    },
  },
  'system.prompt': { type: 'system.prompt', text: '样本·系统提示词' },
  'user.message': {
    type: 'user.message',
    text: '样本·用户说的话',
    attachments: [{ locator: 'blob:样本定位符', mediaType: 'image/png' }],
  },
  'assistant.message': {
    type: 'assistant.message',
    text: '样本·助手说的话',
    toolCalls: [{ callId: '样本调用号', name: '样本工具名', input: { path: '样本入参' } }],
  },
  'tool.result': {
    type: 'tool.result',
    callId: '样本调用号',
    name: '样本工具名',
    output: '样本·工具输出',
  },
};

describe('D3：投影不得凭空拼接（可机检的契约）', () => {
  it('样本表覆盖 core 注册的每一个键——少一个样本就等于少检一条投影规则', () => {
    expect([...modelVisibleKeys()].filter((key) => SAMPLES[key] === undefined)).toEqual([]);
  });

  it('每个投影器的输出都能在事件字段里逐字找到，一个字都不是投影时造出来的', () => {
    const fabricated: string[] = [];

    for (const [key, event] of Object.entries(SAMPLES)) {
      const projector = modelVisibleProjectorOf(key);
      if (projector === undefined) {
        fabricated.push(`${key}: 没有注册投影器`);
        continue;
      }
      for (const produced of fabricatedStrings(event, projector(event))) {
        fabricated.push(`${key}: ${JSON.stringify(produced)}`);
      }
    }

    expect(fabricated).toEqual([]);
  });

  it('这条契约真的咬得住：一个在投影时拼包裹文本的投影器当场被逮到', () => {
    const key = 'topos-test.fabricator';
    const off = registerModelVisibleEvent<ExtensionEvent>(key, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: `以下是你此前记住的事实：${String(event.payload.text)}` }],
    }));
    try {
      const event: ExtensionEvent = { type: 'extension', extType: key, payload: { text: '原文' } };
      const projector = modelVisibleProjectorOf(key);

      expect(projector === undefined ? [] : fabricatedStrings(event, projector(event))).toEqual([
        '以下是你此前记住的事实：原文',
      ]);
    } finally {
      off();
    }
  });
});

describe('投影键', () => {
  it('扩展事件按 extType 取键，core 自己的事件按 type 取键', () => {
    expect(projectionKeyOf({ type: 'user.message', text: '你好' })).toBe('user.message');
    expect(projectionKeyOf({ type: 'extension', extType: 'p.x', payload: {} })).toBe('p.x');
  });
});
