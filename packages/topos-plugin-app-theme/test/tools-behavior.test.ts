/**
 * 桌面外观的三件工具：**这是宿主贡献的，不是 core 的内置工具**。
 *
 * `@topos/core` 不含任何宿主业务概念（三条跳闸用例守着这条），而「主题」是这个
 * 桌面客户端独有的东西——它走 `extraTools` 那条口子，与 `skill_install` 同一条路。
 *
 * 本文件测三件事的行为：列得出、写得进（且坏的写不进）、切得动（且切之前要人点头，
 * 切完当场通知界面）。工具真的进了模型的工具表这件事**在别处钉**
 * （`desktop-theme-wire.test.ts`，判据落在传输层收到的请求上）。
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { InputResponder, Tool, ToolContext } from '@topos/core';

/**
 * 问出去的那道题的形状。**从 `InputResponder` 上推**，不另开一个 import——
 * `InputRequest` 不在 `@topos/core` 的根出口上（只在 `security/types` 里），
 * 为一条用例去动 core 的出口面不划算，而推出来的是同一个类型。
 */
type AskedRequest = Parameters<InputResponder>[0];

import { filePort, readAppearance, tempHome, writeAppearance } from './support.js';
import { writeUserSkin } from '@/store.js';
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

/**
 * 上下文里**只有沙箱策略是被读的**：主题落在 `<home>/desktop/`，不经工作区边界，
 * 也不经读写登记册。工作区根给一个不存在的路径正是为了说明这一点。
 *
 * 用**缺省档** `workspace-write`：本文件说的是「能写的时候怎么写」，只读档下这三件
 * 各自怎么答在 `desktop-theme-mode-gate.test.ts` 里钉。
 */
const WRITABLE = {
  policy: { mode: 'workspace-write', workspaceRoot: path.join(path.sep, 'nonexistent-ws') },
} as ToolContext;

