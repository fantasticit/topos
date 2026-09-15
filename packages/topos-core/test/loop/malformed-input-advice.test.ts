/**
 * 入参被截断时回灌给模型的那句话，**必须给出一条不同的下一步**。
 *
 * ## 为什么「请把这次调用完整地重发一遍」是条坏建议
 *
 * 入参残缺最常见的成因是它太长、撞上了这一轮的输出预算（`finish_reason: length`
 * → `max_output_tokens`）。而模型**没有更大的预算可用**：原样重发同一份入参，
 * 会在同一个位置被截第二次。于是这条建议把一次截断变成一串完全相同的截断——
 * `malformedInput` 归「调用本身不合法」、刻意不计失败预算，正好让这串重复没有刹车，
 * 最后以一个看不出根因的「最大轮数」收场。
 *
 * 这与 `loop/failure.ts` 开头描述的那种退化是同一个形状，只是触发点从沙箱换成了
 * 入参长度：**把错误告诉模型、让它换个方式再来**，前提是那条结果里真的写着
 * 「换哪个方式」。不写，模型就只会原地重试。
 *
 * ## 为什么这条缺陷在 Windows 上先现形
 *
 * 同一件事的命令文本在 PowerShell 上本来就更长：Windows 路径里每个 `\` 进 JSON
 * 要写成 `\\`（长度翻倍）、cmdlet 名字比 Unix 命令长一截、又没有 heredoc，
 * 于是写文件这类活儿的正文只能塞进 `command` 的引号栈。三样叠起来，Windows 上
 * 撞预算的概率比 Unix 侧高得多——但**缺陷本身与平台无关**，修在这里对两边都成立。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';

import { fakeTool, makeLoopFixture, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 一条入参在传输中被截断的调用记录：解析不出来，原文另存。 */
const TRUNCATED = {
  callId: 'c1',
  name: 'Probe',
  malformedInput: '{"command":"Set-Content -Path C:\\\\app\\\\a.ts -Value \'很长的正文',
} as const;

async function outputOf(): Promise<string> {
  fixture = await makeLoopFixture([]);

  const outcomes = await dispatchToolCalls([TRUNCATED], {
    runId: 'r',
    tools: [fakeTool({ name: 'Probe' })],
    context: fixture.toolContext,
  });

  return outcomes[0]?.result.output ?? '';
}

describe('入参被截断时，回灌的那条结果要把模型推离「原样重发」', () => {
  /**
   * 最要紧的一句：**说清重发同一份入参会再断一次**。没有这句，后面给的两条办法
   * 只是可选项；有了这句，原样重发才从「最省事的选择」变成「已知无效的选择」。
   */
  it('说明原样重发会在同一个位置再断一次', async () => {
    const output = await outputOf();

    expect(output).toMatch(/再断一次|又被截/u);
  });

  /**
   * 两条**可执行**的退路，缺一条都不够：
   *
   *  - 大段正文改用写文件那件工具落盘（`Write`），一次写不完就分几次追加——
   *    这条解决「正文本身就超过一轮预算」，拆命令解决不了它；
   *  - 长命令拆成几次调用——这条解决「正文不长但命令堆了太多步」。
   *
   * 点名 `Write` 而不是只说「写文件」：`powershell-dialect` 那份用例里同一条纪律
   * 已经裁过——只说「别那么干」不给替代，模型的下一步是自己发明一个更贵的办法。
   */
  it('给出落文件与拆调用两条退路，并点名 Write', async () => {
    const output = await outputOf();

    expect(output).toContain('Write');
    expect(output).toMatch(/分几次|分次/u);
    expect(output).toMatch(/拆成/u);
  });

  /**
   * 既有行为一个字都不许丢：原文摘录仍要在。模型只有看见自己被截在哪，
   * 才判得出是哪个字段太长——这条锚在 `answered-but-unfinished.test.ts` 里也有，
   * 这里再钉一次，是因为本次改的正是同一句话的措辞。
   */
  it('原文摘录仍在，模型看得见自己被截在哪', async () => {
    const output = await outputOf();

    expect(output).toContain('Set-Content');
    expect(output).toContain('未执行');
  });
});
