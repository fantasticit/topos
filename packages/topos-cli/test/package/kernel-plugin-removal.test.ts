import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
const forbiddenFiles = ['commands/runtime-plugins.ts', 'commands/plugin-trust.ts'] as const;
const forbiddenSymbols = new Set([
  'bootCliKernelPlugins',
  'bootKernelPlugins',
  'createKernelPluginRegistry',
  'KernelPluginRegistry',
  'CliKernelPluginContributions',
  'KernelPluginBootDeps',
  'toposKernel',
]);

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const file = path.join(dir, entry);
    if (statSync(file).isDirectory()) {
      return sourceFiles(file);
    }
    return /\.tsx?$/u.test(entry) ? [file] : [];
  });
}

function forbiddenReferencesIn(sourceText: string, file: string): readonly string[] {
  const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  const hits: string[] = [];
  const visit = (node: ts.Node): void => {
    const text = ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : undefined;
    if (text !== undefined && forbiddenSymbols.has(text)) {
      const position = source.getLineAndCharacterOfPosition(node.getStart(source));
      hits.push(`${path.relative(packageRoot, file)}:${position.line + 1}:${text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

function forbiddenReferences(file: string): readonly string[] {
  return forbiddenReferencesIn(readFileSync(file, 'utf8'), file);
}

describe('CLI 旧 kernel production surface 已删除', () => {
  it('旧 loader/trust 文件与协议 symbol 均不得回流', () => {
    const files = forbiddenFiles.filter((file) => existsSync(path.join(srcRoot, file)));
    const references = sourceFiles(srcRoot).flatMap(forbiddenReferences);

    expect({ files, references }).toEqual({ files: [], references: [] });
  });

  it('计算属性与 import alias 不能绕过 AST 门禁', () => {
    const source = `
      import { bootKernelPlugins as boot } from '@topos/core';
      const manifest = plugin['toposKernel'];
      void boot(manifest);
    `;

    const mutationFile = path.join('src', 'mutation.ts');
    expect(forbiddenReferencesIn(source, path.join(packageRoot, mutationFile))).toEqual([
      `${mutationFile}:2:bootKernelPlugins`,
      `${mutationFile}:3:toposKernel`,
    ]);
  });
});
