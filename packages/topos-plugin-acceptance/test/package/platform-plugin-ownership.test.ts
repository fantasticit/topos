import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';

const WORKSPACE_ROOT = path.resolve(process.cwd(), '../..');
const PLATFORM_PACKAGES = ['topos-core', 'topos-host', 'topos-app', 'topos-cli', 'topos-desktop'];
const MIGRATED_PLUGIN_PACKAGES = [
  'topos-plugin-app-theme',
  'topos-plugin-image-understanding',
  'topos-plugin-image-generation',
  'topos-plugin-wiki',
] as const;
/** 已从 Host 的依赖、别名与平台测试中切断，但其它平台面尚未关闭的插件。 */
const HOST_DETACHED_PLUGIN_PACKAGES = ['topos-plugin-skill'] as const;
const TEXT_EXTENSIONS = new Set([
  '.cjs',
  '.css',
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
  '.rs',
  '.toml',
  '.ts',
  '.tsx',
  '.yaml',
  '.yml',
]);
const IGNORED_DIRECTORIES = new Set([
  'binaries',
  'dist',
  'node_modules',
  'plugin-catalog',
  'sidecar',
  'target',
]);

function textFilesIn(root: string): readonly string[] {
  const files: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    if (directory === undefined) {
      continue;
    }
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) {
        pending.push(target);
      } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name))) {
        files.push(target);
      }
    }
  }
  return files;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function addStringField(identifiers: Set<string>, value: unknown, key: string): void {
  const field = recordOf(value)[key];
  if (typeof field === 'string' && field !== '') {
    identifiers.add(field);
  }
}

function ownedIdentifiers(): readonly string[] {
  const identifiers = new Set<string>();
  for (const directory of MIGRATED_PLUGIN_PACKAGES) {
    const manifest = parseToposPluginManifest(
      readFileSync(path.join(WORKSPACE_ROOT, 'packages', directory, 'package.json'), 'utf8'),
    );
    identifiers.add(manifest.id);
    identifiers.add(manifest.capability.key);
    identifiers.add(manifest.capability.title);
    for (const slot of manifest.capability.modelSlots) {
      addStringField(identifiers, slot, 'key');
      addStringField(identifiers, slot, 'title');
    }
    for (const tool of manifest.declares.tools) {
      addStringField(identifiers, tool, 'id');
      addStringField(identifiers, tool, 'title');
    }
    for (const source of manifest.migration?.legacySources ?? []) {
      for (const selector of source.selectors) {
        const finalSegment = selector.split('/').at(-1);
        if (finalSegment?.endsWith('Id') === true) {
          identifiers.add(finalSegment);
        }
      }
    }
  }
  return [...identifiers].sort();
}

function escaped(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function containsIdentifier(text: string, identifier: string): boolean {
  if (/^[A-Za-z0-9_-]+$/u.test(identifier)) {
    return new RegExp(`(?<![A-Za-z0-9_@-])${escaped(identifier)}(?![A-Za-z0-9_-])`, 'u').test(text);
  }
  return text.includes(identifier);
}

describe('已迁移插件的平台零侵入门禁', () => {
  it('core、host、app、cli、desktop 整棵文本树不复制已关闭插件所有的标识', () => {
    const identifiers = ownedIdentifiers();
    const leaks = PLATFORM_PACKAGES.flatMap((packageName) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root).flatMap((file) => {
        const text = readFileSync(file, 'utf8');
        return identifiers
          .filter((identifier) => containsIdentifier(text, identifier))
          .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
      });
    });

    expect(leaks).toEqual([]);
  });

  it('Host 整棵文本树不再静态点名已切断的插件包', () => {
    const identifiers = HOST_DETACHED_PLUGIN_PACKAGES.flatMap((directory) => {
      const manifest = parseToposPluginManifest(
        readFileSync(path.join(WORKSPACE_ROOT, 'packages', directory, 'package.json'), 'utf8'),
      );
      return [manifest.id, directory];
    });
    const root = path.join(WORKSPACE_ROOT, 'packages', 'topos-host');
    const leaks = textFilesIn(root).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return identifiers
        .filter((identifier) => containsIdentifier(text, identifier))
        .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
    });

    expect(leaks).toEqual([]);
  });
});
