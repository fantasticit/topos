import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const workspaceRoot = path.resolve(process.cwd(), '../..');
const coreSourceRoot = path.join(workspaceRoot, 'packages', 'topos-core', 'src');
const artifactPrivateIdentifiers = [
  'DEFAULT_OUTPUT_DIRNAME',
  'DEFAULT_DRAFTS_DIRNAME',
  'ARTIFACT_OUTPUT_DIRNAME',
  'ARTIFACT_DRAFTS_DIRNAME',
  '<ws>/out',
  '<ws>/drafts',
] as const;
const artifactPrivateDirectoryNames = new Set(['out', 'drafts']);

function sourceFilesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return sourceFilesIn(target);
    }
    return entry.isFile() && entry.name.endsWith('.ts') ? [target] : [];
  });
}

function parsedSource(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

function artifactOwnerImportsIn(source: ts.SourceFile): readonly string[] {
  const imports: string[] = [];
  const visit = (node: ts.Node): void => {
    const moduleSpecifier =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
        ? node.moduleSpecifier.text
        : undefined;
    if (
      moduleSpecifier === '@topos/plugin-artifact' ||
      moduleSpecifier?.startsWith('@topos/plugin-artifact/') === true
    ) {
      imports.push(moduleSpecifier);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
}

function privateDirectoryLiteralsIn(source: ts.SourceFile): readonly string[] {
  const literals: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) && artifactPrivateDirectoryNames.has(node.text)) {
      literals.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return literals;
}

function libraryPathDeclarationsIn(source: ts.SourceFile): readonly string[] {
  const declarations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertySignature(node) &&
      ts.isInterfaceDeclaration(node.parent) &&
      node.parent.name.text === 'WorkspacePaths' &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'library'
    ) {
      declarations.push('WorkspacePaths.library');
    }
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'library' &&
      node.initializer.getText(source).includes("path.join(dir, 'library')")
    ) {
      declarations.push('workspace layout library');
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return declarations;
}

describe('Artifact owner 私有目录知识不侵入 Core', () => {
  it('Core 生产源码不引用 owner 包、目录常量或缺省目录', () => {
    const leaks = sourceFilesIn(coreSourceRoot).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const source = parsedSource(file, text);
      const relativeFile = path.relative(workspaceRoot, file);
      const identifierLeaks = artifactPrivateIdentifiers
        .filter((identifier) => text.includes(identifier))
        .map((identifier) => ({ file: relativeFile, identifier }));
      const importLeaks = artifactOwnerImportsIn(source).map((identifier) => ({
        file: relativeFile,
        identifier: `${identifier} import`,
      }));
      const directoryLeaks = privateDirectoryLiteralsIn(source).map((identifier) => ({
        file: relativeFile,
        identifier: `${identifier} directory literal`,
      }));
      const pathLeaks = libraryPathDeclarationsIn(source).map((identifier) => ({
        file: relativeFile,
        identifier,
      }));
      return [...identifierLeaks, ...importLeaks, ...directoryLeaks, ...pathLeaks];
    });

    expect(leaks).toEqual([]);
  });
});
