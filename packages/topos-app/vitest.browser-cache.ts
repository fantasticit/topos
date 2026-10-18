import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const testRoot = path.join(here, 'test');

/**
 * 每个浏览器用例文件**独占一份** Vite 依赖预构建缓存目录。
 *
 * 各文件自己 `createServer({ configFile: false, … })`，配置相同的那几份会把同一个
 * `node_modules/.vite` 判为有效缓存而直接沿用。缓存一旦被沿用，Vite 就不再爬一遍入口，
 * 而上一份是按**别的页面**爬出来的：本页懒加载的依赖（富文本编辑器、日期库、Markdown
 * 渲染器）不在里面，只能在页面跑起来之后才被发现，Vite 于是「optimized dependencies
 * changed. reloading」整页重载。重载落在 `waitFor` 之后、`page.$eval` 之前时，用例报
 * `Execution context was destroyed`——推送门禁在负载下两次撞上，现场见
 * `openspec/changes/topos-browser-test-vite-cache/proposal.md`。
 *
 * 目录按用例文件相对 `test/` 的路径派生，同一份用例跨次运行沿用自己的缓存，不同用例互不覆盖。
 */
export function browserTestCacheDir(testFileUrl: string): string {
  const relative = path.relative(testRoot, fileURLToPath(testFileUrl));
  const name = relative.replace(/\.browser\.test\.tsx?$/u, '').replace(/[\\/]/gu, '__');
  return path.join(here, 'node_modules', '.vite-browser', name);
}
