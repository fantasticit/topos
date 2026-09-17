/**
 * `theme_typography`：**模型改得动字体字号，而且改之前要人点头。**
 *
 * 这件工具是本轮新开的——此前 `theme_apply` 只写得了 `skinId` 与 `scheme`，
 * 「把字调大一点」这句话在这台客户端上模型一个字都做不到。
 *
 * 它与 `theme_apply` 分成两件，是因为**界面上那一问要说得清这次是谁在改什么**：
 * 「主题换成「深海」」与「字号从 15 改成 20」是两句不同的话，堆在同一件工具上，
 * 用户点头的那一刻就分不出自己在同意什么。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { InputResponder, Tool, ToolContext } from '@topos/core';

import {
  APP_THEME_CHOICES,
  CODE_SIZE_MAX,
  THEME_TYPOGRAPHY_TOOL_NAME,
  TYPE_SIZE_MAX,
  TYPE_SIZE_MIN,
} from '@/config.js';
import { createAppThemeTools } from '@/tools.js';

import { filePort, readAppearance, tempHome } from './support.js';

const WRITABLE = {
  policy: { mode: 'workspace-write', workspaceRoot: path.join(path.sep, 'nonexistent-ws') },
} as ToolContext;

const READ_ONLY = {
  policy: { mode: 'read-only', workspaceRoot: path.join(path.sep, 'nonexistent-ws') },
} as ToolContext;

const homes: string[] = [];

afterEach(() => {
  while (homes.length > 0) {
    fs.rmSync(homes.pop() as string, { recursive: true, force: true });
  }
});

interface Harness {
  readonly home: string;
  readonly tool: Tool;
  readonly asked: string[];
  readonly applied: number[];
}

async function harness(answer: 'yes' | 'no' | 'cancel'): Promise<Harness> {
  const home = await tempHome();
  homes.push(home);
  const asked: string[] = [];
  const applied: number[] = [];
  const ask: InputResponder = (request) => {
    asked.push(request.prompt);
    if (answer === 'cancel') {
      return Promise.resolve({ outcome: 'cancelled' } as const);
    }
    return Promise.resolve({
      outcome: 'answered',
      choiceId: answer === 'yes' ? APP_THEME_CHOICES.yes : APP_THEME_CHOICES.no,
    } as const);
  };
  const tool = createAppThemeTools({
    home,
    ask,
    appearance: filePort(home),
    onApplied: () => {
      applied.push(applied.length + 1);
    },
  }).find((one) => one.name === THEME_TYPOGRAPHY_TOOL_NAME);
  if (tool === undefined) {
    throw new Error(`没有工具 ${THEME_TYPOGRAPHY_TOOL_NAME}`);
  }
  return { home, tool, asked, applied };
}

describe('改得动', () => {
  it('用户点头之后字体与字号一起落盘，并通知界面', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute({ font: 'Georgia, serif', typeSize: 20 }, WRITABLE);

    expect(result.ok).toBe(true);
    expect(readAppearance(one.home)).toEqual({ font: 'Georgia, serif', typeSize: 20 });
    expect(one.applied).toHaveLength(1);
  });

  it('只给一项就只改一项——另一项原样留着，端口那一侧是合并写入', async () => {
    const one = await harness('yes');
    await one.tool.execute({ typeSize: 20 }, WRITABLE);

    await one.tool.execute({ font: 'Georgia, serif' }, WRITABLE);

    expect(readAppearance(one.home)).toEqual({ font: 'Georgia, serif', typeSize: 20 });
  });

  it('问用户的那句话里带着现值——「从 15 改成 20」他才判断得了要不要点头', async () => {
    const one = await harness('yes');
    await one.tool.execute({ typeSize: 15 }, WRITABLE);
    one.asked.length = 0;

    await one.tool.execute({ typeSize: 20 }, WRITABLE);

    expect(one.asked[0]).toContain('15');
    expect(one.asked[0]).toContain('20');
  });
});

describe('改不动的那几种', () => {
  it('用户拒绝时一个字节都不落盘，也不通知界面', async () => {
    const one = await harness('no');

    const result = await one.tool.execute({ typeSize: 20 }, WRITABLE);

    expect(result.ok).toBe(false);
    expect(readAppearance(one.home)).toEqual({});
    expect(one.applied).toEqual([]);
  });

  it('应答通道被中止时按「没同意」办——一个歧义的点头比明确的拒绝危险得多', async () => {
    const one = await harness('cancel');

    const result = await one.tool.execute({ typeSize: 20 }, WRITABLE);

    expect(result.ok).toBe(false);
    expect(readAppearance(one.home)).toEqual({});
  });

  it('只读档下先拒，而且**根本没去问用户**——一次注定落不了盘的弹窗是在训练他闭眼点头', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute({ typeSize: 20 }, READ_ONLY);

    expect(result.ok).toBe(false);
    expect(one.asked).toEqual([]);
    expect(readAppearance(one.home)).toEqual({});
  });

  it('两项都不给时什么都不做，也不打扰用户', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute({}, WRITABLE);

    expect(result.ok).toBe(false);
    expect(one.asked).toEqual([]);
  });

  it('字号越界是拒绝不是夹紧——悄悄夹到上限，模型会以为自己设成了 200 并接着往上加', async () => {
    const one = await harness('yes');

    const tooBig = await one.tool.execute({ typeSize: TYPE_SIZE_MAX + 1 }, WRITABLE);
    const tooSmall = await one.tool.execute({ typeSize: TYPE_SIZE_MIN - 1 }, WRITABLE);

    expect({ big: tooBig.ok, small: tooSmall.ok }).toEqual({ big: false, small: false });
    expect(readAppearance(one.home)).toEqual({});
  });

  it('非整数字号被拒', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute({ typeSize: 15.5 }, WRITABLE);

    expect(result.ok).toBe(false);
    expect(one.asked).toEqual([]);
  });

  it('能拼出第二条 CSS 声明的字体栈被拒，且拒在问用户之前', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute({ font: 'Georgia; background: red' }, WRITABLE);

    expect(result.ok).toBe(false);
    expect(one.asked).toEqual([]);
    expect(readAppearance(one.home)).toEqual({});
  });
});

/**
 * 界面「外观」页后来长出四格（等宽字体、代码字号、减少动态效果、字体平滑）。
 * **模型改得动它们，否则用户嘴上说的那半个界面模型碰不到**——而这几格恰恰是
 * 「代码有点小」「动画太多了」这类最常被说出口的诉求。
 */
