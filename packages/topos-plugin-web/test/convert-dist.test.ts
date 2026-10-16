/**
 * **产物路径**：sidecar 里加载的是 `dist/convert.js`，worker 加载的是 `dist/convert-core.js`；
 * 其余用例走源码，worker 加载的是 `convert-core.ts`（Node 原生剥类型）。两条路的差别实测
 * 咬过人（eval 线程里没有 `require`），所以这里现编一份产物再跑一遍。
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '..');

interface DistConvert {
  htmlToMarkdown(
    html: string,
    options?: { timeoutMs?: number },
  ): Promise<{ readonly text: string; readonly truncated: boolean }>;
  readonly CONVERT_TIMEOUT_HTML: string;
}

let dist: DistConvert;

beforeAll(async () => {
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { cwd: packageRoot });
  dist = (await import(
    pathToFileURL(path.join(packageRoot, 'dist', 'convert.js')).href
  )) as DistConvert;
}, 120_000);

describe('dist/convert.js', () => {
  it('转一页正常 HTML；超时之后再调用照常', async () => {
    expect((await dist.htmlToMarkdown('<h1>标题</h1><p>正文</p>')).text).toBe('# 标题\n\n正文');
    expect((await dist.htmlToMarkdown('<p>慢</p>', { timeoutMs: 1 })).text).toBe(
      dist.CONVERT_TIMEOUT_HTML,
    );
    expect((await dist.htmlToMarkdown('<p>恢复</p>')).text).toBe('恢复');
  });
});
