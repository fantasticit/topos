import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const sourceRoot = path.resolve(import.meta.dirname, '../../src');
const dataPlaneRoots = [
  path.join(sourceRoot, 'features/launchpad/data'),
  path.join(sourceRoot, 'features/launchpad/model/asset-types.ts'),
  path.join(sourceRoot, 'app/composition/host-actions.ts'),
  path.join(sourceRoot, 'app/composition/host-commands.ts'),
  path.join(sourceRoot, 'app/composition/live-state.ts'),
  path.join(sourceRoot, 'app/composition/use-catalog-invalidation.ts'),
];

function sourceFiles(entry: string): readonly string[] {
  if (/\.tsx?$/u.test(entry)) {
    return [entry];
  }
  return readdirSync(entry, { recursive: true, withFileTypes: true })
    .filter((candidate) => candidate.isFile() && /\.tsx?$/u.test(candidate.name))
    .map((candidate) => path.join(candidate.parentPath, candidate.name));
}

function violationsOf(pattern: RegExp): readonly string[] {
  return dataPlaneRoots.flatMap(sourceFiles).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return pattern.test(source) ? [path.relative(sourceRoot, file)] : [];
  });
}

describe('Workflow catalog 的 App 数据面所有权', () => {
  it('不再静态拥有 Workflow catalog、RPC 或状态投影', () => {
    expect(
      violationsOf(/workflow\.(?:list|read|write|remove)|\bworkflows\b|['"]workflow['"]/u),
    ).toEqual([]);
  });

  it('不保留宿主未实现且零消费者的资产删除链', () => {
    expect(violationsOf(/\b(?:removeAsset|deleteAsset|asset-removed)\b/u)).toEqual([]);
  });
});
