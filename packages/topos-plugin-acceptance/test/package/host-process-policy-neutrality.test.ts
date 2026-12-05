/**
 * 宿主的通用 process policy 文件不含具体插件的 request 或 executable 名称。
 * 跨包的归属断言住验收层：宿主自己的测试树里不得出现这些词（`platform-plugin-ownership`）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

const SRC_ROOT = path.resolve(import.meta.dirname, '../../../topos-host/src');
const FILES = [
  'host-process-policy-wire.ts',
  'local-process-deployment.ts',
  'plugin-background-services.ts',
  'plugin-process-scope.ts',
  'process-grant-rpc.ts',
] as const;
const FORBIDDEN = ['local-engines-check', 'codex', 'claude', 'gemini', 'antigravity'] as const;

it('通用 process policy 文件不含具体插件 request 或 executable 名称', () => {
  const offenders = FILES.flatMap((file) => {
    const source = readFileSync(path.join(SRC_ROOT, file), 'utf8');
    const hits = FORBIDDEN.filter((word) => source.includes(word));
    return hits.length === 0 ? [] : [`${file}: ${hits.join(', ')}`];
  });

  expect(offenders).toEqual([]);
});
