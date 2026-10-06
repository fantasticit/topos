import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const workspaceRoot = path.resolve(process.cwd(), '../..');
const cliRoot = path.join(workspaceRoot, 'packages', 'topos-cli');
const sourceRoot = path.join(cliRoot, 'src');
const externalDomainToken =
  /@topos\/plugin-external-agent|external[_-]agent|ExternalAgent|externalAgent|closeCliExternalRuntime|createCliExternalRuntime|createStandaloneExternalRuntime|ExternalToolsOptions/u;
const externalDomainTokens = new RegExp(externalDomainToken.source, 'gu');
const allowedDomainReferences = [
  'commands/config.ts:externalAgent',
  'commands/external-run.ts:@topos/plugin-external-agent',
  // `run --agent` 的迁移期固定入口仍需要从通用 CLI command 贡献定位 owner。
  'commands/external-run.ts:external-agent',
  'commands/external-run.ts:externalAgent',
  'commands/external-runtime.ts:@topos/plugin-external-agent',
  'commands/external-runtime.ts:createCliExternalRuntime',
  'commands/external-runtime.ts:createStandaloneExternalRuntime',
  'commands/external-runtime.ts:createStandaloneExternalRuntime',
  'commands/external-session.ts:@topos/plugin-external-agent',
  'commands/external-session.ts:@topos/plugin-external-agent',
  'commands/external-session.ts:createCliExternalRuntime',
  'commands/external-session.ts:createCliExternalRuntime',
  'commands/external-session.ts:createCliExternalRuntime',
  'commands/external-session.ts:createCliExternalRuntime',
  'commands/external-session.ts:createCliExternalRuntime',
  'commands/external-session.ts:createCliExternalRuntime',
  'commands/replay.ts:@topos/plugin-external-agent',
].sort();
const allowedOwnerImports = [
  'commands/external-run.ts -> @topos/plugin-external-agent#readExternalBinding',
  'commands/external-runtime.ts -> @topos/plugin-external-agent/node#createStandaloneExternalRuntime',
  'commands/external-session.ts -> @topos/plugin-external-agent#ExternalSessionBinding',
  'commands/external-session.ts -> @topos/plugin-external-agent#bindExternalSession',
  'commands/external-session.ts -> @topos/plugin-external-agent#externalAuthorizationRequest',
  'commands/external-session.ts -> @topos/plugin-external-agent#inputTaskAuthorizer',
  'commands/external-session.ts -> @topos/plugin-external-agent#readExternalBinding',
  'commands/external-session.ts -> @topos/plugin-external-agent#waitExternalConversation',
  'commands/replay.ts -> @topos/plugin-external-agent#projectConversationTextReplay',
].sort();
const retainedExports = new Map<string, readonly string[]>([
  ['commands/external-run.ts', ['tryExternalRun']],
  ['commands/external-runtime.ts', ['createCliExternalRuntime']],
  ['commands/external-session.ts', ['ExternalSessionOptions', 'openExternalSession']],
  ['commands/replay.ts', ['ReplayDeps', 'replayCommand', 'replayEvents', 'replayViewEvents']],
]);
const allowedReachableEdges = [
  'commands/dispatch.ts -> commands/replay.ts',
  'commands/external-run.ts -> commands/external-session.ts',
  'commands/external-session.ts -> commands/external-runtime.ts',
  'commands/index.ts -> commands/replay.ts',
  'commands/run.ts -> commands/external-run.ts',
].sort();
const ordinaryEntryPoints = ['cli.ts', 'index.ts'] as const;
const allowedReachablePaths = [
  'cli.ts -> commands/dispatch.ts -> commands/replay.ts',
  'cli.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts',
  'cli.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts -> commands/external-session.ts',
  'cli.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts -> commands/external-session.ts -> commands/external-runtime.ts',
  'index.ts -> cli.ts -> commands/dispatch.ts -> commands/replay.ts',
  'index.ts -> cli.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts',
  'index.ts -> cli.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts -> commands/external-session.ts',
  'index.ts -> cli.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts -> commands/external-session.ts -> commands/external-runtime.ts',
  'index.ts -> commands/index.ts -> commands/replay.ts',
  'index.ts -> commands/index.ts -> commands/dispatch.ts -> commands/replay.ts',
  'index.ts -> commands/index.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts',
  'index.ts -> commands/index.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts -> commands/external-session.ts',
  'index.ts -> commands/index.ts -> commands/dispatch.ts -> commands/run.ts -> commands/external-run.ts -> commands/external-session.ts -> commands/external-runtime.ts',
  'index.ts -> commands/index.ts -> commands/run.ts -> commands/external-run.ts',
  'index.ts -> commands/index.ts -> commands/run.ts -> commands/external-run.ts -> commands/external-session.ts',
  'index.ts -> commands/index.ts -> commands/run.ts -> commands/external-run.ts -> commands/external-session.ts -> commands/external-runtime.ts',
].sort();

function sourceFilesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return sourceFilesIn(target);
    }
    return entry.isFile() && entry.name.endsWith('.ts') ? [target] : [];
  });
}

function relative(file: string): string {
  return path.relative(sourceRoot, file).split(path.sep).join('/');
}

function importedModules(file: string): readonly string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const imports: string[] = [];
  const visit = (node: ts.Node): void => {
    const specifier =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
        ? node.moduleSpecifier.text
        : undefined;
    if (specifier !== undefined) {
      imports.push(specifier);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
}

interface RuntimeImportAudit {
  readonly modules: readonly string[];
  readonly unsupportedDynamicImports: readonly string[];
}

function runtimeImportAuditOf(file: string, text: string): RuntimeImportAudit {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const modules = source.statements.flatMap((statement): readonly string[] => {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (clause?.isTypeOnly === true) {
        return [];
      }
      if (
        clause?.name === undefined &&
        clause?.namedBindings !== undefined &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.every((element) => element.isTypeOnly)
      ) {
        return [];
      }
      return [statement.moduleSpecifier.text];
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      if (statement.isTypeOnly) {
        return [];
      }
      if (
        statement.exportClause !== undefined &&
        ts.isNamedExports(statement.exportClause) &&
        statement.exportClause.elements.every((element) => element.isTypeOnly)
      ) {
        return [];
      }
      return [statement.moduleSpecifier.text];
    }
    return [];
  });
  const unsupportedDynamicImports: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const specifier = node.arguments[0];
      if (
        specifier !== undefined &&
        (ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier))
      ) {
        modules.push(specifier.text);
      } else {
        unsupportedDynamicImports.push(`${file}:${specifier?.getText(source) ?? '<missing>'}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { modules, unsupportedDynamicImports };
}

function runtimeImportAudit(file: string): RuntimeImportAudit {
  return runtimeImportAuditOf(relative(file), readFileSync(file, 'utf8'));
}

function ownerImportEdges(file: string): readonly string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const edges: string[] = [];
  const add = (module: string, binding: string): void => {
    if (
      module === '@topos/plugin-external-agent' ||
      module.startsWith('@topos/plugin-external-agent/')
    ) {
      edges.push(`${relative(file)} -> ${module}#${binding}`);
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (clause?.name !== undefined) {
        add(node.moduleSpecifier.text, 'default');
      }
      if (clause?.namedBindings !== undefined) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          add(node.moduleSpecifier.text, '*');
        } else {
          for (const element of clause.namedBindings.elements) {
            add(node.moduleSpecifier.text, (element.propertyName ?? element.name).text);
          }
        }
      }
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      add(node.argument.literal.text, node.qualifier?.getText(source) ?? '*');
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return edges;
}

function exportedNames(file: string): readonly string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  return source.statements.flatMap((statement): readonly string[] => {
    if (ts.isExportDeclaration(statement)) {
      if (statement.exportClause === undefined) {
        return ['*'];
      }
      return ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.map((element) => element.name.text)
        : ['*'];
    }
    if (ts.isExportAssignment(statement)) {
      return ['default'];
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    const exported = modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) {
      return [];
    }
    const defaultExport = modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword,
    );
    if (defaultExport) {
      return ['default'];
    }
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.map((declaration) =>
        declaration.name.getText(source),
      );
    }
    if ('name' in statement && statement.name !== undefined) {
      return [(statement.name as ts.Identifier).text];
    }
    return [`!unsupported:${ts.SyntaxKind[statement.kind]}`];
  });
}

function relativeImportTarget(file: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) {
    return undefined;
  }
  const target = path.resolve(path.dirname(file), specifier.replace(/\.js$/u, '.ts'));
  return target.startsWith(`${sourceRoot}${path.sep}`) ? relative(target) : undefined;
}

