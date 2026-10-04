import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';

const WORKSPACE_ROOT = path.resolve(process.cwd(), '../..');
const PROTECTED_PACKAGES = [
  'topos-core',
  'topos-host',
  'topos-app',
  'topos-cli',
  'topos-desktop',
  'topos-plugin-contract',
  'topos-plugin-runtime',
  'topos-plugin-node-api',
  'topos-plugin-ui-api',
  'topos-ui',
] as const;
const LEDGER_FILE = path.join(
  WORKSPACE_ROOT,
  'openspec/changes/topos-unified-plugin-boundary/migration-ledger.md',
);
const EXTERNAL_AGENT_PLATFORM_IDENTIFIERS = ['externalSupervisor'] as const;
const SKILL_OWNER_DIRECTORY = 'topos-plugin-skill';
const SKILL_IDENTIFIER_HISTORY = [
  'PLUGIN_DEV_SKILL',
  'SkillAvatarRef',
  'SkillSource',
  'SKILL_FILE_NAME',
  'USER_SKILLS_DIRNAME',
  'archive-names',
  'catalog-skills',
  'create-topos-plugin',
  'data-skill-toggle',
  '56-skills',
  'skill-catalog',
  'skillCatalog',
  'skillCatalogOf',
  'skillCapsuleOf',
  'skillId',
  'skill_install',
  'skillDirs',
  'skillNameOf',
  'skillsFollowingSummon',
  'workspaceSkillSource',
  'createNodeSkillSource',
  'unknown-skill',
  'onManageSkills',
  'expert-skills',
] as const;
const SKILL_TEXT_HISTORY = [
  {
    packageName: 'topos-core',
    terms: ['SKILL.md', 'create-topos-plugin', '自带技能', '技能'],
  },
  {
    packageName: 'topos-plugin-acceptance',
    terms: ['onManageSkills'],
  },
] as const;
const THIS_FILE = path.resolve(import.meta.filename);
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

function ownershipPackageNames(): readonly string[] {
  const ledger = readFileSync(LEDGER_FILE, 'utf8');
  const sectionKinds = ['业务插件', 'provider'];
  const owners = new Set<string>();
  for (const kind of sectionKinds) {
    const match = new RegExp(
      `^## (\\d+) 个\\s*${kind}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`,
      'mu',
    ).exec(ledger);
    if (match === null) {
      throw new Error(`迁移台账缺少结构化分区：${kind}。`);
    }
    const declaredCount = match[1];
    const body = match[2];
    if (declaredCount === undefined || body === undefined) {
      throw new Error(`迁移台账分区 ${kind} 缺少行数或表格正文。`);
    }
    const rows = body
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) =>
        line
          .slice(1, -1)
          .split('|')
          .map((cell) => cell.trim()),
      );
    if (rows.length < 3 || rows.some((row) => row.length !== 6)) {
      throw new Error(`迁移台账分区 ${kind} 不是六列 Markdown 表格。`);
    }
    const expectedRows = Number.parseInt(declaredCount, 10);
    if (
      rows[0]?.[0] !== '所有者' ||
      rows[0]?.[5] !== '状态' ||
      rows[1]?.some((cell) => !/^:?-+:?$/u.test(cell)) === true ||
      rows.length - 2 !== expectedRows
    ) {
      throw new Error(`迁移台账分区 ${kind} 的表头、分隔行或行数不符合结构契约。`);
    }
    for (const row of rows.slice(2)) {
      const ownerCell = row[0];
      const status = row[5];
      const owner =
        ownerCell === undefined ? undefined : /^`(@topos\/[a-z0-9-]+)`$/u.exec(ownerCell)?.[1];
      if (
        owner === undefined ||
        status === undefined ||
        !['入口已统一', '运行装配单轨', '待迁出', '关闭'].includes(status)
      ) {
        throw new Error(`迁移台账含无法解析的 owner/status：${row.join(' | ')}`);
      }
      if (status === '关闭') {
        if (owners.has(owner)) {
          throw new Error(`迁移台账重复关闭 owner：${owner}。`);
        }
        owners.add(owner);
      }
    }
  }
  if (owners.size === 0) {
    throw new Error('迁移台账没有任何结构化的「关闭」owner。');
  }
  return [...owners].sort();
}

