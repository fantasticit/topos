import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * **跑覆盖率不该把开着的界面刷掉。**
 *
 * `coverage/lcov-report/` 下是几百个 `.html`，每跑一次 `test:coverage` 就整批重写一遍。
 * 它们躺在 Vite 的根目录里，于是每一个都触发一次整页重载——实测一次覆盖率跑完，
 * dev server 日志里是连着几百行 `page reload coverage/lcov-report/…`，
 * 而用户那一刻正在看的界面被冲掉了，**真正的改动淹在里面看不出来**。
 *
 * `dist` 同理：`pnpm -F @topos/app build` 与 dev server 同时开着是常态。
 *
 * ## 为什么扫源码而不是导入配置
 *
 * 那份配置用 `__dirname` 做别名解析，在 vitest 的 ESM 档下导进来要先垫一层，
 * 而垫的那一层本身会成为一处只有用例走得到的代码。**这一条要守的是"那两项在不在
 * 忽略名单里"，扫源码答得了这个问题。**
 */
describe('dev server 的文件监听', () => {
  const source = readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');

  it('产物与覆盖率报告不触发整页重载', () => {
    const ignored = /watch:\s*\{[^}]*ignored:\s*\[([^\]]*)\]/u.exec(source)?.[1] ?? '';

    expect(ignored, 'server.watch.ignored 一项都没有').not.toBe('');
    expect(ignored).toContain('coverage');
    expect(ignored).toContain('dist');
    /*
     * **`dist` 必须限定在本包，不许写成通配。** 工作区里 `node_modules` 底下的
     * `@topos` 各包是指向 `packages` 里对应目录的软链，通配的 dist 会把它们的产物
     * 一并忽略——
     * 而桌面端正是从它们的 `dist` 取代码的。实测过一次：改完 `@topos/plugin-team`
     * 重建产物，屏幕上毫无变化，因为 dev server 被告知"别看那里"。
     */
    expect(ignored, 'dist 被写成了通配，会连带忽略工作区包的产物').not.toContain("'**/dist/**'");
  });
});
