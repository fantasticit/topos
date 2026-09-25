import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cyclesOf, graphOf, modelGlobalsOf, violationsOf } from './module-graph.js';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const sources = new Map(
  readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => /\.(tsx?|css|png|webp)$/.test(file))
    .map((file) => [file.replaceAll('\\', '/'), readFileSync(path.join(sourceRoot, file), 'utf8')]),
);
const edges = graphOf(sources);

describe('客户端模块依赖边界', () => {
  it('导入路径存在且所有层和公开接口边界成立', () => {
    expect(violationsOf(edges)).toEqual([]);
  });
  it('纯模型不直接读取浏览器环境或操作 DOM', () => {
    expect(modelGlobalsOf(sources)).toEqual([]);
  });
  /*
   * **孤儿样式表。** CSS 模块的类名是 `styles.x` 这样取的：文件没人 import 时
   * `styles` 里根本没有那个键，`className={undefined}` 一声不响地什么都不上。
   * 真出现过——外部执行卡的边框、色轨与状态胶囊整份写进了一个零 import 的文件，
   * 界面上一个像素都没变，而类型、构建、lint 全绿。
   */
  it('每一份 CSS 模块都有导入者', () => {
    const imported = new Set(edges.filter((edge) => !edge.external).map((edge) => edge.to));
    const orphans = [...sources.keys()]
      .filter((file) => file.endsWith('.module.css') && !imported.has(file))
      .sort();
    expect(orphans).toEqual([]);
  });
  it('包括类型边和 CSS 的静态图没有循环', () => {
    expect(cyclesOf(edges)).toEqual([]);
    expect(cyclesOf(edges.filter((edge) => !edge.typeOnly))).toEqual([]);
  });
  it('根目录没有业务实现，布局壳不接收业务聚合状态', () => {
    expect([...sources.keys()].filter((file) => !file.includes('/')).sort()).toEqual([
      'index.ts',
      'main.tsx',
    ]);
    const shell = sources.get('app/shell/AppShell.tsx')!;
    expect(/\b(?:AppState|LiveState|HostActions|ShellProps)\b/.test(shell)).toBe(false);
  });
});

describe('边界检查器的反例', () => {
  it('别名、相对路径、动态导入、类型查询和转出都进入图', () => {
    const graph = graphOf(
      new Map([
        [
          'app/entry.ts',
          "import { value } from '@/features/a/model/index.js'; import type { Shape } from '../features/a/model/index.js'; export { type Shape } from '@/features/a/model/index.js'; const lazy = import('@/features/a/model/index.js'); type T = import('@/features/a/model/index.js').Shape;",
        ],
        ['features/a/model/index.ts', 'export const value = 1; export interface Shape {}'],
      ]),
    );
    expect(graph.map(({ to, typeOnly }) => [to, typeOnly])).toEqual([
      ['features/a/model/index.ts', false],
      ['features/a/model/index.ts', true],
      ['features/a/model/index.ts', true],
      ['features/a/model/index.ts', false],
      ['features/a/model/index.ts', true],
    ]);
  });
  it.each([
    ['shared/lib/x.ts', 'app/x.ts'],
    ['platform/host/x.ts', 'features/a/model/x.ts'],
    ['features/a/model/x.ts', 'features/a/ui/x.ts'],
    ['features/a/application/x.ts', 'features/a/data/x.ts'],
    ['features/a/ui/x.ts', 'features/a/data/x.ts'],
    ['features/a/model/x.ts', 'platform/host/x.ts'],
    ['features/a/ui/x.ts', 'features/b/model/x.ts'],
  ])('拒绝反向或私有导入：%s → %s', (from, to) => {
    const graph = graphOf(
      new Map([
        [from, `import type { T } from '@/${to.replace(/\.ts$/, '.js')}';`],
        [to, 'export type T = string;'],
      ]),
    );
    expect(violationsOf(graph).length).toBeGreaterThan(0);
  });
  it('缺失路径不能因解析失败而被静默漏掉', () => {
    expect(violationsOf(graphOf(new Map([['app/x.ts', "import '@/missing.js';"]])))).toEqual([
      'app/x.ts → missing.js: 路径不存在',
    ]);
  });
  it('识别类型环、运行时环和 CSS 环', () => {
    const graph = graphOf(
      new Map([
        ['a.ts', "import type { T } from './b.js';"],
        ['b.ts', "export { value } from './a.js';"],
        ['c.css', '@import "./d.css";'],
        ['d.css', '@import "./c.css";'],
      ]),
    );
    expect(cyclesOf(graph)).toEqual([
      ['a.ts', 'b.ts'],
      ['c.css', 'd.css'],
    ]);
    expect(cyclesOf(graph.filter((edge) => !edge.typeOnly))).toEqual([['c.css', 'd.css']]);
  });
  it('读取环境与纯数据属性有区别', () => {
    expect(
      modelGlobalsOf(
        new Map([
          ['features/a/model/x.ts', 'const x = navigator.platform; const y = { document: "值" };'],
        ]),
      ),
    ).toEqual(['features/a/model/x.ts: navigator']);
  });
});
