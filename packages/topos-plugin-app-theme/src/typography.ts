/**
 * `theme_typography`：改这个客户端的**全局字体与字号**。
 *
 * ## 为什么它是另一件工具，而不是 `theme_apply` 上的两个参数
 *
 * 字体与字号住在 `DesktopAppearance` 里，与主题**正交，而且那个正交是刻意的**——
 * 换主题不带走用户自己调过的字号。
 *
 * 堆在 `theme_apply` 上的后果不是「参数多了一点」：那一件工具此后同时表达「换一整套
 * 配色」与「把字调大两号」两件事，于是**界面上那一次弹窗与那一条留痕说不出这次是
 * 哪一件**。用户点头的那一刻要知道自己在同意什么，而「agent 想改这个客户端的外观：
 * 主题换成「深海」」与「agent 想把正文字号从 15 调到 18」是两句不同的话。
 *
 * ## 与主题清单里那个 `typeScale` 的关系
 *
 * 三件事，别并成一个：
 *
 *  - **本工具**写的是用户的那一档（`typeSize`，10–32 像素）；
 *  - **主题的 `typeScale`** 是一个乘在它上面的倍率（0.8–1.4），主题给了才乘；
 *  - **主题的 `fonts`** 是这套主题自带的字体栈，与用户在设置里那一格是两条路。
 *
 * 界面那一侧按这个顺序合成最终字号（`applyThemeTokens`）。写反了的现象是「换个主题
 * 字号就变了，而设置里那一格纹丝不动」——用户会以为设置坏了。
 */
import type { Tool, ToolContext, ToolResult } from '@topos/core';
import { guardWriteMode } from '@topos/core/tool-guard';

import {
  THEME_LIST_TOOL_NAME,
  THEME_TYPOGRAPHY_TOOL_NAME,
  TYPE_SIZE_MAX,
  TYPE_SIZE_MIN,
  type AppThemeConfig,
} from './config.js';
import { fontStackProblem } from './schema.js';
import { consented, declined, failure, stringField } from './tools.js';

const SCHEMA = {
  type: 'object',
  properties: {
    font: {
      type: 'string',
      description:
        '全局正文字体栈，CSS font-family 的写法（逗号分隔的后备链），' +
        '如 "Inter, system-ui, sans-serif"。只写字体名，不要写分号或 url()。',
    },
    typeSize: {
      type: 'number',
      description:
        `正文字号，${String(TYPE_SIZE_MIN)} 到 ${String(TYPE_SIZE_MAX)} 之间的整数像素。` +
        '它是整个界面的基准，别的字号都相对它算——改这一个数整屏跟着变。',
    },
  },
} as const;

export function createTypographyTool(config: AppThemeConfig): Tool {
  return {
    name: THEME_TYPOGRAPHY_TOOL_NAME,
    description:
      '改这个桌面客户端的全局字体与字号。**每一次都要用户当场同意。**' +
      '它与主题是两件事：换主题不会带走用户在这里调过的字号，' +
      `所以「把字调大一点」用这件工具，不要为此新存一套主题。当前值见 ${THEME_LIST_TOOL_NAME}。`,
    inputSchema: SCHEMA,
    execute: (input: unknown, context: ToolContext) => applyTypography(config, input, context),
  };
}

/**
 * 顺序与 `theme_apply` 一字不差：**先答这次运行允不允许写，再把参数挑干净，
 * 再问用户，最后才落盘**。一次注定落不了盘的只读运行不该弹窗。
 */
async function applyTypography(
  config: AppThemeConfig,
  input: unknown,
  context: ToolContext,
): Promise<ToolResult> {
  const forbidden = guardWriteMode(context.policy, THEME_TYPOGRAPHY_TOOL_NAME);
  if (forbidden !== undefined) {
    return forbidden;
  }
  const font = stringField(input, 'font');
  const size = sizeOf(input);
  if (font === undefined && size.value === undefined) {
    return failure(
      `font 与 typeSize 至少给一个，否则这次调用什么都不做。先调 ${THEME_LIST_TOOL_NAME} 看看当前是多少。`,
    );
  }
  if (size.problem !== undefined) {
    return failure(size.problem);
  }
  if (font !== undefined) {
    const problem = fontStackProblem('font', font);
    if (problem !== undefined) {
      return failure(problem);
    }
  }
  const prompt = promptOf(config, font, size.value);
  if (!(await consented(config, prompt))) {
    return declined();
  }
  // **只带这次要改的项**：端口的 `write` 是合并的，用户选中的主题与明暗原样留着。
  await config.appearance.write({
    ...(font === undefined ? {} : { font }),
    ...(size.value === undefined ? {} : { typeSize: size.value }),
  });
  config.onApplied();
  return { ok: true, output: `${prompt} 界面已经变了。` };
}

/**
 * 字号那一项。**越界是拒绝，不是夹紧**：界面那边拖滑块夹紧是对的（用户看得见结果），
 * 而模型给的数要说得清——悄悄夹到 32，它下一轮会以为自己设成了 200 并接着往上加。
 */
function sizeOf(input: unknown): { readonly value?: number; readonly problem?: string } {
  const raw =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>).typeSize
      : undefined;
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    return { problem: `typeSize 必须是整数像素（收到 ${String(raw)}）。` };
  }
  if (raw < TYPE_SIZE_MIN || raw > TYPE_SIZE_MAX) {
    return {
      problem:
        `typeSize 只能在 ${String(TYPE_SIZE_MIN)} 到 ${String(TYPE_SIZE_MAX)} 之间（收到 ${String(raw)}）。` +
        '越界之后用户可能连改回来的入口都读不了。',
    };
  }
  return { value: raw };
}

/**
 * 问用户的那句话。**把现值一起说出来**：用户看得见「从 15 到 18」才判断得了该不该
 * 点头，而一句「agent 想改字号」他只能猜。
 */
function promptOf(
  config: AppThemeConfig,
  font: string | undefined,
  size: number | undefined,
): string {
  const current = config.appearance.read();
  const parts = [
    ...(font === undefined ? [] : [`字体换成「${font}」`]),
    ...(size === undefined
      ? []
      : [
          current.typeSize === undefined
            ? `字号设成 ${String(size)}`
            : `字号从 ${String(current.typeSize)} 改成 ${String(size)}`,
        ]),
  ];
  return `agent 想改这个客户端的排版：${parts.join('，')}。同意之后界面会当场变样。`;
}
