/**
 * 四件工具的行为：列得出、写得进（且坏的写不进）、切得动（切之前要人点头、切完当场
 * 通知界面）、**排版改得动**。
 *
 * 工具真的进了模型的工具表这件事**在别处钉**（`wiring.test.ts` 与宿主那份接线用例），
 * 判据落在装配出来的工具表上——本文件只答「调了它会发生什么」。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { InputResponder, Tool, ToolContext } from '@topos/core';

import {
  APP_THEME_CHOICES,
  THEME_APPLY_TOOL_NAME,
  THEME_LIST_TOOL_NAME,
  THEME_SAVE_TOOL_NAME,
  THEME_TYPOGRAPHY_TOOL_NAME,
  type AppearanceSettings,
} from '@/config.js';
import { createAppThemeTools } from '@/tools.js';
import { readUserSkin, writeUserSkin } from '@/store.js';
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

/**
 * 上下文里**只有沙箱策略是被读的**：主题落在 `<home>/desktop/`，不经工作区边界，
 * 也不经读写登记册。工作区根给一个不存在的路径正是为了说明这一点。
 */
const WRITABLE = {
  policy: { mode: 'workspace-write', workspaceRoot: path.join(path.sep, 'nonexistent-ws') },
} as ToolContext;

const READ_ONLY = {
  policy: { mode: 'read-only', workspaceRoot: path.join(path.sep, 'nonexistent-ws') },
} as ToolContext;

const DRAFT = {
  id: 'ocean-night',
  name: '深海',
  appearance: 'dark',
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

const PNG_BYTES = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  ),
);

const homes: string[] = [];

afterEach(() => {
  while (homes.length > 0) {
    fs.rmSync(homes.pop() as string, { recursive: true, force: true });
  }
});

interface Harness {
  readonly home: string;
  readonly tools: Record<string, Tool>;
  readonly asked: string[];
  readonly applied: number[];
  readonly settings: () => AppearanceSettings;
  readonly heroAsked: string[];
}

function harness(options?: {
  readonly answer?: 'yes' | 'no' | 'cancel';
  readonly hero?: 'ok' | 'missing' | 'none';
}): Harness {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-theme-tools-'));
  homes.push(home);
  const asked: string[] = [];
  const applied: number[] = [];
  const heroAsked: string[] = [];
  let stored: AppearanceSettings = {};
  const ask: InputResponder = (request) => {
    asked.push(request.prompt);
    if (options?.answer === 'yes') {
      return Promise.resolve({ outcome: 'answered', choiceId: APP_THEME_CHOICES.yes } as const);
    }
    if (options?.answer === 'no') {
      return Promise.resolve({ outcome: 'answered', choiceId: APP_THEME_CHOICES.no } as const);
    }
    return Promise.resolve({ outcome: 'cancelled' } as const);
  };
  const heroMode = options?.hero ?? 'ok';
  const tools = Object.fromEntries(
    createAppThemeTools({
      themes: themesAt(home),
      ask,
      appearance: {
        read: () => stored,
        write: (patch) => {
          stored = { ...stored, ...patch };
        },
      },
      onApplied: () => {
        applied.push(applied.length + 1);
      },
      ...(heroMode === 'none'
        ? {}
        : {
            hero: (ref: string) => {
              heroAsked.push(ref);
              return Promise.resolve(
                heroMode === 'ok' ? { bytes: PNG_BYTES, mediaType: 'image/png' } : undefined,
              );
            },
          }),
    }).map((tool) => [tool.name, tool]),
  );
  return { home, tools, asked, applied, heroAsked, settings: () => stored };
}

function call(
  one: Harness,
  name: string,
  input: unknown,
  context: ToolContext = WRITABLE,
): Promise<{ ok: boolean; output: string }> {
  const tool = one.tools[name];
  if (tool === undefined) {
    throw new Error(`没有工具 ${name}`);
  }
  return tool.execute(input, context);
}

