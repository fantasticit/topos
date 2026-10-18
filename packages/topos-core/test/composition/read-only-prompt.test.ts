/**
 * **只读运行必须在系统提示词里说出来。**
 *
 * ## 它补的是哪一个缺口
 *
 * 用户实测：一个只读的派生运行被要求把报告写进文件。它**不知道自己是只读的**——
 * 工具表里没有 `Write` / `Edit`（专家白名单裁掉了），但 `Bash` 还在；于是它用
 * shell 写、被拒，换语言运行时的文件 API、又被拒，反复十几次烧光失败预算。
 *
 * 全仓此前**没有任何一处**把「这次运行不许写」告诉模型：`Write` / `Edit` 那道闸
 * 的措辞很清楚，但它只在模型**已经试过**之后才说话；而只读专家的工具表里压根没有
 * 那两个工具，那句话它一次都读不到。
 *
 * ## 判据必须与真正那道闸同源
 *
 * 这一节说的话与 `guardWriteMode` 拒不拒绝，必须由**同一个谓词**决定
 * （`tools/guard.ts` 的 `allowsWrite`）。各写一份的话，往 `WRITE_ALLOWING_MODES`
 * 里加一个模式就会得到一段说"你写不了"却其实写得了的提示词——那是明明白白地骗模型，
 * 而且没有任何一处会报错。下面那条按 `SANDBOX_MODES` 全集比对的用例就是这条纪律的机检。
 *
 * ## 沙箱那一层拦不住时，这一节是唯一的防线
 *
 * 沙箱缺席、拒绝方言不匹配、或者边界被放宽（另一路正在放宽 Windows 上的子进程
 * spawn）时，shell 里的写入可能**根本不会被拦**。那时工具返回值一个字都不会说，
 * 而这一节照说不误——它不依赖沙箱拦不拦得住，只依赖这次运行的模式是什么。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR, promptFlagsOf, promptVarsOf } from '@/composition';
import { SANDBOX_MODES, type SandboxMode } from '@/exec/sandbox';
import { createNodePromptFileSystem } from '@/node/prompt-fs';
import { assemblePrompt, loadPromptSections } from '@/prompt';
import { guardWriteMode, readOnlyDenialMessage } from '@/tools/guard';

import { textStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 只读节的指纹。取的是这一节独有的那句话，不是别处也有的词。 */
const SECTION_ID = 'mode';

async function assembleWith(mode: SandboxMode) {
  const fs = createNodePromptFileSystem();
  return assemblePrompt(await loadPromptSections(fs, BUILTIN_PROMPTS_DIR), {
    flags: promptFlagsOf({ mode }),
    vars: promptVarsOf({ workspaceRoot: '/tmp/ws' }),
  });
}

describe('只读那一节按模式开关', () => {
  it('只读运行里这一节必在，可写运行里一个字都不在', async () => {
    const readOnly = await assembleWith('read-only');
    const writable = await assembleWith('workspace-write');

    expect(readOnly.sections.some((section) => section.id === SECTION_ID)).toBe(true);
    expect(writable.sections.some((section) => section.id === SECTION_ID)).toBe(false);
  });

  /**
   * **同一个谓词，不是两份长得像的判断。**
   *
   * 这条用例枚举 `SANDBOX_MODES` 全集，逐个比对「提示词说不说只读」与
   * 「`guardWriteMode` 拒不拒绝」。任何一个模式上两边不一致，它当场红——
   * 而那正是将来加一个新模式时最容易出的错。
   */
  it('提示词说的只读，与真正拒绝写的那道闸，逐个模式完全一致', async () => {
    const rows = await Promise.all(
      SANDBOX_MODES.map(async (mode) => {
        const assembled = await assembleWith(mode);
        return {
          mode,
          saysReadOnly: assembled.sections.some((section) => section.id === SECTION_ID),
          gateRejects: guardWriteMode({ mode, workspaceRoot: '/tmp/ws' }, 'Write') !== undefined,
        };
      }),
    );

    expect(rows.filter((row) => row.saysReadOnly !== row.gateRejects)).toEqual([]);
    // 防空头支票：全集里必须真的有一个只读档，否则上面那条在"全假 == 全假"下恒真。
    expect(rows.filter((row) => row.saysReadOnly).map((row) => row.mode)).toEqual(['read-only']);
  });

  /**
   * **一个还没登记过的模式，两边都必须往"不许写"那一侧倒。**
   *
   * 上面那条在**今天**的三个模式上，`!allowsWrite(mode)` 与 `mode === 'read-only'`
   * 恰好等价——也就是说它区分不出"问了那个共用谓词"与"自己抄了一份判据"。
   * 这一条造出唯一能区分它们的形态：一个不在 `WRITE_ALLOWING_MODES` 里、
   * 也不叫 `read-only` 的模式（明天往那个联合里加一支时就是它）。
   *
   * 期望值不是随手定的，取自 `WRITE_ALLOWING_MODES` 自己的注释：**正面列举**，
   * 新模式在被显式写进那张表之前一律不许写。于是提示词也必须说"不许写"——
   * 两边同向。抄一份 `=== 'read-only'` 的实现在这里会说"你随便写"，
   * 而闸照拒不误：模型被告知可以做一件它做不到的事。
   *
   * 类型断言是刻意的：`SandboxMode` 是封闭联合，这个形态只有在**将来**才是合法值，
   * 而这条用例要的正是"将来那天"的行为。
   */
  it('还没登记过的模式：提示词与闸都倒向不许写', async () => {
    const future = 'workspace-write-with-quota' as SandboxMode;

    const assembled = await assembleWith(future);

    expect(assembled.sections.some((section) => section.id === SECTION_ID)).toBe(true);
    expect(guardWriteMode({ mode: future, workspaceRoot: '/tmp/ws' }, 'Write')?.code).toBe(
      'read-only-mode',
    );
  });

  /**
   * **排在安全约束节之后。**
   *
   * 它讲的是这次运行的边界，与 `40-safety` 的「只在授权范围内读写」是同一件事的
   * 具体化；排到那一节之前，它就成了一条脱离安全语境的孤立事实。插件区间
   * （`PLUGIN_ORDER_RANGE`，下界 50）也在它之后，因此能力块的指令读到这一节时，
   * "本次不许写"已经先说过了。
   */
  it('排在安全约束节之后、插件区间之前', async () => {
    const assembled = await assembleWith('read-only');
    const orderOf = (id: string): number =>
      assembled.sections.findIndex((section) => section.id === id);

    expect(orderOf('safety')).toBeLessThan(orderOf(SECTION_ID));
    expect(orderOf(SECTION_ID)).toBeLessThan(orderOf('language'));
  });
});

