/**
 * **本包只注册工具，一个字都不往系统提示词里塞。**
 *
 * 它此前带着 `58-app-theme.md`（装配出来 920 字符，全仓最大的插件节之一），而那一节
 * 逐句都能在四件工具自己的描述与入参说明里找到同义的一句：先调 `theme_list`、
 * 存下不等于用上、换外观每次都要用户当场同意、字号是另一件工具、对比度不到 4.5:1 会被拒。
 * 系统提示词**每一轮都发**，工具描述也是——同一句话写两遍，付两遍钱。
 *
 * 判据是那条通用的：系统提示词里只留「模型不知道就会做错事」的策略；
 * 「这个工具怎么调」归工具描述。模型看见 `theme_save` / `theme_apply` 就知道自己
 * 改得动外观，不需要提示词再讲一遍。
 *
 * ## 这个用例守的是哪两个失败形态
 *
 *  1. **那一节又长回来。** 提示词目录、`promptDirs` 接线点、装配标志——任何一样
 *     重新出现在公开面上，第二条就红。
 *  2. **一节被删光，而知识没有落到别处。** 删掉一节提示词是零成本的（没有任何一处
 *     报错），于是「精简」很容易变成「知识凭空消失」。第三条把那几句话钉在它们
 *     今天真正的家——四件工具的描述里；把描述改回一句「换主题」，它就红。
 */
import { userThemesLocation } from '@/user-themes.js';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as publicSurface from '@/index.js';
import {
  THEME_APPLY_TOOL_NAME,
  THEME_LIST_TOOL_NAME,
  THEME_SAVE_TOOL_NAME,
  THEME_TYPOGRAPHY_TOOL_NAME,
} from '@/config.js';
import { createAppThemeTools } from '@/tools.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 四件工具**在模型请求里那份定义**的全文：名字 + 描述 + 入参模式。 */
function describedTools(): ReadonlyMap<string, string> {
  const tools = createAppThemeTools({
    themes: userThemesLocation({ home: '/tmp/topos-app-theme-none' }, 'local'),
    ask: () => Promise.resolve({ outcome: 'answered' as const }),
    appearance: { read: () => ({}), write: () => undefined },
    onApplied: () => undefined,
  });
  return new Map(
    tools.map((tool) => [tool.name, `${tool.description}\n${JSON.stringify(tool.inputSchema)}`]),
  );
}

describe('外观只走工具面', () => {
  it('包里没有提示词目录，发布物也不再声明它', async () => {
    const entries = await readdir(packageRoot);
    const manifest = (await import('../package.json', { with: { type: 'json' } })) as unknown as {
      default: { files: string[] };
    };

    expect(entries).not.toContain('prompts');
    expect(manifest.default.files).not.toContain('prompts');
  });

  it('公开面上没有任何一个提示词接线点——组合根想接也接不上', () => {
    const named = Object.keys(publicSurface).filter((name) => /prompt/iu.test(name));

    expect(named).toEqual([]);
  });

  it('离开提示词的那几句话都落在工具自己的描述里，而不是凭空消失', () => {
    const tools = describedTools();

    // 主题标识只认 `theme_list` 给的那份——凭印象猜一个会白占用户一次弹窗。
    expect(tools.get(THEME_APPLY_TOOL_NAME)).toContain(THEME_LIST_TOOL_NAME);
    // 换外观每一次都要用户当场同意，拒绝是正常结局。
    expect(tools.get(THEME_APPLY_TOOL_NAME)).toMatch(/同意/u);
    // 存下来不等于用上。
    expect(tools.get(THEME_SAVE_TOOL_NAME)).toContain(THEME_APPLY_TOOL_NAME);
    // 对比度门槛写在它真正被判定的那一格上。
    expect(tools.get(THEME_SAVE_TOOL_NAME)).toContain('4.5:1');
    // 字号是另一件工具，不必为「把字调大一点」新存一套主题。
    expect(tools.get(THEME_APPLY_TOOL_NAME)).toContain(THEME_TYPOGRAPHY_TOOL_NAME);
  });
});
