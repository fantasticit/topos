import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// 硬切 C8-7：本条从 Host 包迁来——平台用例不再点 External 的名，门禁由验收包代守。
const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PACKAGE_ROOT = path.join(WORKSPACE_ROOT, 'packages/topos-host');
const SCAN_ROOTS = [
  path.join(PACKAGE_ROOT, 'src'),
  path.join(PACKAGE_ROOT, 'test'),
  path.join(WORKSPACE_ROOT, 'packages/topos-plugin-acceptance/test'),
] as const;
const RETIRED_SYMBOLS = [
  ['close', 'ExternalRuntime'].join(''),
  ['close', 'ExternalAgents'].join(''),
] as const;
const EXTERNAL_DOMAIN = /external/i;
const FINALIZATION = /(close|dispose|shutdown)/i;
/** 尚未迁出的合法领域资源收场只能逐项登记；当前没有例外。 */
const SEMANTIC_ALLOWLIST = new Set<string>();

function sourceFilesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return sourceFilesIn(target);
    }
    return entry.isFile() && entry.name.endsWith('.ts') ? [target] : [];
  });
}

function parsedSource(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
}

function lifecycleName(name: string): boolean {
  return EXTERNAL_DOMAIN.test(name) && FINALIZATION.test(name);
}

function callableDeclarationName(node: ts.Node, source: ts.SourceFile): string | undefined {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name !== undefined) {
    return node.name.getText(source);
  }
  if (
    (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) &&
    node.name !== undefined &&
    node.initializer !== undefined &&
    (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
  ) {
    return node.name.getText(source);
  }
  return undefined;
}

function semanticFinalizationLeaksIn(source: ts.SourceFile): readonly string[] {
  const leaks: string[] = [];
  const visit = (node: ts.Node): void => {
    const declared = callableDeclarationName(node, source);
    if (declared !== undefined && lifecycleName(declared)) {
      leaks.push(`declaration:${declared}`);
    }
    if (ts.isExportSpecifier(node)) {
      for (const exported of [node.propertyName?.text, node.name.text]) {
        if (exported !== undefined && lifecycleName(exported)) {
          leaks.push(`export:${exported}`);
        }
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(source);
      if (lifecycleName(callee)) {
        leaks.push(`call:${callee}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return leaks;
}

function semanticFinalizationLeaks(): readonly string[] {
  return sourceFilesIn(path.join(PACKAGE_ROOT, 'src')).flatMap((file) => {
    const relative = path.relative(WORKSPACE_ROOT, file);
    return semanticFinalizationLeaksIn(parsedSource(file))
      .map((leak) => `${relative}:${leak}`)
      .filter((leak) => !SEMANTIC_ALLOWLIST.has(leak));
  });
}

describe('Host 插件数据作用域收场所有权', () => {
  it('Host 生产与测试、Acceptance 均不再保留 External Agent 专名收场入口', () => {
    const leaks = SCAN_ROOTS.flatMap((root) =>
      sourceFilesIn(root).flatMap((file) => {
        const source = readFileSync(file, 'utf8');
        return RETIRED_SYMBOLS.filter((symbol) => source.includes(symbol)).map((symbol) => ({
          file: path.relative(WORKSPACE_ROOT, file),
          symbol,
        }));
      }),
    );

    expect(leaks).toEqual([]);
  });

  it('Host 全部生产声明、导出与调用不再出现领域专名收场', () => {
    expect(semanticFinalizationLeaks()).toEqual([]);
  });

  it('语义扫描会拒绝新名字及其组合根调用，不只认识两个退休符号', () => {
    const counterexample = ts.createSourceFile(
      'counterexample.ts',
      [
        'export function disposeExternalRuntime(): void {}',
        'export { disposeExternalRuntime as shutdownExternalOwner };',
        'function wire(host: { closeExternalOwner(): void }): void {',
        '  host.closeExternalOwner();',
        '  disposeExternalRuntime();',
        '}',
      ].join('\n'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );

    expect(semanticFinalizationLeaksIn(counterexample)).toEqual([
      'declaration:disposeExternalRuntime',
      'export:disposeExternalRuntime',
      'export:shutdownExternalOwner',
      'call:host.closeExternalOwner',
      'call:disposeExternalRuntime',
    ]);
  });
});