describe('接线：真跑一次运行，这一节落进会话日志', () => {
  /**
   * **Wire**：装配函数里算得对不算数，要的是模型真的收到了它。
   * 判据取落盘的 `system.prompt` 全文——那正是「模型可见即已记录」的那一份。
   */
  it('只读运行落盘的系统提示词里有它，可写运行里没有', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    await fixture.agent({ deploymentMode: 'read-only' }).start({ input: userInput('做点事') });
    const readOnlyText = (await fixture.records()).find((event) => event.type === 'system.prompt');
    await fixture.cleanup();

    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    await fixture
      .agent({ deploymentMode: 'workspace-write' })
      .start({ input: userInput('做点事') });
    const writableText = (await fixture.records()).find((event) => event.type === 'system.prompt');

    const readOnly = readOnlyText?.type === 'system.prompt' ? readOnlyText.text : '';
    const writable = writableText?.type === 'system.prompt' ? writableText.text : '';
    expect(readOnly).toContain('本次运行是只读的');
    expect(writable).not.toContain('本次运行是只读的');
  });

  /**
   * **取的必须是解析后的那个模式，不是 `deploymentMode` 那一档。**
   *
   * 解析优先级是 `approvedMode > sessionMode > deploymentMode`（`resolveSandboxPolicy`），
   * 而宿主每次运行都同时写前后两档。拿 `deploymentMode` 去判的实现，在这两种配置下
   * 会说出与真实边界**恰好相反**的话——而两条都不响：
   *
   *  - 批准了可写却说"你写不了" → 模型放弃它本来做得到的事；
   *  - 批准了只读却什么都不说 → 正是那次事故的形态。
   *
   * 一次跑两种配置，两个方向各钉一条。
   */
  it('两档打架时按解析后的那一档说话，不按 deploymentMode', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    await fixture
      .agent({ deploymentMode: 'read-only', approvedMode: 'workspace-write' })
      .start({ input: userInput('做点事') });
    const approvedWritable = (await fixture.records()).find(
      (event) => event.type === 'system.prompt',
    );
    await fixture.cleanup();

    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    await fixture
      .agent({ deploymentMode: 'workspace-write', approvedMode: 'read-only' })
      .start({ input: userInput('做点事') });
    const approvedReadOnly = (await fixture.records()).find(
      (event) => event.type === 'system.prompt',
    );

    expect(approvedWritable?.type === 'system.prompt' ? approvedWritable.text : '').not.toContain(
      '本次运行是只读的',
    );
    expect(approvedReadOnly?.type === 'system.prompt' ? approvedReadOnly.text : '').toContain(
      '本次运行是只读的',
    );
  });
});

/**
 * **一条规则只在一处说**（design §一 原则 3）。「换写法无效、被拒一次就别再试」是规则，
 * 住在 41 节；只读回执只写「发生了什么 + 下一步」，一句话，不复述 41 节的任何一句。
 */
describe('只读回执不复述 41 节', () => {
  const clausesOf = (text: string): string[] =>
    text
      .split(/[。；：，——]/u)
      .map((clause) => clause.trim())
      .filter((clause) => clause.length >= 6);

  it.each([
    [
      'Write',
      () => guardWriteMode({ mode: 'read-only', workspaceRoot: '/tmp/ws' }, 'Write')?.output,
    ],
    ['Bash', () => readOnlyDenialMessage('read-only', 'stub')],
  ] as const)('%s 那条路的回执是一句话，且没有一个分句出现在 41 节里', async (_name, receipt) => {
    const assembled = await assembleWith('read-only');
    const section = assembled.sections.find((entry) => entry.id === SECTION_ID);
    const text = receipt() ?? '';

    expect(section).toBeDefined();
    expect(text.split('。').filter((part) => part.trim() !== '')).toHaveLength(1);
    for (const clause of clausesOf(text)) {
      expect(assembled.text).not.toContain(clause);
    }
  });
});