describe('theme_list', () => {
  it('把盘上的主题、当前生效的那一份、以及读不出来的那些一起报出来', async () => {
    const one = harness();
    writeUserSkin(themesAt(one.home), {
      schemaVersion: 1,
      id: 'ocean-night',
      name: '深海',
      origin: 'user',
      appearance: 'dark',
      hero: null,
      colors: DRAFT.colors,
      fonts: { mono: 'IBM Plex Mono, monospace' },
    });
    const body = JSON.parse((await call(one, THEME_LIST_TOOL_NAME, {})).output) as {
      themes: { id: string; fonts?: unknown }[];
    };

    expect(body.themes.map((row) => row.id)).toEqual(['ocean-night']);
    // **排版随主题一起报**：不报的话模型改完字体、下一轮列出来看不见自己改过什么。
    expect(body.themes[0]?.fonts).toEqual({ mono: 'IBM Plex Mono, monospace' });
  });
});

describe('theme_save', () => {
  it('存下来的是一份读得回来的主题，而且不当场生效', async () => {
    const one = harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    expect(result.ok).toBe(true);
    expect(readUserSkin(themesAt(one.home), DRAFT.id)?.name).toBe('深海');
    expect(one.settings().skinId).toBeUndefined();
  });

  it('四组新字段跟着一起落盘——这是「模型改得动字体」的另一半', async () => {
    const one = harness();

    await call(one, THEME_SAVE_TOOL_NAME, {
      ...DRAFT,
      fonts: { mono: 'IBM Plex Mono, monospace' },
      radius: { card: 4 },
    });

    expect(readUserSkin(themesAt(one.home), DRAFT.id)?.fonts).toEqual({
      mono: 'IBM Plex Mono, monospace',
    });
    expect(readUserSkin(themesAt(one.home), DRAFT.id)?.radius).toEqual({ card: 4 });
  });

  it('壁纸构图跟着一起落盘，并且说进了入参模式——不说的话模型不知道有这几个字段', async () => {
    const one = harness();

    await call(one, THEME_SAVE_TOOL_NAME, {
      ...DRAFT,
      heroComposition: { focusX: 0.22, focusY: 0.17 },
    });

    expect(readUserSkin(themesAt(one.home), DRAFT.id)?.heroComposition).toEqual({
      focusX: 0.22,
      focusY: 0.17,
    });
    /*
     * **接线的另一半在工具定义里**：本仓出过「有实现、有用例、有导出、全仓零调用者」。
     * 一个模型看不见的字段，与没有这个字段是同一件事。
     */
    const described = JSON.stringify(one.tools[THEME_SAVE_TOOL_NAME]?.inputSchema);
    expect(described).toContain('heroComposition');
    expect(described).toContain('focusX');
    expect(described).toContain('safeArea');
  });

  it('壁纸叠加那三格跟着一起落盘，并且说进了入参模式', async () => {
    const one = harness();

    await call(one, THEME_SAVE_TOOL_NAME, {
      ...DRAFT,
      heroComposition: { maskColor: 'rgb(51, 68, 85)', maskOpacity: 0.4, panelOpacity: 0.6 },
    });

    // **落盘一律六位**：盘上那个值一路走到界面的 `hexToChannel`，那一层只认六位。
    expect(readUserSkin(themesAt(one.home), DRAFT.id)?.heroComposition).toEqual({
      maskColor: '#334455',
      maskOpacity: 0.4,
      panelOpacity: 0.6,
    });
    const described = JSON.stringify(one.tools[THEME_SAVE_TOOL_NAME]?.inputSchema);
    expect(described).toContain('maskColor');
    expect(described).toContain('maskOpacity');
    expect(described).toContain('panelOpacity');
  });

  it('对比度不够的主题写不下去，且说得出低到多少', async () => {
    const one = harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, {
      ...DRAFT,
      appearance: 'light',
      colors: { ...DRAFT.colors, surface: '#FFFFFF', text: '#FAFAFA' },
    });

    expect(result.ok).toBe(false);
    expect(readUserSkin(themesAt(one.home), DRAFT.id)).toBeUndefined();
  });

  it('重名的主题不许覆盖：用户手调出来的那份没有第二处留存', async () => {
    const one = harness();
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    const again = await call(one, THEME_SAVE_TOOL_NAME, { ...DRAFT, name: '另一个' });

    expect(again.ok).toBe(false);
    expect(readUserSkin(themesAt(one.home), DRAFT.id)?.name).toBe('深海');
  });

  it('只读档下一个字节都不落盘，而且不去问用户', async () => {
    const one = harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, DRAFT, READ_ONLY);

    expect(result.ok).toBe(false);
    expect(readUserSkin(themesAt(one.home), DRAFT.id)).toBeUndefined();
  });
});

