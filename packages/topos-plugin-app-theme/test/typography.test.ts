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
