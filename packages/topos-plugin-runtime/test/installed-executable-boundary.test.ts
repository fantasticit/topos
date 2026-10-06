import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { activateCandidates } from '@/candidate-pipeline.js';
import type { InstalledPluginCandidate } from '@/candidate-pipeline.js';
import { discoverStagedInstalledPlugins } from '@/installed-discovery.js';

const roots: string[] = [];
type InstalledLoaderKey = Extract<keyof InstalledPluginCandidate, `load${string}`>;
const installedLoaderTypeBoundary: [InstalledLoaderKey] extends [never] ? true : false = true;

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function installedPackage() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-installed-executable-boundary-'));
  roots.push(root);
  const packageRoot = path.join(root, 'fixture');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await Promise.all([
    writeFile(path.join(packageRoot, 'dist/plugin.js'), 'export function activate() {}\n'),
    writeFile(path.join(packageRoot, 'dist/migrate.js'), 'export function migrate() {}\n'),
    writeFile(path.join(packageRoot, 'dist/expert.js'), 'export function migrate() {}\n'),
  ]);
  await writeFile(
    path.join(packageRoot, 'package.json'),
    JSON.stringify({
      name: '@fixture/installed-executable-boundary',
      version: '1.0.0',
      type: 'module',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        migration: {
          entry: 'dist/migrate.js',
          legacySources: [
            { id: 'legacy', locator: 'doc:config.json', selectors: ['/legacy'], required: true },
          ],
          targets: [{ locator: 'doc:config.json', selectors: ['/extensions/fixture'] }],
        },
        capability: {
          key: 'installed-executable-boundary',
          title: '安装插件执行边界夹具',
          description: '验证安装插件不能在主进程取得可执行入口。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          expertPackageMigrations: [{ id: 'legacy-expert', entry: 'dist/expert.js' }],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
  return packageRoot;
}

describe('installed 主进程执行边界', () => {
  it('即使 installed 候选误入激活管线也不携带 loader 且不会 import', async () => {
    const packageRoot = await installedPackage();
    const importModule = vi.fn(async () => ({ activate() {} }));
    const discovery = await discoverStagedInstalledPlugins(
      [{ directory: 'fixture', packageRoot }],
      { importModule },
    );
    const candidate = discovery.candidates[0]!;

    const pipeline = await activateCandidates(discovery.candidates);

    expect(
      Reflect.ownKeys(candidate).filter(
        (key): key is string => typeof key === 'string' && key.startsWith('load'),
      ),
    ).toEqual([]);
    expect(installedLoaderTypeBoundary).toBe(true);
    expect(pipeline.outcomes).toEqual([
      expect.objectContaining({
        pluginId: '@fixture/installed-executable-boundary',
        state: 'unavailable',
        code: 'PLUGIN_INSTALLED_EXECUTOR_UNAVAILABLE',
      }),
    ]);
    expect(importModule).not.toHaveBeenCalled();
    await pipeline.revoke();
  });

  it('installed discovery 源码不能回流模块 loader 或伪装成 bundled executable', async () => {
    const source = await readFile(path.resolve('src/installed-discovery.ts'), 'utf8');
    const sourceFile = ts.createSourceFile(
      'installed-discovery.ts',
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const violations: string[] = [];
    const forbiddenImports = new Set([
      'expertPackageMigrationModuleOf',
      'pluginMigrationModuleOf',
      'pluginModuleOf',
    ]);
    const propertyName = (node: ts.PropertyName): string | undefined =>
      ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : undefined;
    const referencesBundledExecutable = (type: ts.TypeNode): boolean => {
      let found = false;
      const inspect = (node: ts.Node): void => {
        if (ts.isIdentifier(node) && node.text === 'BundledExecutablePluginCandidate') {
          found = true;
        }
        ts.forEachChild(node, inspect);
      };
      inspect(type);
      return found;
    };
    const visit = (node: ts.Node): void => {
      if (
        ts.isImportSpecifier(node) &&
        forbiddenImports.has((node.propertyName ?? node.name).text)
      ) {
        violations.push(`import:${(node.propertyName ?? node.name).text}`);
      }
      if (
        (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node)) &&
        propertyName(node.name)?.startsWith('load') === true
      ) {
        violations.push(`property:${propertyName(node.name) ?? ''}`);
      }
      if (
        (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
        referencesBundledExecutable(node.type)
      ) {
        violations.push('cast:BundledExecutablePluginCandidate');
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);

    expect(violations).toEqual([]);
  });
});
