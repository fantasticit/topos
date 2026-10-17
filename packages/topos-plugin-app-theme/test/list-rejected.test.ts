/**
 * **`theme_list` 要把读不出来的那些也交出去。**
 *
 * 这是 `theme-rejected-visible.test.ts` 后面那一步：`readUserSkins` 能报出被拒的
 * 主题了，但报给谁？模型看得到的只有工具的返回值——不接上去的话，这个能力有实现、
 * 有用例、有导出，全仓零效果，与从前的静默丢弃一字不差。
 *
 * 判据落在**工具交出去的 JSON 上**，那是模型真正读到的东西。
 */
import { createAppThemeTools } from '@/tools.js';
import { filePort } from './support.js';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

const made: string[] = [];

function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-theme-wire-'));
  made.push(home);
  return home;
}

function putRaw(home: string, id: string, body: string): void {
  const dir = path.join(themesAt(home).dir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'theme.json'), body);
}

const GOOD = JSON.stringify({
  schemaVersion: 1,
  id: 'user-00000001',
  name: '好的那份',
  appearance: 'light',
  colors: { accent: '#336699', secondary: '#446688', surface: '#ffffff', text: '#111111' },
  hero: null,
});

/** 跑一次 `theme_list`，把它交出去的 JSON 解出来。 */
async function listOf(home: string): Promise<Record<string, unknown>> {
  const tools = createAppThemeTools({
    themes: themesAt(home),
    appearance: filePort(home),
  } as never);
  const tool = tools.find((one) => one.name === 'theme_list');
  if (tool === undefined) {
    throw new Error('theme_list 不在工具表里');
  }
  const result = await tool.execute({}, {} as never);
  return JSON.parse((result as { output: string }).output) as Record<string, unknown>;
}

afterEach(() => {
  for (const home of made.splice(0)) {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

describe('theme_list 交出去的那份', () => {
  it('坏主题带着 id 与原因一起交出去，模型看得见它为什么没出现', async () => {
    const home = tempHome();
    putRaw(home, 'user-0000bad1', '{"schemaVersion":1,"id":"user-0000bad1"}');
    putRaw(home, 'user-00000001', GOOD);

    const body = await listOf(home);

    expect(body.themes).toHaveLength(1);
    const rejected = body.rejected as { id: string; reason: string }[];
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.id).toBe('user-0000bad1');
    expect(rejected[0]?.reason).toContain('name');
  });

  /**
   * **一条都没有时整个键不出现。** 每次列举都挂一个空数组，等于让模型每一轮都读一遍
   * "没有坏主题"——那是纯噪声，而模型的上下文是要花钱的。
   */
  it('全都读得出来时连这个键都没有', async () => {
    const home = tempHome();
    putRaw(home, 'user-00000001', GOOD);

    const body = await listOf(home);

    expect('rejected' in body).toBe(false);
  });
});
