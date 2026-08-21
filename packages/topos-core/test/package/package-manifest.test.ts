import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface Manifest {
  name: string;
  type: string;
  exports: Record<string, { types: string; import: string } | string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const manifest = JSON.parse(
  readFileSync(path.join(packageRoot, 'package.json'), 'utf8'),
) as Manifest;

/** dist 产物路径回推到源码路径：./dist/protocol/index.js → src/protocol/index.ts */
function sourceOf(distPath: string): string {
  return path.join(packageRoot, distPath.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'));
}

describe('包骨架', () => {
  it('包名与模块类型固定为 @topos/core 的 ESM 包', () => {
    expect(manifest.name).toBe('@topos/core');
    expect(manifest.type).toBe('module');
  });

  it('导出五入口：运行时 . 、零依赖的 ./protocol 与 ./observability 、./deploy 、./rate-limit', () => {
    expect(Object.keys(manifest.exports)).toContain('.');
    expect(Object.keys(manifest.exports)).toContain('./protocol');
    /*
     * `./observability` 与 `./protocol` 同类：**零运行时依赖**，跑在 webview 里的
     * 桌面端直接引得动。折叠只吃事件数组（design D6），因此它不该、也不需要把整个
     * 运行时（store 的本地实现、node 适配层）一起拖进浏览器。
     */
    expect(Object.keys(manifest.exports)).toContain('./observability');
    /*
     * `./deploy` 单开窄入口而不是从 `.` 转出，有两个理由：
     *  - 根入口的 `index.ts` 已经顶到 `max-lines` 的 500 行上限，加不进去；
     *  - 更要紧的是**只想公开这一件事**。整个 `src/node/` 是适配层，其余的
     *    仍然不该被宿主直接拿到。
     */
    expect(Object.keys(manifest.exports)).toContain('./deploy');
    /*
     * **`./skills` 已经没了。** 技能整块（含 `skill_install`）搬去了
     * `@topos/plugin-skill`，两个宿主改从那个包引。留着一个指向已删文件的子路径
     * 导出，后果是**装了包才发现**：`node` 解析到一条不存在的 `dist` 路径，
     * 而源码树上一个字都不报。反向断言在这里，删掉它才是完整的搬家。
     */
    expect(Object.keys(manifest.exports)).not.toContain('./skills');
    /*
     * `./rate-limit` 同上一条的第一个理由：根入口加不进去了。第二个理由也一样——
     * **只想公开这一件事**：宿主要造的是那**一个**被父代理、子代理、团队成员共用的
     * 限流闸（额度是端点上的共享资源，各造一份等于没限），而模型子模块的其余部分
     * 该走 `.` 就走 `.`。
     */
    expect(Object.keys(manifest.exports)).toContain('./rate-limit');
  });

  it.each(['.', './protocol', './observability', './deploy', './rate-limit'])(
    '入口 %s 同时声明 types 与 import，且源文件存在',
    (entry) => {
      const target = manifest.exports[entry];

      expect(typeof target).toBe('object');
      if (typeof target !== 'object') {
        return;
      }
      expect(target.import.endsWith('.js')).toBe(true);
      expect(target.types.endsWith('.d.ts')).toBe(true);
      expect(existsSync(sourceOf(target.import))).toBe(true);
    },
  );
});
