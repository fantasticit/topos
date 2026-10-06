import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PACKAGES_ROOT = path.join(WORKSPACE_ROOT, 'packages');
const CORE_HOME = path.join(PACKAGES_ROOT, 'topos-core', 'src', 'scope', 'home.ts');
const WORK_RUNTIME = path.join(PACKAGES_ROOT, 'topos-plugin-work', 'src', 'runtime.ts');
const EXTERNAL_SERVICE = path.join(
  PACKAGES_ROOT,
  'topos-plugin-external-agent',
  'src',
  'service.ts',
);
const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules']);

function sourceFilesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return IGNORED_DIRECTORIES.has(entry.name) ? [] : sourceFilesIn(target);
    }
    return entry.isFile() && /\.tsx?$/u.test(entry.name) ? [target] : [];
  });
}

function productionSourceFiles(): readonly string[] {
  return readdirSync(PACKAGES_ROOT, { withFileTypes: true }).flatMap((entry) => {
    const root = path.join(PACKAGES_ROOT, entry.name, 'src');
    return entry.isDirectory() && existsSync(root) ? sourceFilesIn(root) : [];
  });
}

function workspacePathDeclarations(source: ts.SourceFile): readonly string[] {
  const declarations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertySignature(node) &&
      ts.isInterfaceDeclaration(node.parent) &&
      node.parent.name.text === 'WorkspacePaths' &&
      ts.isIdentifier(node.name)
    ) {
      declarations.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return declarations;
}

function workspaceLayoutProperties(source: ts.SourceFile): readonly string[] {
  const properties: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isFunctionDeclaration(node) &&
      node.name?.text === 'buildWorkspacePaths' &&
      node.body !== undefined
    ) {
      const returned = node.body.statements.find(ts.isReturnStatement)?.expression;
      if (returned !== undefined && ts.isCallExpression(returned)) {
        const literal = returned.arguments[0];
        if (literal !== undefined && ts.isObjectLiteralExpression(literal)) {
          properties.push(
            ...literal.properties.flatMap((property) =>
              ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)
                ? [property.name.text]
                : [],
            ),
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return properties;
}

function parsed(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
}

function propertyChain(node: ts.Expression): readonly string[] | undefined {
  if (ts.isIdentifier(node)) {
    return [node.text];
  }
  if (ts.isPropertyAccessExpression(node)) {
    const owner = propertyChain(node.expression);
    return owner === undefined ? undefined : [...owner, node.name.text];
  }
  return undefined;
}

function pathTableWorkAccesses(source: ts.SourceFile): readonly number[] {
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'work' &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'paths'
    ) {
      lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

function functionDeclaration(source: ts.SourceFile, name: string): ts.FunctionDeclaration {
  const declaration = source.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === name,
  );
  if (declaration === undefined) {
    throw new Error(`${source.fileName} 缺少函数 ${name}。`);
  }
  return declaration;
}

function callsNamed(root: ts.Node, name: string): readonly ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ((ts.isIdentifier(node.expression) && node.expression.text === name) ||
        (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === name))
    ) {
      calls.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return calls;
}

function workRootVariable(fn: ts.FunctionDeclaration): string | undefined {
  let root: string | undefined;
  const visit = (node: ts.Node): void => {
    if (
      root === undefined &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      ts.isCallExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      node.initializer.expression.text === 'workRootOf' &&
      node.initializer.arguments.length === 1 &&
      propertyChain(node.initializer.arguments[0]!)?.slice(-2).join('.') === 'scope.dir'
    ) {
      root = node.name.text;
    }
    ts.forEachChild(node, visit);
  };
  visit(fn);
  return root;
}

function receivesIdentifier(call: ts.CallExpression, identifier: string, index: number): boolean {
  const argument = call.arguments[index];
  return argument !== undefined && ts.isIdentifier(argument) && argument.text === identifier;
}

describe('Work 持久化路径由 owner 独占', () => {
  it('Core 的 WorkspacePaths 不声明也不构造 Work 私有目录', () => {
    const source = parsed(CORE_HOME);

    expect(workspacePathDeclarations(source)).not.toContain('work');
    expect(workspaceLayoutProperties(source)).not.toContain('work');
  });

  it('所有生产源码都不再从 Core 路径表读取 Work 私有目录', () => {
    const leaks = productionSourceFiles().flatMap((file) => {
      const source = parsed(file);
      return pathTableWorkAccesses(source).map(
        (line) => `${path.relative(WORKSPACE_ROOT, file)}:${String(line)}`,
      );
    });

    expect(leaks).toEqual([]);
  });

  it('Work 存储与协调器共享 owner helper 派生的同一根目录', () => {
    const runtime = parsed(WORK_RUNTIME);
    const create = functionDeclaration(runtime, 'createWorkStoreFor');
    const root = workRootVariable(create);

    expect(root).toBeDefined();
    if (root === undefined) {
      throw new Error('createWorkStoreFor 未由 workRootOf(scope.dir) 派生持久化根。');
    }
    expect(
      callsNamed(create, 'createEventStore').some((call) => receivesIdentifier(call, root, 0)),
    ).toBe(true);
    expect(
      callsNamed(create, 'workCoordinatorFor').some((call) => receivesIdentifier(call, root, 1)),
    ).toBe(true);
  });

  it('External Agent 的独立账本同样调用 Work owner helper', () => {
    const service = parsed(EXTERNAL_SERVICE);
    const bareWork = functionDeclaration(service, 'bareWork');
    const roots = callsNamed(bareWork, 'workRootOf').map((call) =>
      call.arguments[0] === undefined ? undefined : propertyChain(call.arguments[0]),
    );

    expect(roots).toContainEqual(['session', 'workspace', 'scope', 'dir']);
    expect(pathTableWorkAccesses(service)).toEqual([]);
  });
});
