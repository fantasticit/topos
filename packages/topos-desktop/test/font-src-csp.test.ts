/**
 * **带内嵌字体的演示文稿要显示得出来。**
 *
 * 演示文稿预览把 `ppt/fonts/*.fntdata` 解出来之后，以 `blob:` 地址交给浏览器加载。
 * 这条策略此前的 `font-src` 只有 `'self' data:` 与插件来源，于是带内嵌字体的文件
 * 在主窗口里一律显示「未能显示，文件可能已损坏」，而同一份文件在其它阅读器里打得开——
 * 不带内嵌字体的文件照常，所以只有「有些文件」坏。插件界面的策略（`@topos/host` 的
 * `plugin-surface.ts`）早就放行了 `blob:`，同一份文件在那里能显示，差别只在这一格。
 *
 * 为什么 SDK 必须用 `blob:`：见 `@topos/app` 的 `pptx-preview.browser.test.ts`
 * 里内嵌字体那一组用例——不放行时真浏览器里同一份夹具就打不开。
 *
 * `blob:` 只能指向本页自己造出来的对象，不放进任何外部来源。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  app?: { security?: { csp?: Record<string, readonly string[]> } };
};

const fontSrc = conf.app?.security?.csp?.['font-src'] ?? [];

describe('内容安全策略里的字体来源', () => {
  it('演示文稿的内嵌字体加载得进来', () => {
    expect(fontSrc).toContain('blob:');
  });

  it('既有的字体来源不被这一改弄坏', () => {
    expect(fontSrc).toContain("'self'");
    expect(fontSrc).toContain('data:');
  });
});