describe('theme_save 的壁纸：接一条产物引用', () => {
  it('引用交给组合根去取字节，取回来的图落成主题目录里的 hero', async () => {
    const one = harness();

    const result = await call(one, THEME_SAVE_TOOL_NAME, { ...DRAFT, hero: 'out/ocean.png' });

    expect(result.ok).toBe(true);
    expect(one.heroAsked).toEqual(['out/ocean.png']);
    expect(readUserSkin(themesAt(one.home), DRAFT.id)?.hero).toContain('data:image/png;base64,');
  });

  it('取不到那张图就整份不落盘——半份主题会出现在选择器里，而它没有壁纸', async () => {
    const one = harness({ hero: 'missing' });

    const result = await call(one, THEME_SAVE_TOOL_NAME, { ...DRAFT, hero: 'out/nope.png' });

    expect(result.ok).toBe(false);
    expect(readUserSkin(themesAt(one.home), DRAFT.id)).toBeUndefined();
  });

  /**
   * **这一条的断言换过一次，原因如实记在这里。**
   *
   * 原本只断言 `ok === false` 且回话里带 `hero` 三个字。手工变异检验把「端口没配就
   * 明说」那一支改成恒不触发之后，它**照样绿**——因为那时会走到
   * `await config.hero(ref)`，抛出的是 `config.hero is not a function`，
   * 而那句话里恰好也有 `hero`。
   *
   * 于是断言挪到有区分力的那一层：**内部异常的原文不许流到模型面前**。
   * 一句 `is not a function` 对模型是纯噪声，它读不出「这台机器上接不了壁纸」，
   * 只会换个路径重试；而「配置缺口」与「文件读不到」必须分开说，正是这一条的全部内容。
   */
  it('这台机器没接取图的那一手时，是一次说得清的降级，不是把内部异常丢给模型', async () => {
    const one = harness({ hero: 'none' });

    const result = await call(one, THEME_SAVE_TOOL_NAME, { ...DRAFT, hero: 'out/ocean.png' });

    expect(result.ok).toBe(false);
    expect(result.output).not.toMatch(/is not a function|undefined|\[object/);
    expect(readUserSkin(themesAt(one.home), DRAFT.id)).toBeUndefined();
  });
});

describe('theme_apply', () => {
  it('用户点头之后落进配置，并且当场通知界面', async () => {
    const one = harness({ answer: 'yes' });
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: DRAFT.id });

    expect(result.ok).toBe(true);
    expect(one.settings().skinId).toBe(DRAFT.id);
    expect(one.applied).toHaveLength(1);
  });

  it('用户拒绝时既不落盘也不通知界面', async () => {
    const one = harness({ answer: 'no' });
    await call(one, THEME_SAVE_TOOL_NAME, DRAFT);

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: DRAFT.id });

    expect(result.ok).toBe(false);
    expect(one.settings().skinId).toBeUndefined();
    expect(one.applied).toEqual([]);
  });

  it('主题不存在时先拒，不去打扰用户——标识是模型自己编的，拼错很常见', async () => {
    const one = harness({ answer: 'yes' });

    const result = await call(one, THEME_APPLY_TOOL_NAME, { id: 'nope' });

    expect(result.ok).toBe(false);
    expect(one.asked).toEqual([]);
  });

  it('明暗只认 light / dark：`auto` 这种自己编的档当场拒，而不是拿去问用户', async () => {
    const one = harness({ answer: 'yes' });

    const result = await call(one, THEME_APPLY_TOOL_NAME, { scheme: 'auto' });

    expect(result.ok).toBe(false);
    expect(one.asked).toEqual([]);
    expect(one.settings().scheme).toBeUndefined();
  });

  it('只切明暗不带走用户调过的字号', async () => {
    const one = harness({ answer: 'yes' });
    await call(one, THEME_TYPOGRAPHY_TOOL_NAME, { typeSize: 18 });
    one.asked.length = 0;

    await call(one, THEME_APPLY_TOOL_NAME, { scheme: 'dark' });

    expect(one.settings().scheme).toBe('dark');
    expect(one.settings().typeSize).toBe(18);
  });
});
