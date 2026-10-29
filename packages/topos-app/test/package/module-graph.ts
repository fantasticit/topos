import path from 'node:path';
import ts from 'typescript';

export interface Edge {
  readonly from: string;
  readonly to: string;
  readonly typeOnly: boolean;
  readonly external: boolean;
  readonly missing: boolean;
}

function clauseIsTypeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(node)) {
    return (
      node.isTypeOnly ||
      (node.exportClause !== undefined &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((element) => element.isTypeOnly))
    );
  }
  const clause = node.importClause;
  return (
    clause?.isTypeOnly === true ||
    (clause?.name === undefined &&
      clause?.namedBindings !== undefined &&
      ts.isNamedImports(clause.namedBindings) &&
      clause.namedBindings.elements.length > 0 &&
      clause.namedBindings.elements.every((element) => element.isTypeOnly))
  );
}

function importsOf(file: string, text: string): { specifier: string; typeOnly: boolean }[] {
  if (file.endsWith('.css')) {
    return [...text.matchAll(/(?:@import\s+|(?:composes:[^;]*?from)\s+)["']([^"']+)["']/g)].map(
      (match) => ({ specifier: match[1] ?? '', typeOnly: false }),
    );
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports: { specifier: string; typeOnly: boolean }[] = [];
  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      imports.push({ specifier: node.moduleSpecifier.text, typeOnly: clauseIsTypeOnly(node) });
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      imports.push({ specifier: node.arguments[0].text, typeOnly: false });
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      imports.push({ specifier: node.argument.literal.text, typeOnly: true });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}

export function graphOf(sources: ReadonlyMap<string, string>): Edge[] {
  return [...sources].flatMap(([from, text]) =>
    importsOf(from, text).map(({ specifier, typeOnly }) => {
      let candidate: string | undefined;
      if (specifier.startsWith('@/')) {
        candidate = specifier.slice(2);
      } else if (specifier.startsWith('.')) {
        candidate = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
      }
      // 跳出 src 的相对路径是另一个包（App 的样式表转接 @topos/ui 的真身），按外部依赖记。
      if (candidate === undefined || candidate.startsWith('../')) {
        return { from, to: specifier, typeOnly, external: true, missing: false };
      }
      const stem = candidate.replace(/\.js$/, '');
      const to = [candidate, `${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`].find((name) =>
        sources.has(name),
      );
      return { from, to: to ?? candidate, typeOnly, external: false, missing: to === undefined };
    }),
  );
}

/** Tarjan：同时报告含类型边与仅运行时边的强连通分量。 */
export function cyclesOf(edges: readonly Edge[]): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges.filter((one) => !one.external && !one.missing)) {
    adjacency.set(edge.from, [...(adjacency.get(edge.from) ?? []), edge.to]);
  }
  const indices = new Map<string, number>();
  const lows = new Map<string, number>();
  const stack: string[] = [];
  const active = new Set<string>();
  const cycles: string[][] = [];
  function visit(node: string): void {
    const index = indices.size;
    indices.set(node, index);
    lows.set(node, index);
    stack.push(node);
    active.add(node);
    for (const target of adjacency.get(node) ?? []) {
      if (!indices.has(target)) {
        visit(target);
        lows.set(node, Math.min(lows.get(node)!, lows.get(target)!));
      } else if (active.has(target)) {
        lows.set(node, Math.min(lows.get(node)!, indices.get(target)!));
      }
    }
    if (lows.get(node) !== indices.get(node)) {
      return;
    }
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      active.delete(member);
      component.push(member);
    } while (member !== node);
    if (component.length > 1 || adjacency.get(node)?.includes(node)) {
      cycles.push(component.sort());
    }
  }
  for (const node of adjacency.keys()) {
    if (!indices.has(node)) {
      visit(node);
    }
  }
  return cycles.sort((left, right) => left.join().localeCompare(right.join()));
}

/** 单向公开复用；所有权与理由登记在 topos-app-module-boundaries/design.md。 */
const FEATURE_DEPENDENCIES: Readonly<Record<string, readonly string[]>> = {
  capabilities: ['models'],
  // `/` 清单仅消费候选来源的公开图像引用形状；来源仍由宿主目录提供。
  launchpad: ['mention-sources'],
  /*
   * **`launchpad` 这一条是「这一段带着谁」只许有一个渲染落点**：会话绑到外部运行时
   * 之后那一坞也要摆召唤芯片，而显示名的取法（目录里有就用卡片上那行大字，没有就原样
   * 显示标识）必须与主输入区逐字同源——各写一份的现象是同一位在两个输入区上叫两个名字。
   * 方向与 `conversation → launchpad` 一致，仍然无环。
   */
  conversation: [
    'preferences',
    'workspaces',
    'launchpad',
    'models',
    'diagnostics',
    'file-preview',
    // 通用文件来源（U15，硬切 C3c）：回放补行、`@` 候选与检视「产出」只读这一种条目。
    'file-sources',
    // 通用 `@` 候选提供者（design §23.22）：输入框 `@` 列表里插件贡献的那几节。
    'mention-sources',
  ],
  // 命令面板把已有的东西汇到一个输入框里：任务来自 conversation，键位来自 preferences。
  'command-palette': ['conversation', 'preferences'],
  // `@` 列表画插件贡献的候选节（design §23.22），只读候选的形状。
  workspaces: ['launchpad', 'file-preview', 'mention-sources'],
  // 通用文件来源（U15）：预览栏取回的内容形状与「为什么打不开」的说明来自通用文件预览。
  'file-sources': ['file-preview'],
};

