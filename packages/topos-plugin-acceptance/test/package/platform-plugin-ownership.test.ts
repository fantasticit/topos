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
  'topos-plugin-automation',
  'topos-plugin-skill',
  'topos-plugin-trajectory',
  'topos-plugin-wiki',
] as const;
const ASSISTANT_CHANNEL_OWNED_IDENTIFIERS = [
  '@topos/plugin-assistant-channels',
  'connector_send',
  'assistant.local',
  'assistant.open',
  'assistant.list',
  'assistant.remove',
  'assistant.save',
  'connector.list',
  'connector.auth.begin',
  'connector.auth.status',
  'connector.auth.cancel',
  'connector.configure',
  'connector.update',
  'connector.remove',
  'connector.test-send',
  'connector.retry',
  'assistant-channel-settings',
  'assistant-channels',
  'assistant-channels.sessions',
  'assistant-channels.outbound',
  'assistant-channels.runtime',
  '@topos/plugin-assistant-channels.connectors',
  'connectors',
  'ConnectorsPane',
  'LazyConnectorsPane',
] as const;
const ASSISTANT_CHANNEL_OWNED_STRING_LITERALS = ['assistants'] as const;
const EXTERNAL_AGENT_PLATFORM_IDENTIFIERS = ['externalSupervisor'] as const;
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
  'coverage',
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

function addOwnedTitle(identifiers: Set<string>, value: string): void {
  // 两个字的自然语言标题不是稳定标识；例如「轨迹」也是 core 对执行记录的合法通用称呼。
  if ([...value].length >= 3) {
    identifiers.add(value);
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
    addOwnedTitle(identifiers, manifest.capability.title);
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

function containsStringLiteral(text: string, value: string): boolean {
  return new RegExp(`(['"\`])${escaped(value)}\\1`, 'u').test(text);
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

  it('消息通道已迁出的包名与唯一领域标识不回流到五个平台包', () => {
    const leaks = PLATFORM_PACKAGES.flatMap((packageName) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root).flatMap((file) => {
        const text = readFileSync(file, 'utf8');
        const identifiers: readonly string[] = [
          ...ASSISTANT_CHANNEL_OWNED_IDENTIFIERS.filter((identifier) =>
            containsIdentifier(text, identifier),
          ),
          ...ASSISTANT_CHANNEL_OWNED_STRING_LITERALS.filter((identifier) =>
            containsStringLiteral(text, identifier),
          ),
        ];
        return identifiers.map((identifier) => ({
          file: path.relative(WORKSPACE_ROOT, file),
          identifier,
        }));
      });
    });

    expect(leaks).toEqual([]);
  });

  it('通用进程监管注入口不以外部 Agent 领域命名', () => {
    const leaks = PLATFORM_PACKAGES.flatMap((packageName) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root).flatMap((file) => {
        const text = readFileSync(file, 'utf8');
        return EXTERNAL_AGENT_PLATFORM_IDENTIFIERS.filter((identifier) =>
          containsIdentifier(text, identifier),
        ).map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
      });
    });

    expect(leaks).toEqual([]);
  });
});
