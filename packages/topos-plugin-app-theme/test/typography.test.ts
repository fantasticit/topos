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
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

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
    themes: themesAt(home),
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

  it('确认问句不自称 agent，成功回执不复述那一问', async () => {
    const one = await harness('yes');

    const result = await one.tool.execute({ typeSize: 20 }, WRITABLE);

    expect(one.asked).toHaveLength(1);
    expect(/agent/iu.test(one.asked[0] ?? '')).toBe(false);
    expect(result.ok).toBe(true);
    expect((result.output ?? '').includes(one.asked[0] ?? '')).toBe(false);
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

  /** 问用户那句话里**不许出现字段名**（`control/rules/user-facing-copy.md`）。 */
  it('问句里说的是人话，不是字段名', async () => {
    const one = await harness('yes');

    await one.tool.execute({ fontSmoothing: false, codeSize: 12 }, WRITABLE);

    expect(one.asked[0]).not.toMatch(/fontSmoothing|codeSize/);
  });
});

/**
 * **入参根本不是一个对象**——模型把参数发成了字符串、数组或 `null`。
 *
 * 这几条不是补覆盖率凑数：三个取值函数（字体、字号、布尔项）各自都先判一次
 * 「这是不是一个对象」，而那一支此前一条用例都没走到过。走不到的分支等于没有人知道
 * 它返回什么——而它返回什么决定了这里是**当作"一项都没给"**（于是什么都不改、
 * 也不该弹确认框），还是抛一个模型读不懂的错。
 */
describe('入参不是对象', () => {
  for (const [label, input] of [
    ['字符串', 'typeSize=20'],
    ['数组', [20]],
    ['null', null],
    ['数字', 20],
  ] as const) {
    it(`${label}：当作一项都没给，不改、不问`, async () => {
      const one = await harness('yes');

      const result = await one.tool.execute(input, WRITABLE);

      /* 一项都没给 → 拒绝，且**没有弹过确认框**：没有要点头的东西。 */
      expect(result.ok).toBe(false);
      expect(one.asked).toHaveLength(0);
      expect(one.applied).toHaveLength(0);
    });
  }
});

/**
 * **确认框里那句话，两种取值各说各的。**
 *
 * 用户就是读着那一句点的头，所以「打开」与「关掉」、「始终减少」与「跟随系统」
 * 必须各自说得出来——两支里只要有一支从没走到过，就等于有一半的同意是在一句没人读过的
 * 话上给的。此前只有 `reduce` 与 `true` 那两支被走到。
 *
 * 断的是**两句话不一样**，不是某句话的字面（`topos/no-presentation-assertion`：
 * 不断文案）。
 */
describe('确认框那句话', () => {
  it('减少动态效果：两个取值给出两句不同的话', async () => {
    const off = await harness('yes');
    await off.tool.execute({ motion: 'system' }, WRITABLE);
    const on = await harness('yes');
    await on.tool.execute({ motion: 'reduce' }, WRITABLE);

    expect(off.asked).toHaveLength(1);
    expect(on.asked).toHaveLength(1);
    expect(off.asked[0]).not.toBe(on.asked[0]);
  });

  it('开关项：打开与关掉给出两句不同的话', async () => {
    const off = await harness('yes');
    await off.tool.execute({ fontSmoothing: false }, WRITABLE);
    const on = await harness('yes');
    await on.tool.execute({ fontSmoothing: true }, WRITABLE);

    expect(off.asked).toHaveLength(1);
    expect(on.asked).toHaveLength(1);
    expect(off.asked[0]).not.toBe(on.asked[0]);
  });

  /**
   * 盘上已经有值时，那句话要说得出**从什么改成什么**；没有值时只说改成什么。
   * 两支都得走到——「从 undefined 改成 20」是这一支最容易写出来的假话。
   */
  it('已有取值时说得出改前改后，没有取值时不编一个出来', async () => {
    const fresh = await harness('yes');
    await fresh.tool.execute({ typeSize: 20 }, WRITABLE);
    const first = fresh.asked[0] ?? '';

    await fresh.tool.execute({ typeSize: 22 }, WRITABLE);
    const second = fresh.asked[1] ?? '';

    expect(first).not.toBe(second);
    expect(second.includes('20')).toBe(true);
  });
});