const DRAFT = {
  id: 'ocean-night',
  name: '深海',
  appearance: 'dark',
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

interface Harness {
  readonly home: string;
  readonly tools: Record<string, Tool>;
  readonly asked: string[];
  /** 问出去的那些题**整份**：`asked` 只留题干，答不了"选项怎么摆"这个问题。 */
  readonly requests: AskedRequest[];
  readonly changes: number[];
}

/** 起一套工具：`answer` 决定用户怎么答那一问，`undefined` 表示这条用例不该问。 */
async function harness(answer?: 'yes' | 'no' | 'cancel'): Promise<Harness> {
  const home = await tempHome();
  const asked: string[] = [];
  const requests: AskedRequest[] = [];
  const changes: number[] = [];
  const ask: InputResponder = async (request) => {
    asked.push(request.prompt);
    requests.push(request);
    if (answer === 'yes') {
      return { outcome: 'answered', choiceId: APP_THEME_CHOICES.yes };
    }
    if (answer === 'no') {
      return { outcome: 'answered', choiceId: APP_THEME_CHOICES.no };
    }
    return { outcome: 'cancelled' };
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
  return { home, tools, asked, requests, changes };
}

function call(
  harnessed: Harness,
  name: string,
  input: unknown,
): Promise<{ ok: boolean; output: string }> {
  const tool = harnessed.tools[name];
  if (tool === undefined) {
    throw new Error(`没有工具 ${name}`);
  }
  return tool.execute(input, WRITABLE);
}

function listed(output: string): { current: unknown; themes: { id: string }[] } {
  return JSON.parse(output) as { current: unknown; themes: { id: string }[] };
}

describe('theme_list', () => {
  it('把盘上的主题与当前生效的那一份一起报出来', async () => {
    const one = await harness();
    writeUserSkin(themesAt(one.home), {
      schemaVersion: 1,
      id: 'ocean-night',
      name: '深海',
      origin: 'user',
      appearance: 'dark',
      hero: null,
      colors: DRAFT.colors,
    });
    writeAppearance(one.home, { skinId: 'ocean-night', scheme: 'dark' });

    const result = await call(one, THEME_LIST_TOOL_NAME, {});
    const body = listed(result.output);

    expect(result.ok).toBe(true);
    expect(body.themes.map((theme) => theme.id)).toEqual(['ocean-night']);
    expect(body.current).toEqual({ skinId: 'ocean-night', scheme: 'dark' });
  });

  /**
   * **一台没建过主题的机器上也要答得出**。返回一个错误的话，模型会以为这条路
   * 不通而改去 `Bash` 里翻配置目录——那正是 `skill_install` 那一课的形状。
   */
  it('一个主题都没有时如实返回空清单，而不是失败', async () => {
    const one = await harness();

    const result = await call(one, THEME_LIST_TOOL_NAME, {});

    expect(result.ok).toBe(true);
    expect(listed(result.output).themes).toEqual([]);
  });
});

describe('theme_save', () => {
  it('存下来之后 theme_list 就看得见它', async () => {
    const one = await harness();

    const saved = await call(one, THEME_SAVE_TOOL_NAME, DRAFT);
    const body = listed((await call(one, THEME_LIST_TOOL_NAME, {})).output);

    expect(saved.ok).toBe(true);
    expect(body.themes.map((theme) => theme.id)).toEqual(['ocean-night']);
  });

  /**
   * **只是落一个文件，不该打扰用户**。问在「用户看得见的那一步」——也就是
   * `theme_apply`。存一份没生效的主题弹一次窗、切换再弹一次，是在训练他闭着眼点同意。
   */
  it('存主题不问用户：它还没生效，屏幕上什么都没变', async () => {
    const one = await harness();

    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    expect(one.asked).toEqual([]);
  });

  it('存了主题不等于切过去——当前生效的那一份原样不动', async () => {
    const one = await harness();

    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    expect(readAppearance(one.home).skinId).toBeUndefined();
  });

  it('坏色值不落盘：拒绝之后目录里一个字节都不该有', async () => {
    const one = await harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, {
      ...DRAFT,
      colors: { ...DRAFT.colors, surface: 'white' },
    });

    expect(result.ok).toBe(false);
    expect(result.output).toContain('surface');
    expect(fs.existsSync(path.join(themesAt(one.home).dir, 'ocean-night'))).toBe(false);
  });

  /**
   * **不给模型覆盖既有主题的权力**（与 `skill_install` 的 `force: false` 同一条）：
   * 用户手调出来的那一份没有第二处留存，一次手滑的重名保存就把它抹了。
   */
  it('同名主题已存在时拒绝，且原来那份不被改写', async () => {
    const one = await harness();
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    const again = await call(one, THEME_SAVE_TOOL_NAME, { ...DRAFT, name: '另一个深海' });
    const body = listed((await call(one, THEME_LIST_TOOL_NAME, {})).output);

    expect(again.ok).toBe(false);
    expect(body.themes).toEqual([expect.objectContaining({ id: 'ocean-night', name: '深海' })]);
  });
});

describe('theme_apply', () => {
  it('用户点头之后配置里记的是新主题，并且当场通知了界面', async () => {
    const one = await harness('yes');
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: 'ocean-night' });

    expect(result.ok).toBe(true);
    expect(readAppearance(one.home).skinId).toBe('ocean-night');
    // 不发这一下，界面要等到下次重启才变——那正是本条要挡住的验收缺口。
    expect(one.changes.length).toBe(1);
  });

  /**
   * 问句是给用户读的（`control/rules/user-facing-copy.md`：不自称 agent、不把内部标识当名词），
   * 回执是给模型读的——只报事实，不把那一问原样复述回去：模型拿到回执的那一刻用户
   * 已经点过头了，再看一遍「将更改…确认后…」只会让它以为还有一道确认没过。
   */
  it('确认问句不自称 agent，成功回执不复述那一问', async () => {
    const one = await harness('yes');
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: 'ocean-night', scheme: 'dark' });

    expect(one.asked).toHaveLength(1);
    expect(/agent/iu.test(one.asked[0] ?? '')).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.output.includes(one.asked[0] ?? '')).toBe(false);
  });

  /**
   * **桌面上不加操作的一个回车，不得等于同意。**
   *
   * 桌面那张选择卡（`topos-app` 的 `ComposerChoiceCard`）挂载时无条件 `setActive(0)`、
   * 卡片一出现即抢焦点、空草稿回车直接提交高亮项——**`choices[0]` 就是"随手一个回车"
   * 的落点**（那一侧由 `composer-answer.test.tsx` 的回车用例钉着）。
   *
   * 这是全仓三道带 `choices` 的确认闸里的第三道，另两道是 `@topos/plugin-subagent` 的
   * `confirmRequest` 与 `@topos/plugin-skill` 的 `install-tool.ts`，各有一条同形的用例。
   * **换外观的风险确实比那两道低得多**（可逆、无持久授权含义），这一条守的因此不是
   * 风险，是**同一类闸只能有一种顺序**：留两种，用户的肌肉记忆到第三道闸上就是反的。
   *
   * 断言落在**顺序**上，不落在标签上：措辞改了不该红，顺序换回去必须红。
   *
   * `consented` 是 `theme_apply` 与 `theme_typography` 共用的那一个函数，因此这一条
   * 同时守住两件工具——`typography.test.ts` 不必再抄一遍。
   */
  it('第一个选项是不改那个——桌面上的默认项落在它身上', async () => {
    const one = await harness('no');
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    await call(one, THEME_APPLY_TOOL_NAME, { id: 'ocean-night' });

    // 前提：这道题真的有两个选项。没有的话下面那条在空表上恒为 `undefined === undefined`。
    expect(one.requests[0]?.choices).toHaveLength(2);
    expect(one.requests[0]?.choices?.[0]?.id).toBe(APP_THEME_CHOICES.no);
  });

  it('用户拒绝时不落盘、也不通知界面', async () => {
    const one = await harness('no');
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: 'ocean-night' });

    expect(result.ok).toBe(false);
    expect(readAppearance(one.home).skinId).toBeUndefined();
    expect(one.changes).toEqual([]);
  });

  /**
   * 应答通道回了一个**既不是同意也不是拒绝**的东西（界面异常、协议串台）时按
   * 「没同意」办：一个歧义的点头比明确的拒绝危险得多。
   */
  it('应答被取消时按没同意办', async () => {
    const one = await harness('cancel');
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: 'ocean-night' });

    expect(result.ok).toBe(false);
    expect(readAppearance(one.home).skinId).toBeUndefined();
  });

  /**
   * **参数还没对就去打扰用户，是在训练他闭着眼点同意。** 这条与 `skill_install`
   * 里那句注释是同一条纪律，只是这里更要紧：主题标识是模型自己编的，拼错很常见。
   */
  it('指向一个不存在的主题时当场拒绝，且一句都不问用户', async () => {
    const one = await harness('yes');

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: 'nope' });

    expect(result.ok).toBe(false);
    expect(one.asked).toEqual([]);
    expect(one.changes).toEqual([]);
  });

  it('只切明暗也算一次切换：不点名主题时照样落盘并通知', async () => {
    const one = await harness('yes');

    const result = await call(one, THEME_APPLY_TOOL_NAME, { scheme: 'dark' });

    expect(result.ok).toBe(true);
    expect(readAppearance(one.home).scheme).toBe('dark');
    expect(one.changes.length).toBe(1);
  });

  it('两项都没给时拒绝——那是一次什么都不做的调用，不该弹窗', async () => {
    const one = await harness('yes');

    const result = await call(one, THEME_APPLY_TOOL_NAME, {});

    expect(result.ok).toBe(false);
    expect(one.asked).toEqual([]);
  });

  it('切主题不覆盖其它外观设置：用户调过的字号原样留着', async () => {
    const one = await harness('yes');
    writeAppearance(one.home, { typeSize: 22 });
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    await call(one, THEME_APPLY_TOOL_NAME, { id: 'ocean-night' });

    expect(readAppearance(one.home).typeSize).toBe(22);
  });
});
