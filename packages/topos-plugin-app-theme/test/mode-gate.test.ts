/**
 * **同一片目录，两条路，两个答案**——本文件补的就是这条刚刚被引入的不一致。
 *
 * core 给写入类工具加了模式闸之后，实测形态是（真 dist，非测试别名）：
 *
 * ```
 * policy = { mode: 'read-only', workspaceRoot: <tmp>/ws }
 * Write(scope=runtime, dusk/theme.json) → {"code":"read-only-mode","ok":false,…}   盘上无
 * theme_save(ocean-night)               → {"ok":true,"output":"已存下主题 ocean-night。…"}
 *                                          盘上 <home>/desktop/themes/ocean-night/theme.json 有
 * ```
 *
 * 两者写的是同一个 `<home>/desktop/themes/`。用户在 composer 里选了「只读」，
 * 模型换一件工具就照样落盘——而那件工具是**这个宿主自己贡献的**，它的 `execute`
 * 签名当时连 `ToolContext` 都不收，结构上就看不到 policy。
 *
 * 本文件分两半，两半同等重要：
 *
 *  - 上半：只读档下三件工具里**会写盘的那两件**全部被拒，且拒绝理由与 core 那条
 *    逐字节相同（闸只有一道）；只读的那一件一点没受影响。
 *  - 下半：**缺省档 `workspace-write` 一字不变**。模型改主题是用户明确要的能力，
 *    这次补的是一个洞，不是把能力砸了。
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { InputResponder, SandboxMode, Tool, ToolContext, ToolResult } from '@topos/core';
import { guardWriteMode } from '@topos/core/tool-guard';

import { filePort, readAppearance, tempHome } from './support.js';
import { themesRoot } from '@/store.js';
import {
  APP_THEME_CHOICES,
  THEME_APPLY_TOOL_NAME,
  THEME_LIST_TOOL_NAME,
  THEME_SAVE_TOOL_NAME,
} from '@/config.js';
import { createAppThemeTools } from '@/tools.js';
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

const DRAFT = {
  id: 'ocean-night',
  name: '深海',
  appearance: 'dark',
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

/**
 * 上下文里**只有沙箱策略是被读的**：主题落在 `<home>/desktop/`，那既不在工作区
 * 边界之内，也不经读写登记册。工作区根给一个不存在的路径正是为了说明这一点。
 */
function contextWith(mode: SandboxMode): ToolContext {
  return { policy: { mode, workspaceRoot: path.join(path.sep, 'nonexistent-ws') } } as ToolContext;
}

interface Harness {
  readonly home: string;
  readonly tools: Record<string, Tool>;
  readonly asked: string[];
  readonly changes: number[];
}

/** 起一套工具，用户一律点头——只读那一档要证明的是「**根本没问到他**」。 */
async function harness(): Promise<Harness> {
  const home = await tempHome();
  const asked: string[] = [];
  const changes: number[] = [];
  const ask: InputResponder = async (request) => {
    asked.push(request.prompt);
    return { outcome: 'answered', choiceId: APP_THEME_CHOICES.yes };
  };
  const tools = Object.fromEntries(
    createAppThemeTools({
      themes: themesAt(home),
      ask,
      appearance: filePort(home),
      onApplied: () => {
        changes.push(changes.length + 1);
      },
    }).map((tool) => [tool.name, tool]),
  );
  return { home, tools, asked, changes };
}

function call(one: Harness, name: string, input: unknown, mode: SandboxMode): Promise<ToolResult> {
  const tool = one.tools[name];
  if (tool === undefined) {
    throw new Error(`没有工具 ${name}`);
  }
  return tool.execute(input, contextWith(mode));
}

function savedOnDisk(home: string, id: string): boolean {
  return fs.existsSync(path.join(themesRoot(themesAt(home)), id, 'theme.json'));
}

describe('只读档：模型一个字节都写不出去', () => {
  it('theme_save 被拒，主题目录里一个文件都没多出来', async () => {
    const one = await harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, DRAFT, 'read-only');

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-only-mode');
    expect(savedOnDisk(one.home, DRAFT.id)).toBe(false);
  });

  /*
   * **判定必须是 core 那一份，不是这里另写的一句。**
   *
   * 断言逐字节相等而不是 `toContain('只读')`：本仓反复吃亏于「同一件事两份实现然后
   * 漂移」，而漂移的表现恰恰是措辞先分岔、判据后分岔。`output` 是工具与模型之间的
   * 契约那一半（`tools/types.ts` 第 2 条），所以这不是表现层断言。
   */
  it('拒绝理由与 core 的写入类工具逐字节相同：闸只有一道', async () => {
    const one = await harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, DRAFT, 'read-only');

    expect(result.output).toBe(
      guardWriteMode(contextWith('read-only').policy, THEME_SAVE_TOOL_NAME)?.output,
    );
  });

  /*
   * **点头不覆盖模式**，且闸排在问用户之前。
   *
   * 两者答的不是同一个问题：模式闸答「这次运行允不允许写」，那是用户开跑前一次性
   * 设定的上界；点头答「这件具体的事你同意吗」，那是上界之内的逐次准入。上界为零时
   * 没有可批准的余量。而先弹一次注定落不了盘的窗，是在训练用户闭着眼点同意——
   * 那正是 `theme_apply` 自己那句「参数还没对就去打扰用户」防的事。
   */
  it('theme_apply 被拒，且**一句都没问用户**——问了也没有可批准的余量', async () => {
    const one = await harness();

    const result = await call(one, THEME_APPLY_TOOL_NAME, { scheme: 'dark' }, 'read-only');

    expect(result.code).toBe('read-only-mode');
    expect(one.asked).toEqual([]);
    expect(one.changes).toEqual([]);
    expect(readAppearance(one.home).scheme).toBeUndefined();
  });

  it('theme_list 一点没受影响：闸装在写的那两件上，不装在共用的装配里', async () => {
    const one = await harness();

    const result = await call(one, THEME_LIST_TOOL_NAME, {}, 'read-only');

    expect(result.ok).toBe(true);
    expect(JSON.parse(result.output)).toEqual({ current: {}, themes: [] });
  });
});

describe('缺省档一字不变：模型改主题是用户明确要的能力', () => {
  it('workspace-write 下存得进主题，盘上真的有那份文件', async () => {
    const one = await harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, DRAFT, 'workspace-write');

    expect(result.ok).toBe(true);
    expect(savedOnDisk(one.home, DRAFT.id)).toBe(true);
  });

  it('workspace-write 下照旧切得动：问了人、落了盘、通知了界面', async () => {
    const one = await harness();
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT, 'workspace-write');

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: DRAFT.id }, 'workspace-write');

    expect(result.ok).toBe(true);
    expect(one.asked).toHaveLength(1);
    expect(readAppearance(one.home).skinId).toBe(DRAFT.id);
    expect(one.changes.length).toBe(1);
  });

  it('danger-full-access 同样放行：闸拦的是只读，不是「非缺省」', async () => {
    const one = await harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, DRAFT, 'danger-full-access');

    expect(result.ok).toBe(true);
    expect(savedOnDisk(one.home, DRAFT.id)).toBe(true);
  });
});
