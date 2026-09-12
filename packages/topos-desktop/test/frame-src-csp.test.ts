/**
 * **预览区里那一格 `iframe` 要加载得出来**（`topos-preview-open-url` D7）。
 *
 * 这条策略此前**没有 `frame-src`**，于是它回落到 `default-src 'self'`——`iframe` 加载
 * `http://127.0.0.1:*` 会被直接挡掉，**而且挡得悄无声息**：页面不报错、控制台一行警告
 * 在打包后的应用里也没人看得见，用户得到的是一格永远空白的预览。
 *
 * 补这一格时**必须把既有那两处一起写进去**，否则这一改会把它们弄坏：`frame-src` 一旦
 * 出现，就不再回落到 `default-src`，而 `srcDoc` 与 `data:` 两种预览都在用 `iframe`。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  app?: { security?: { csp?: Record<string, readonly string[]> } };
};

const frameSrc = conf.app?.security?.csp?.['frame-src'] ?? [];

describe('内容安全策略里的框架来源', () => {
  it('本机网页放得进来', () => {
    expect(frameSrc).toContain('http://127.0.0.1:*');
    expect(frameSrc).toContain('http://localhost:*');
  });

  /**
   * 既有那两处预览：HTML 预览用 `srcDoc`，我的文件里的 PDF 预览用 `data:` 地址。
   *
   * **两半的把握程度不一样，如实分开说。** `data:` 那一半确定：`frame-src` 一旦出现就
   * 不再回落到 `default-src`，漏写即挡掉。`srcDoc` 那一半**没有在真 WebView 上验证过**
   * ——srcdoc 帧的文档地址是 `about:srcdoc`，走的是 CSP 继承而不是 `frame-src` 匹配，
   * 多半不受影响。写上 `'self'` 是个无害的超集，但这里不把它说成实测结论。
   */
  it('既有的两处预览不被这条策略弄坏', () => {
    expect(frameSrc).toContain("'self'");
    expect(frameSrc).toContain('data:');
  });

  /**
   * `https:` 是**用户定的范围**（"本机 + 任意 https"）。放开的是策略，不是入口：
   * 今天没有任何一条路会往预览区里放一个 https 页面（宿主只接管本机地址，
   * 界面那一侧的 `isLocalPageUrl` 再判一次）。
   */
  it('https 在策略上是放开的', () => {
    expect(frameSrc).toContain('https:');
  });

  /**
   * **不许放开 `http:`。** 那等于任何一个明文地址都能被塞进这一格，而这一格里的页面
   * 拿着 `allow-scripts allow-same-origin`。本机那两条是带主机名的，不是通配。
   */
  it('不放开任意明文地址', () => {
    expect(frameSrc).not.toContain('http:');
    expect(frameSrc).not.toContain('*');
  });
});
