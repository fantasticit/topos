import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const sourceRoot = path.resolve(import.meta.dirname, '../../src');
const packageRoot = path.resolve(import.meta.dirname, '../..');
const conversationRoot = path.join(sourceRoot, 'features/conversation');
const dataPlaneRoots = [
  path.join(sourceRoot, 'features/launchpad/data'),
  path.join(sourceRoot, 'features/launchpad/model/asset-types.ts'),
  path.join(sourceRoot, 'app/composition/host-actions.ts'),
  path.join(sourceRoot, 'app/composition/host-commands.ts'),
  path.join(sourceRoot, 'app/composition/live-state.ts'),
  path.join(sourceRoot, 'app/composition/use-catalog-invalidation.ts'),
];
const catalogFixtureFiles = [
  'gallery/app-preview.tsx',
  'test/plugin-card-preview.tsx',
  'test/features/capabilities/ui/capability-pane.test.tsx',
];

function sourceFiles(entry: string, filePattern = /\.tsx?$/u): readonly string[] {
  if (filePattern.test(entry)) {
    return [entry];
  }
  return readdirSync(entry, { recursive: true, withFileTypes: true })
    .filter((candidate) => candidate.isFile() && filePattern.test(candidate.name))
    .map((candidate) => path.join(candidate.parentPath, candidate.name));
}

function violationsOf(pattern: RegExp): readonly string[] {
  return dataPlaneRoots
    .flatMap((entry) => sourceFiles(entry))
    .flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return pattern.test(source) ? [path.relative(sourceRoot, file)] : [];
    });
}

function matchingFiles(files: readonly string[], pattern: RegExp): readonly string[] {
  return files.filter((file) => pattern.test(readFileSync(path.join(packageRoot, file), 'utf8')));
}

describe('Workflow catalog 的 App 数据面所有权', () => {
  it('conversation 生产源码不再保留 workflow 行分类或渲染分支', () => {
    expect(
      sourceFiles(conversationRoot).flatMap((file) =>
        /(['"])workflow\1/u.test(readFileSync(file, 'utf8'))
          ? [path.relative(sourceRoot, file)]
          : [],
      ),
    ).toEqual([]);
  });

  it('不再静态拥有 Workflow catalog、RPC 或状态投影', () => {
    expect(
      violationsOf(/workflow\.(?:list|read|write|remove)|\bworkflows\b|['"]workflow['"]/u),
    ).toEqual([]);
  });

  it('不保留宿主未实现且零消费者的资产删除链', () => {
    expect(violationsOf(/\b(?:removeAsset|deleteAsset|asset-removed)\b/u)).toEqual([]);
  });

  it('整棵生产源码不再给旧 Workflow 页面保留入口或页面语义', () => {
    expect(
      sourceFiles(sourceRoot, /\.(?:css|tsx?)$/u).flatMap((file) =>
        /\bworkflows\b/u.test(readFileSync(file, 'utf8')) ? [path.relative(sourceRoot, file)] : [],
      ),
    ).toEqual([]);
  });

  it('通用插件目录 fixture 不再借官方 Workflow 插件身份验证平台行为', () => {
    expect(matchingFiles(catalogFixtureFiles, /@topos\/plugin-workflow(?![a-z0-9-])/u)).toEqual([]);
  });
});
