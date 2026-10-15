import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

interface TextFile {
  readonly path: string;
  readonly text: string;
}

const acceptanceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cliRoot = path.resolve(acceptanceRoot, '../topos-cli');
const IGNORED_DIRS = new Set(['coverage', 'dist', 'node_modules']);
const TEXT_FILE = /\.(?:cjs|js|json|md|mjs|ts|tsx|ya?ml)$/u;
const PRIVATE_PERSISTENCE_IDENTITIES = [
  /@topos\/plugin-memory\/node/u,
  /topos-plugin-memory\/src\/node/u,
  /\bcreateFileMemoryMutationCoordinator\b/u,
];
const ALLOWED_MEMORY_VALUE_IMPORTS = new Set<string>();

function textFilesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return IGNORED_DIRS.has(entry) ? [] : textFilesUnder(full);
    }
    return TEXT_FILE.test(entry) ? [full] : [];
  });
}

function privatePersistenceOffenders(files: readonly TextFile[]): readonly string[] {
  return files
    .filter((file) => PRIVATE_PERSISTENCE_IDENTITIES.some((identity) => identity.test(file.text)))
    .map((file) => file.path);
}

function disallowedMemoryValueImports(file: TextFile): readonly string[] {
  if (!/\.[cm]?[jt]sx?$/u.test(file.path)) {
    return [];
  }
  const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true);
  return source.statements.flatMap((statement) => {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@topos/plugin-memory'
    ) {
      return [];
    }
    const clause = statement.importClause;
    if (clause === undefined || clause.isTypeOnly) {
      return [];
    }
    const offenders: string[] = [];
    if (clause.name !== undefined) {
      offenders.push('default');
    }
    const bindings = clause.namedBindings;
    if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
      offenders.push('*');
    }
    if (bindings !== undefined && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const importedName = element.propertyName?.text ?? element.name.text;
        if (!element.isTypeOnly && !ALLOWED_MEMORY_VALUE_IMPORTS.has(importedName)) {
          offenders.push(importedName);
        }
      }
    }
    return offenders.map((name) => `${file.path}:${name}`);
  });
}

describe('Memory 的 CLI 私有持久化所有权', () => {
  it('CLI 整包的 metadata、config、test 与 source 均不携带私有 Node 持久层', () => {
    const files = textFilesUnder(cliRoot).map((file) => ({
      path: path.relative(cliRoot, file),
      text: readFileSync(file, 'utf8'),
    }));

    expect(privatePersistenceOffenders(files)).toEqual([]);
    expect(files.flatMap(disallowedMemoryValueImports)).toEqual([]);
  });

  it('审计能抓住私有入口、源码 alias、协调器工厂与越界公共构造 API', () => {
    expect(
      privatePersistenceOffenders([
        { path: 'src/a.ts', text: "import '@topos/plugin-memory/node';" },
        { path: 'vitest.config.ts', text: '../topos-plugin-memory/src/node/index.ts' },
        { path: 'src/b.ts', text: 'createFileMemoryMutationCoordinator({ root })' },
        { path: 'src/c.ts', text: "import '@topos/plugin-memory';" },
      ]),
    ).toEqual(['src/a.ts', 'vitest.config.ts', 'src/b.ts']);
    expect(
      disallowedMemoryValueImports({
        path: 'src/c.ts',
        text: `import {
          MEMORY_CONFIG_KEY,
          type MemoryConfig,
          createMemoryRepositoryFor,
        } from '@topos/plugin-memory';`,
      }),
    ).toEqual(['src/c.ts:MEMORY_CONFIG_KEY', 'src/c.ts:createMemoryRepositoryFor']);
    expect(
      disallowedMemoryValueImports({
        path: 'src/d.ts',
        text: "import { MEMORY_CONFIG_KEY, memoryEmbeddingConfigFor } from '@topos/plugin-memory';",
      }),
    ).toEqual(['src/d.ts:MEMORY_CONFIG_KEY', 'src/d.ts:memoryEmbeddingConfigFor']);
    expect(
      disallowedMemoryValueImports({
        path: 'src/e.ts',
        text: "import { createMemoryRepositoryFor as MEMORY_CONFIG_KEY } from '@topos/plugin-memory';",
      }),
    ).toEqual(['src/e.ts:createMemoryRepositoryFor']);
  });
});
