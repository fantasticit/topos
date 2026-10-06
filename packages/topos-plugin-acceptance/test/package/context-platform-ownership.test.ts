import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PLATFORM_ROOTS = ['topos-host', 'topos-app', 'topos-cli'].map((name) =>
  path.join(WORKSPACE_ROOT, 'packages', name),
);
const HOST_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-host');
const CLI_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-cli');
const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules']);
const CONTEXT_OWNER_PATTERN =
  /@topos\/plugin-context(?![a-z0-9-])|topos-plugin-context(?![a-z0-9-])/gu;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface OwnershipLeak {
  readonly file: string;
  readonly line: number;
  readonly source: 'path' | 'symlink' | 'text';
  readonly token: string;
}

interface ScannedEntry {
  readonly file: string;
  readonly readableFile: boolean;
  readonly symlinkTarget?: string;
}

function entriesIn(root: string): readonly ScannedEntry[] {
  return readdirSync(root, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        const directory = { file: target, readableFile: false };
        return IGNORED_DIRECTORIES.has(entry.name)
          ? [directory]
          : [directory, ...entriesIn(target)];
      }
      return [
        {
          file: target,
          readableFile: entry.isFile(),
          symlinkTarget: entry.isSymbolicLink() ? readlinkSync(target) : undefined,
        },
      ];
    });
}

function workspacePathOf(file: string): string {
  return path.relative(WORKSPACE_ROOT, file).replaceAll('\\', '/');
}

function textOf(file: string): string | undefined {
  const bytes = readFileSync(file);
  if (bytes.includes(0)) {
    return undefined;
  }
  try {
    return UTF8_DECODER.decode(bytes);
  } catch {
    return undefined;
  }
}

function ownershipLeaksIn(root: string): readonly OwnershipLeak[] {
  return entriesIn(root).flatMap(({ file, readableFile, symlinkTarget }) => {
    const relative = workspacePathOf(file);
    const pathLeaks = [...relative.matchAll(CONTEXT_OWNER_PATTERN)].map((match) => ({
      file: relative,
      line: 0,
      source: 'path' as const,
      token: match[0],
    }));
    const text = readableFile ? textOf(file) : undefined;
    const symlinkLeaks = [...(symlinkTarget ?? '').matchAll(CONTEXT_OWNER_PATTERN)].map(
      (match) => ({
        file: relative,
        line: 0,
        source: 'symlink' as const,
        token: match[0],
      }),
    );
    const textLeaks =
      text === undefined
        ? []
        : text.split('\n').flatMap((line, index) =>
            [...line.matchAll(CONTEXT_OWNER_PATTERN)].map((match) => ({
              file: relative,
              line: index + 1,
              source: 'text' as const,
              token: match[0],
            })),
          );
    return [...pathLeaks, ...symlinkLeaks, ...textLeaks];
  });
}

function typescriptSource(root: string): string {
  return entriesIn(root)
    .filter(({ file, readableFile }) => readableFile && /\.tsx?$/u.test(file))
    .flatMap(({ file }) => textOf(file) ?? [])
    .join('\n');
}

function propertyValueOf(
  object: ts.ObjectLiteralExpression,
  name: string,
): string | boolean | undefined {
  const property = object.properties.find(
    (candidate): candidate is ts.PropertyAssignment =>
      ts.isPropertyAssignment(candidate) && candidate.name.getText() === name,
  );
  const value = property?.initializer;
  if (value !== undefined && ts.isStringLiteral(value)) {
    return value.text;
  }
  if (value?.kind === ts.SyntaxKind.TrueKeyword) {
    return true;
  }
  if (value?.kind === ts.SyntaxKind.FalseKeyword) {
    return false;
  }
  return undefined;
}

function galleryCapabilityRows(): readonly Record<string, string | boolean | undefined>[] {
  const file = path.join(WORKSPACE_ROOT, 'packages', 'topos-app', 'gallery', 'app-preview.tsx');
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const declaration = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((candidate) => candidate.name.getText(source) === 'CAPABILITIES');
  const initializer = declaration?.initializer;
  if (initializer === undefined || !ts.isArrayLiteralExpression(initializer)) {
    return [];
  }
  const objects = initializer.elements.filter(ts.isObjectLiteralExpression);
  if (
    objects.length !== initializer.elements.length ||
    objects.some((object) =>
      object.properties.some(
        (property) =>
          !ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name),
      ),
    )
  ) {
    return [];
  }
  return objects.map((object) => ({
    enabled: propertyValueOf(object, 'enabled'),
    id: propertyValueOf(object, 'id'),
    packageName: propertyValueOf(object, 'packageName'),
    selfEnabled: propertyValueOf(object, 'selfEnabled'),
  }));
}