function reachableBoundaryPaths(): readonly string[] {
  const graph = new Map(
    sourceFilesIn(sourceRoot).map((file) => [
      relative(file),
      [
        ...new Set(
          runtimeImportAudit(file).modules.flatMap((specifier) => {
            const target = relativeImportTarget(file, specifier);
            return target === undefined ? [] : [target];
          }),
        ),
      ],
    ]),
  );
  const predecessors = new Map<string, Set<string>>();
  for (const [source, targets] of graph) {
    for (const target of targets) {
      const found = predecessors.get(target) ?? new Set<string>();
      found.add(source);
      predecessors.set(target, found);
    }
  }
  const leadsToBoundary = new Set(retainedExports.keys());
  const pending = [...leadsToBoundary];
  for (const target of pending) {
    for (const source of predecessors.get(target) ?? []) {
      if (!leadsToBoundary.has(source)) {
        leadsToBoundary.add(source);
        pending.push(source);
      }
    }
  }
  const found: string[] = [];
  const visit = (node: string, path: readonly string[]): void => {
    for (const target of graph.get(node) ?? []) {
      if (!leadsToBoundary.has(target) || path.includes(target)) {
        continue;
      }
      const next = [...path, target];
      if (retainedExports.has(target)) {
        found.push(next.join(' -> '));
      }
      visit(target, next);
    }
  };
  for (const entry of ordinaryEntryPoints) {
    visit(entry, [entry]);
  }
  return found.sort();
}

describe('External Agent 普通 CLI 运行只消费通用 catalog 协议', () => {
  it('领域 import 绑定到 --agent 与 replay 所需的精确符号', () => {
    const found = sourceFilesIn(sourceRoot).flatMap(ownerImportEdges).sort();

    expect(found).toEqual(allowedOwnerImports);
  });

  it('领域引用逐项允许，不以整个保留文件跳过审计', () => {
    const leaks = sourceFilesIn(sourceRoot).flatMap((file) => {
      const name = relative(file);
      const text = readFileSync(file, 'utf8');
      return [...text.matchAll(externalDomainTokens)].map((match) => `${name}:${match[0]}`);
    });

    expect(leaks.sort()).toEqual(allowedDomainReferences);
    expect(existsSync(path.join(sourceRoot, 'commands', 'external-wiring.ts'))).toBe(false);
  });

  it('保留边界只暴露固定入口，只有允许的源码边可达', () => {
    const exports = [...retainedExports].map(
      ([file, expected]) =>
        [
          file,
          [...exportedNames(path.join(sourceRoot, file))].sort(),
          [...expected].sort(),
        ] as const,
    );
    const edges = [
      ...new Set(
        sourceFilesIn(sourceRoot).flatMap((file) =>
          importedModules(file).flatMap((specifier) => {
            const target = relativeImportTarget(file, specifier);
            return target !== undefined && retainedExports.has(target)
              ? [`${relative(file)} -> ${target}`]
              : [];
          }),
        ),
      ),
    ].sort();

    for (const [file, actual, expected] of exports) {
      expect(actual, file).toEqual(expected);
    }
    expect(edges).toEqual(allowedReachableEdges);
  });

  it('从普通 CLI 入口计算传递闭包，不允许经中性 barrel 旁路', () => {
    const unsupported = sourceFilesIn(sourceRoot).flatMap(
      (file) => runtimeImportAudit(file).unsupportedDynamicImports,
    );

    expect(unsupported).toEqual([]);
    expect(reachableBoundaryPaths()).toEqual(allowedReachablePaths);
  });

  it('动态 import 字面量进入运行时图，非字面量必须显式进入审计', () => {
    const audit = runtimeImportAuditOf(
      'dynamic-relay.ts',
      "void import('./literal.js'); void import(`./template.js`); void import(target);",
    );

    expect(audit.modules).toEqual(['./literal.js', './template.js']);
    expect(audit.unsupportedDynamicImports).toEqual(['dynamic-relay.ts:target']);
  });

  it('普通 CLI 源码不直接 activate 插件模块，connect 与 REPL 不调用专用收场', () => {
    const ordinary = sourceFilesIn(sourceRoot)
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    const cleanup = ['connect.ts', 'repl-session.ts']
      .map((file) => readFileSync(path.join(sourceRoot, 'commands', file), 'utf8'))
      .join('\n');

    expect(ordinary).not.toMatch(/\bactivate\s*\(/u);
    expect(ordinary).not.toMatch(/\.activate\s*\(/u);
    expect(cleanup).not.toContain('closeCliExternalRuntime');
  });
});
