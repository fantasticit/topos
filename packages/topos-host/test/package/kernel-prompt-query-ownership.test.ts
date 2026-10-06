import { readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '../..');
const KERNEL_PLUGINS = path.join(PACKAGE_ROOT, 'src/kernel-plugins.ts');
const REMOVED_EXPORTS = new Set(['kernelPluginPromptDirsOf', 'kernelPluginPromptDeferralsOf']);

function exportedNames(source: ts.SourceFile): readonly string[] {
  return source.statements.flatMap((statement) => {
    if (ts.isExportDeclaration(statement)) {
      return statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.flatMap((element) => [
            element.name.text,
            ...(element.propertyName === undefined ? [] : [element.propertyName.text]),
          ])
        : [];
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    const exported =
      modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
    if (!exported) {
      return [];
    }
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      return [statement.name.text];
    }
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap((declaration) =>
        ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
      );
    }
    return [];
  });
}

describe('旧内核提示词查询出口所有权', () => {
  it('kernel-plugins 不再导出两份仅供测试反读的状态快照', () => {
    const source = ts.createSourceFile(
      KERNEL_PLUGINS,
      readFileSync(KERNEL_PLUGINS, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );

    expect(exportedNames(source).filter((name) => REMOVED_EXPORTS.has(name))).toEqual([]);
  });
});