describe('后加的那四格', () => {
  it('四格一起给，一起落盘', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute(
      {
        monoFont: 'Fira Code, monospace',
        codeSize: 15,
        motion: 'reduce',
        fontSmoothing: false,
      },
      WRITABLE,
    );

    expect(result.ok).toBe(true);
    expect(readAppearance(one.home)).toEqual({
      monoFont: 'Fira Code, monospace',
      codeSize: 15,
      motion: 'reduce',
      fontSmoothing: false,
    });
  });

  /** 代码字号与正文字号是两格：改一格不该动另一格，否则「代码小一点」会把整屏缩掉。 */
  it('代码字号不碰正文字号', async () => {
    const one = await harness('yes');
    await one.tool.execute({ typeSize: 18 }, WRITABLE);

    await one.tool.execute({ codeSize: 11 }, WRITABLE);

    expect(readAppearance(one.home)).toEqual({ typeSize: 18, codeSize: 11 });
  });

  /** 越界是**拒绝不是夹紧**，与正文字号同一条：夹紧之后模型会以为自己设成了那个数。 */
  it('代码字号越界当场拒绝，且一个字都不落盘', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute({ codeSize: CODE_SIZE_MAX + 1 }, WRITABLE);

    expect(result.ok).toBe(false);
    expect(readAppearance(one.home)).toEqual({});
  });

  it('认不出来的 motion 取值当场拒绝', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute({ motion: 'always' }, WRITABLE);

    expect(result.ok).toBe(false);
    expect(readAppearance(one.home)).toEqual({});
  });

  /**
   * **一项坏就整次拒绝**，不做"能改几格算几格"：部分落盘之后模型收到的是一次失败，
   * 而盘上已经变了——它下一轮会按"没改成"去重试，把用户的界面改两遍。
   */
  it('一项坏掉时，同一次调用里好的那几项也不落盘', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute(
      { monoFont: 'Fira Code, monospace', codeSize: 999 },
      WRITABLE,
    );

    expect(result.ok).toBe(false);
    expect(readAppearance(one.home)).toEqual({});
  });

  /** 问用户那句话里**不许出现字段名**（`rules/user-facing-copy.md`）。 */
  it('问句里说的是人话，不是字段名', async () => {
    const one = await harness('yes');

    await one.tool.execute({ fontSmoothing: false, codeSize: 12 }, WRITABLE);

    expect(one.asked[0]).not.toMatch(/fontSmoothing|codeSize/);
  });
});
