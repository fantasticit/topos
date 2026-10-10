/**
 * **平台五包整树不含 External Agent 的领域字节**（硬切 C8-7，台账 `@topos/plugin-external-agent` 行关闭判据一）。
 *
 * App 那一份（`external-agent-app-domain-bytes`）只扫 App；这一份把同一个扫描器扩到 core / host / app /
 * cli / desktop 五个平台包的**整棵树**（源码、用例、脚本、构建与包配置、Rust 壳），外加轨迹插件的源码
 * （它曾带一张按 External 事件名写的静态表）。宿主替 External 留的门面、会话建会话时的执行引擎参数、
 * 会话列表上的旧 DTO、生产依赖与测试别名，任何一个回来都会在这里红。
 *
 * 豁免只有一类：「退役叫法」门禁必须写出被退役的那个词才扫得出它（`rules/user-facing-copy.md`）。
 * 逐文件、逐词登记，**只许缩**。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { externalHitsIn, filesUnder, type DomainHit } from '../fixtures/external-domain-scan.js';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PLATFORM_ROOTS = [
  'packages/topos-core',
  'packages/topos-host',
  'packages/topos-app',
  'packages/topos-cli',
  'packages/topos-desktop',
  'packages/topos-plugin-trajectory/src',
] as const;

const RETIRED_TERM_GATES: readonly { readonly file: string; readonly token: string }[] = [
  { file: 'packages/topos-app/test/package/user-facing-agent-copy.test.ts', token: '外部 Agent' },
  { file: 'packages/topos-host/test/package/user-facing-agent-copy.test.ts', token: '外部 Agent' },
];

function exempt(hit: DomainHit): boolean {
  return RETIRED_TERM_GATES.some((gate) => gate.file === hit.file && gate.token === hit.token);
}

describe('平台五包不含 External Agent 的领域字节', () => {
  const hits = externalHitsIn(WORKSPACE_ROOT, PLATFORM_ROOTS);

  it('豁免之外零命中', () => {
    expect(hits.filter((hit) => !exempt(hit))).toEqual([]);
  });

  it('每一条豁免都还在用（退役门禁删了，豁免也得跟着删）', () => {
    expect(
      RETIRED_TERM_GATES.filter(
        (gate) => !hits.some((hit) => hit.file === gate.file && hit.token === gate.token),
      ),
    ).toEqual([]);
  });

  it('扫描确实覆盖到了五个平台包（目录塌成空会让上面那条变成空头支票）', () => {
    for (const root of PLATFORM_ROOTS) {
      expect(filesUnder(path.join(WORKSPACE_ROOT, root)).length, root).toBeGreaterThan(10);
    }
  });
});