describe('Context owner 身份不侵入平台包', () => {
  it('Host、App 与 CLI 整棵包目录不保存 Context 的包名或目录名', () => {
    expect(PLATFORM_ROOTS.flatMap(ownershipLeaksIn)).toEqual([]);
  });

  it('App gallery 在原来的能力位置保留唯一中性开启 fixture', () => {
    const rows = galleryCapabilityRows();
    const fixtureIndex = rows.findIndex(({ id }) => id === 'fixture-budget');

    expect(rows).toHaveLength(11);
    expect(rows.filter(({ id }) => id === 'fixture-budget')).toEqual([
      {
        enabled: true,
        id: 'fixture-budget',
        packageName: '@fixture/budget',
        selfEnabled: true,
      },
    ]);
    expect(rows.slice(fixtureIndex - 1, fixtureIndex + 2).map(({ id }) => id)).toEqual([
      'fixture-pinned',
      'fixture-budget',
      'artifact',
    ]);
  });

  it('Host 不再静态物化 Context 配置、提示词标志或回读工具', () => {
    const text = typescriptSource(path.join(HOST_ROOT, 'src'));

    for (const forbidden of [
      'CONTEXT_CONFIG_KEY',
      'CONTEXT_PROMPT_FLAG',
      'blobReadToolExtension',
      'contextConfigOf',
      'ASSUMED_CONTEXT_WINDOW',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    expect(() => readFileSync(path.join(HOST_ROOT, 'src', 'context-config.ts'), 'utf8')).toThrow();
  });

  it('CLI 不再静态物化 Context 配置、提示词标志或回读工具', () => {
    const text = typescriptSource(path.join(CLI_ROOT, 'src'));

    for (const forbidden of [
      'CONTEXT_CONFIG_KEY',
      'CONTEXT_PROMPT_FLAG',
      'blobReadToolExtension',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    const pluginWiring = readFileSync(
      path.join(CLI_ROOT, 'src', 'commands', 'runtime-plugin-wiring.ts'),
      'utf8',
    );
    expect(pluginWiring).not.toContain('lifecycleId');
  });

  it('精确识别包名、目录名、包子路径与合法 replacement character 后的 owner', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-context-positive-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.txt'),
        [
          '@topos/plugin-context',
          '@topos/plugin-context/browser',
          '\uFFFD @topos/plugin-context',
        ].join('\n'),
        'utf8',
      );
      writeFileSync(path.join(root, 'directory-name.txt'), 'topos-plugin-context\n', 'utf8');

      expect(
        ownershipLeaksIn(root).map(({ line, source, token }) => ({ line, source, token })),
      ).toEqual([
        { line: 1, source: 'text', token: 'topos-plugin-context' },
        { line: 1, source: 'text', token: '@topos/plugin-context' },
        { line: 2, source: 'text', token: '@topos/plugin-context' },
        { line: 3, source: 'text', token: '@topos/plugin-context' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('近似名称 contextual 与 context-fork 不会被误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-context-negative-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.txt'),
        '@topos/plugin-contextual\n@topos/plugin-context-fork\ntopos-plugin-contextual\ntopos-plugin-context-fork\n',
        'utf8',
      );

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('只忽略精确的 coverage、dist 与 node_modules 目录', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-context-ignore-'));
    try {
      for (const directory of IGNORED_DIRECTORIES) {
        const ignored = path.join(root, directory);
        mkdirSync(ignored);
        writeFileSync(path.join(ignored, 'fixture.txt'), '@topos/plugin-context\n', 'utf8');
      }
      const distance = path.join(root, 'distance');
      mkdirSync(distance);
      writeFileSync(path.join(distance, 'fixture.txt'), '@topos/plugin-context\n', 'utf8');

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'text', token: '@topos/plugin-context' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('跳过含 NUL 或非法 UTF-8 的正文', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-context-binary-'));
    try {
      writeFileSync(
        path.join(root, 'nul.bin'),
        Buffer.concat([Buffer.from('@topos/plugin-context', 'utf8'), Buffer.from([0])]),
      );
      writeFileSync(
        path.join(root, 'invalid.bin'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('@topos/plugin-context', 'utf8')]),
      );

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('文件路径中的 owner 目录名也会被报告', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-context-path-'));
    try {
      const ownerDirectory = path.join(root, 'topos-plugin-context');
      mkdirSync(ownerDirectory);
      writeFileSync(path.join(ownerDirectory, 'neutral.ts'), 'export {};\n', 'utf8');

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'path', token: 'topos-plugin-context' },
        { source: 'path', token: 'topos-plugin-context' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('symlink 名称中的 owner 会命中路径审计', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-context-symlink-path-'));
    try {
      writeFileSync(path.join(root, 'neutral.txt'), 'neutral\n', 'utf8');
      symlinkSync('neutral.txt', path.join(root, 'topos-plugin-context'));

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'path', token: 'topos-plugin-context' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('中性 symlink 不跟随读取目标正文，也不误报路径', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-context-symlink-neutral-'));
    try {
      const ignored = path.join(root, 'dist');
      mkdirSync(ignored);
      writeFileSync(path.join(ignored, 'owner.txt'), '@topos/plugin-context\n', 'utf8');
      symlinkSync('dist/owner.txt', path.join(root, 'neutral-link'));

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('中性 symlink 名称仍会审计链接保存的 owner 目标字符串', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-context-symlink-target-'));
    try {
      symlinkSync('../../topos-plugin-context', path.join(root, 'neutral-link'));

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'symlink', token: 'topos-plugin-context' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