// 仅允许已有的原生交互适配器：它们不访问宿主业务状态。
const UI_NATIVE_ADAPTERS = new Set([
  'platform/desktop/pick-upload.ts',
  'platform/desktop/pick-folder.ts',
  'platform/desktop/open-link.ts',
  'platform/desktop/desktop-system.ts',
  'platform/desktop/native-shortcuts.ts',
]);
function isContract(target: string): boolean {
  return target.startsWith('platform/host/contracts/');
}

function layerViolation(from: string[], to: string[]): boolean {
  if (from[0] !== 'features') {
    return false;
  }
  if (from[2] === 'model') {
    return (
      (to[0] === 'features' && to[2] !== 'model') ||
      (to[0] === 'shared' && !['lib', 'theme'].includes(to[1] ?? ''))
    );
  }
  if (from[2] === 'application') {
    return to[0] === 'features' && ['ui', 'data', 'index.ts'].includes(to[2] ?? '');
  }
  if (from[2] === 'data') {
    return to[0] === 'features' && ['ui', 'application', 'index.ts'].includes(to[2] ?? '');
  }
  return from[2] === 'ui' && to[0] === 'features' && to[2] === 'data';
}

function foreignViolations(edge: Edge): string[] {
  const from = edge.from.split('/');
  const to = edge.to.split('/');
  const reasons: string[] = [];
  const foreign = to[0] === 'features' && (from[0] !== 'features' || from[1] !== to[1]);
  if (foreign && !/^features\/[^/]+\/(?:(?:model|application|data)\/)?index\.ts$/.test(edge.to)) {
    reasons.push('跨模块访问私有文件');
  }
  if (
    foreign &&
    from[0] === 'features' &&
    !(FEATURE_DEPENDENCIES[from[1] ?? ''] ?? []).includes(to[1] ?? '')
  ) {
    reasons.push('未经声明的功能依赖');
  }
  return reasons;
}

function localViolations(edge: Edge): string[] {
  const from = edge.from.split('/');
  const to = edge.to.split('/');
  const reasons: string[] = [];
  if (from[0] === 'shared' && ['app', 'features', 'platform'].includes(to[0] ?? '')) {
    reasons.push('shared 反向依赖');
  }
  if (from[0] === 'platform' && ['app', 'features'].includes(to[0] ?? '')) {
    reasons.push('platform 反向依赖');
  }
  if (from[0] === 'features' && to[0] === 'app') {
    reasons.push('feature 反向依赖 app');
  }
  if (
    from[0] === 'features' &&
    to[0] === 'platform' &&
    from[2] !== 'data' &&
    !isContract(edge.to) &&
    !(from[2] === 'ui' && UI_NATIVE_ADAPTERS.has(edge.to))
  ) {
    reasons.push('平台操作未经过适配器');
  }
  if (layerViolation(from, to)) {
    reasons.push('功能内分层反向依赖');
  }
  reasons.push(...foreignViolations(edge));
  return reasons;
}

export function violationsOf(edges: readonly Edge[]): string[] {
  return edges.flatMap((edge) => {
    const from = edge.from.split('/');
    const reasons: string[] = [];
    if (edge.missing) {
      reasons.push('路径不存在');
    }
    if (edge.external) {
      if (
        from[0] === 'features' &&
        from[2] === 'model' &&
        /^(react(?:\/|$)|react-dom|antd|@tauri|node:)/.test(edge.to)
      ) {
        reasons.push('模型依赖运行环境');
      }
      return reasons.map((reason) => `${edge.from} → ${edge.to}: ${reason}`);
    }
    reasons.push(...localViolations(edge));
    return reasons.map((reason) => `${edge.from} → ${edge.to}: ${reason}`);
  });
}

/** 只检查标识符引用，跳过属性名、声明名与注释中的普通词。 */
export function modelGlobalsOf(sources: ReadonlyMap<string, string>): string[] {
  const forbidden = new Set([
    'window',
    'document',
    'navigator',
    'localStorage',
    'sessionStorage',
    'fetch',
    'WebSocket',
    'FileReader',
    'File',
    'KeyboardEvent',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'ResizeObserver',
  ]);
  return [...sources].flatMap(([file, text]) => {
    if (!/^features\/[^/]+\/model\//.test(file)) {
      return [];
    }
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const hits = new Set<string>();
    function visit(node: ts.Node): void {
      if (ts.isIdentifier(node) && forbidden.has(node.text)) {
        const parent = node.parent;
        const property =
          (ts.isPropertyAccessExpression(parent) ||
            ts.isPropertyAssignment(parent) ||
            ts.isPropertySignature(parent)) &&
          parent.name === node;
        const local =
          (ts.isVariableDeclaration(parent) || ts.isParameter(parent)) && parent.name === node;
        // 局部变量 window（统计时间窗）不是浏览器全局。
        const declared = new RegExp(`\\b(?:const|let)\\s+${node.text}\\b`).test(text);
        if (!property && !local && !declared) {
          hits.add(node.text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    return [...hits].map((name) => `${file}: ${name}`);
  });
}