function packageDirectoryOf(packageName: string): string {
  const packagesRoot = path.join(WORKSPACE_ROOT, 'packages');
  const directory = readdirSync(packagesRoot).find((candidate) => {
    const packageFile = path.join(packagesRoot, candidate, 'package.json');
    try {
      const manifest = parseToposPluginManifest(readFileSync(packageFile, 'utf8'));
      return manifest.id === packageName;
    } catch {
      return false;
    }
  });
  if (directory === undefined) {
    throw new Error(`迁移台账声明的已关闭 owner 包不存在：${packageName}。`);
  }
  return directory;
}

function ownedIdentifiers(): readonly string[] {
  const identifiers = new Set<string>();
  for (const packageName of ownershipPackageNames()) {
    const directory = packageDirectoryOf(packageName);
    const manifest = parseToposPluginManifest(
      readFileSync(path.join(WORKSPACE_ROOT, 'packages', directory, 'package.json'), 'utf8'),
    );
    identifiers.add(manifest.id);
    identifiers.add(manifest.capability.key);
    if (manifest.capability.environmentKey !== undefined) {
      identifiers.add(manifest.capability.environmentKey);
    }
    for (const slot of manifest.capability.modelSlots) {
      addStringField(identifiers, slot, 'key');
    }
    for (const declarations of Object.values(manifest.declares)) {
      if (!Array.isArray(declarations)) {
        continue;
      }
      for (const declaration of declarations) {
        if (typeof declaration === 'string' && declaration !== '') {
          identifiers.add(declaration);
        } else {
          addStringField(identifiers, declaration, 'id');
          addStringField(identifiers, declaration, 'key');
        }
      }
    }
    for (const source of manifest.migration?.legacySources ?? []) {
      for (const selector of source.selectors) {
        const finalSegment = selector
          .split('/')
          .at(-1)
          ?.replaceAll('~1', '/')
          .replaceAll('~0', '~');
        if (
          finalSegment !== undefined &&
          (finalSegment.endsWith('Id') || finalSegment.includes('.') || finalSegment.includes(':'))
        ) {
          identifiers.add(finalSegment);
        }
      }
    }
  }
  return [...identifiers].sort();
}

function skillOwnerIdentifiers(): readonly string[] {
  const manifest = parseToposPluginManifest(
    readFileSync(
      path.join(WORKSPACE_ROOT, 'packages', SKILL_OWNER_DIRECTORY, 'package.json'),
      'utf8',
    ),
  );
  return [manifest.id, ...SKILL_IDENTIFIER_HISTORY];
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
  it('五平台、四公共 API 与共享 UI 不复制 ledger 已关闭 owner 的 manifest 稳定标识', () => {
    const identifiers = ownedIdentifiers();
    const leaks = PROTECTED_PACKAGES.flatMap((packageName) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root).flatMap((file) => {
        const text = readFileSync(file, 'utf8');
        return identifiers
          .filter((identifier) => containsIdentifier(text, identifier))
          .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
      });
    });

    const summary = [...new Set(leaks.map((leak) => leak.identifier))].sort().map((identifier) => {
      const matching = leaks.filter((leak) => leak.identifier === identifier);
      return {
        identifier,
        count: matching.length,
        firstFile: matching[0]?.file,
      };
    });
    expect(summary, `共发现 ${leaks.length} 处 ledger 已关闭 owner 标识残留。`).toEqual([]);
  });

  it('通用进程监管注入口不以外部 Agent 领域命名', () => {
    const leaks = PROTECTED_PACKAGES.flatMap((packageName) => {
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

  it('Skill 尚待复审时，历史标识与注释/字符串领域语义仍保持零侵入', () => {
    const identifiers = skillOwnerIdentifiers();
    const identifierLeaks = PROTECTED_PACKAGES.flatMap((packageName) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root).flatMap((file) => {
        const text = readFileSync(file, 'utf8');
        return identifiers
          .filter((identifier) => containsIdentifier(text, identifier))
          .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
      });
    });
    const semanticLeaks = SKILL_TEXT_HISTORY.flatMap(({ packageName, terms }) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root)
        .filter((file) => path.resolve(file) !== THIS_FILE)
        .flatMap((file) => {
          const text = readFileSync(file, 'utf8');
          return terms
            .filter((term) => text.includes(term))
            .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
        });
    });

    expect([...identifierLeaks, ...semanticLeaks]).toEqual([]);
  });
});
