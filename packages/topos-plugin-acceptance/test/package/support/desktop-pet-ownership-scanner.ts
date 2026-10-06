import ts from 'typescript';

export const DESKTOP_PET_OWNER_MODULE = '@topos/plugin-desktop-pet/browser';

const PHASE_LITERALS = new Set(['idle', 'queued', 'running', 'needs-input', 'error']);
const SCALE_CONSTANTS = new Set([0.7, 4, 192]);
const SENSITIVE_OWNER_API = new Set([
  'DEFAULT_DESKTOP_PET_SNAPSHOT',
  'DESKTOP_PET_CELL_WIDTH',
  'DESKTOP_PET_SCALE_MAX',
  'DESKTOP_PET_SCALE_MIN',
  'DesktopPetSnapshot',
  'PetPhase',
  'clampDesktopPetScale',
  'desktopPetSnapshotOf',
  'isDesktopPetScale',
  'petPhaseLabelOf',
  'petPhaseOf',
  'petTaskVisualStateOf',
  'standalonePetContentSize',
]);
const PET_SEMANTIC_IDENTIFIER =
  /(?:pet.*(?:phase|scale|standalone)|(?:phase|scale).*pet|standalone.*pet)/iu;
const PET_SOURCE_FILE = /(?:desktop-pet|(?:^|[-_.])pet(?:[-_.]|$)|Pet)/u;
const SIZE_SEMANTIC_CONTEXT = /(?:pet|scale|cell|standalone)/iu;
const PHASE_SEMANTIC_CONTEXT = /(?:pet|standalone)/iu;

export interface DesktopPetConsumerPolicy {
  readonly ownerImports: readonly string[];
  readonly ownerCalls: readonly string[];
  readonly ownerReExports?: readonly string[];
  readonly ownsPhase: boolean;
  readonly ownsScale: boolean;
  readonly allowIdleVisualComparison?: boolean;
  readonly phaseExceptions?: readonly string[];
  readonly scaleExceptions?: readonly string[];
}

function sourceFileOf(sourceText: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true);
}

function importedName(element: ts.ImportSpecifier): string {
  return element.propertyName?.text ?? element.name.text;
}

interface OwnerImportBinding {
  readonly importedName: string;
  readonly localName: string;
  readonly declaration: ts.ImportSpecifier;
}

interface BindingRecord {
  readonly localName: string;
  readonly declaration: ts.Node;
  readonly scope: ts.Node;
}

function ownerImportBindingsOf(source: ts.SourceFile): readonly OwnerImportBinding[] {
  return source.statements.flatMap((statement) => {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== DESKTOP_PET_OWNER_MODULE
    ) {
      return [];
    }
    const named = statement.importClause?.namedBindings;
    return named !== undefined && ts.isNamedImports(named)
      ? named.elements.map((element) => ({
          importedName: importedName(element),
          localName: element.name.text,
          declaration: element,
        }))
      : [];
  });
}

function ownerImportsOf(source: ts.SourceFile): readonly string[] {
  return ownerImportBindingsOf(source).map((binding) => binding.importedName);
}

function ownerReExportsOf(source: ts.SourceFile): readonly string[] {
  return source.statements.flatMap((statement) => {
    if (!ts.isExportDeclaration(statement) || !isOwnerModuleString(statement.moduleSpecifier)) {
      return [];
    }
    if (statement.exportClause === undefined) {
      return ['*'];
    }
    if (ts.isNamespaceExport(statement.exportClause)) {
      return [`* as ${statement.exportClause.name.text}`];
    }
    return statement.exportClause.elements.map(
      (element) => element.propertyName?.text ?? element.name.text,
    );
  });
}

interface OwnerModuleAudit {
  readonly references: readonly string[];
  readonly invalid: readonly string[];
}

function staticStringOf(node: ts.Node | undefined): string | undefined {
  if (node === undefined) {
    return undefined;
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isLiteralTypeNode(node)) {
    return staticStringOf(node.literal);
  }
  if (ts.isTemplateExpression(node)) {
    let value = node.head.text;
    for (const span of node.templateSpans) {
      const expression = staticStringOf(span.expression);
      if (expression === undefined) {
        return undefined;
      }
      value += expression + span.literal.text;
    }
    return value;
  }
  if (ts.isParenthesizedExpression(node)) {
    return staticStringOf(node.expression);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticStringOf(node.left);
    const right = staticStringOf(node.right);
    return left === undefined || right === undefined ? undefined : left + right;
  }
  return undefined;
}

function isOwnerModuleString(node: ts.Node | undefined): boolean {
  return staticStringOf(node) === DESKTOP_PET_OWNER_MODULE;
}

function isMaximalOwnerModuleString(node: ts.Node): boolean {
  return isOwnerModuleString(node) && !isOwnerModuleString(node.parent);
}

function isDirectAuditedModuleReference(node: ts.Node): boolean {
  const parent = node.parent;
  if (
    (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) &&
    parent.moduleSpecifier === node
  ) {
    return true;
  }
  if (ts.isCallExpression(parent) && parent.arguments.some((argument) => argument === node)) {
    return true;
  }
  if (ts.isImportTypeNode(parent) && parent.argument === node) {
    return true;
  }
  return (
    ts.isExternalModuleReference(parent) &&
    parent.expression === node &&
    ts.isImportEqualsDeclaration(parent.parent)
  );
}

function propertyNameOf(expression: ts.Expression): string | undefined {
  if (ts.isPropertyAccessExpression(expression)) {
    return expression.name.text;
  }
  if (ts.isElementAccessExpression(expression)) {
    return staticStringOf(expression.argumentExpression);
  }
  return undefined;
}

function receiverNameOf(expression: ts.Expression): string | undefined {
  if (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) {
    return ts.isIdentifier(expression.expression) ? expression.expression.text : undefined;
  }
  return undefined;
}

function moduleLoaderKindOf(expression: ts.Expression): string | undefined {
  if (expression.kind === ts.SyntaxKind.ImportKeyword) {
    return 'dynamic import';
  }
  if (ts.isIdentifier(expression) && expression.text === 'require') {
    return 'require';
  }
  const receiver = receiverNameOf(expression);
  const property = propertyNameOf(expression);
  if (property === 'require' && (receiver === 'module' || receiver === 'globalThis')) {
    return `${receiver}.require`;
  }
  if (property === 'resolve' && receiver === 'require') {
    return 'require.resolve';
  }
  return undefined;
}

function auditImportReference(node: ts.Node, references: Set<string>, invalid: Set<string>): void {
  if (ts.isImportDeclaration(node) && isOwnerModuleString(node.moduleSpecifier)) {
    references.add('静态 import');
    const clause = node.importClause;
    if (
      clause === undefined ||
      clause.name !== undefined ||
      clause.namedBindings === undefined ||
      !ts.isNamedImports(clause.namedBindings)
    ) {
      invalid.add('owner module 只允许 named import');
    }
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    ts.isExternalModuleReference(node.moduleReference) &&
    isOwnerModuleString(node.moduleReference.expression)
  ) {
    references.add('import equals');
    invalid.add('不允许 import equals owner module');
  }
}

function auditCallReference(node: ts.Node, references: Set<string>, invalid: Set<string>): void {
  if (!ts.isCallExpression(node) || !node.arguments.some(isOwnerModuleString)) {
    return;
  }
  const loader = moduleLoaderKindOf(node.expression);
  references.add(loader ?? '调用参数');
  invalid.add(
    loader === undefined ? '不允许调用参数引用 owner module' : `不允许 ${loader} owner module`,
  );
}

function auditExportReference(node: ts.Node, references: Set<string>, invalid: Set<string>): void {
  if (!ts.isExportDeclaration(node) || !isOwnerModuleString(node.moduleSpecifier)) {
    return;
  }
  references.add('re-export');
  if (node.exportClause === undefined || !ts.isNamedExports(node.exportClause)) {
    invalid.add('owner module 只允许 named re-export');
  }
}

function auditExpressionReference(
  node: ts.Node,
  references: Set<string>,
  invalid: Set<string>,
): void {
  if (ts.isImportTypeNode(node) && isOwnerModuleString(node.argument)) {
    references.add('import type');
    invalid.add('不允许 import type owner module');
    return;
  }
  if (isMaximalOwnerModuleString(node) && !isDirectAuditedModuleReference(node)) {
    references.add('局部静态字符串');
    invalid.add('不允许局部静态 owner module');
  }
}

function ownerModuleAuditOf(source: ts.SourceFile): OwnerModuleAudit {
  const references = new Set<string>();
  const invalid = new Set<string>();
  const visit = (node: ts.Node): void => {
    auditImportReference(node, references, invalid);
    auditCallReference(node, references, invalid);
    auditExportReference(node, references, invalid);
    auditExpressionReference(node, references, invalid);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { references: [...references], invalid: [...invalid] };
}

function bindingScopeOf(node: ts.Node): ts.Node {
  const functionScoped =
    ts.isVariableDeclaration(node) &&
    ts.isVariableDeclarationList(node.parent) &&
    (node.parent.flags & ts.NodeFlags.BlockScoped) === 0;
  let current = node.parent;
  while (
    current.parent !== undefined &&
    !ts.isSourceFile(current) &&
    !ts.isFunctionLike(current) &&
    (functionScoped || !ts.isBlock(current))
  ) {
    current = current.parent;
  }
  return current;
}

function nearestBindingsOf(
  reference: ts.Identifier,
  source: ts.SourceFile,
): readonly BindingRecord[] {
  const candidates = bindingRecordsOf(source, reference.text).filter((candidate) => {
    return candidate.scope.pos <= reference.pos && reference.end <= candidate.scope.end;
  });
  const nearestDepth = Math.max(...candidates.map((candidate) => scopeDepthOf(candidate.scope)));
  return candidates.filter((candidate) => scopeDepthOf(candidate.scope) === nearestDepth);
}

function isConstDeclaration(declaration: ts.VariableDeclaration): boolean {
  return (
    ts.isVariableDeclarationList(declaration.parent) &&
    (declaration.parent.flags & ts.NodeFlags.Const) !== 0
  );
}

function isWriteReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isBinaryExpression(parent) && parent.left === node) {
    return (
      parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    );
  }
  return (
    (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
    (parent.operator === ts.SyntaxKind.PlusPlusToken ||
      parent.operator === ts.SyntaxKind.MinusMinusToken)
  );
}

function isBindingWritten(declaration: ts.VariableDeclaration, source: ts.SourceFile): boolean {
  let written = false;
  const visit = (node: ts.Node): void => {
    if (
      !written &&
      ts.isIdentifier(node) &&
      ts.isIdentifier(declaration.name) &&
      node.text === declaration.name.text &&
      isWriteReference(node) &&
      nearestBindingsOf(node, source).some((binding) => binding.declaration === declaration)
    ) {
      written = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return written;
}

function bindingRecordsOf(source: ts.SourceFile, name: string): readonly BindingRecord[] {
  const records: BindingRecord[] = [];
  const bindingContains = (binding: ts.BindingName): boolean => {
    if (ts.isIdentifier(binding)) {
      return binding.text === name;
    }
    return binding.elements.some(
      (element) => !ts.isOmittedExpression(element) && bindingContains(element.name),
    );
  };
  const visit = (node: ts.Node): void => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && bindingContains(node.name)) {
      records.push({ localName: name, declaration: node, scope: bindingScopeOf(node) });
    } else if (
      (ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name?.text === name
    ) {
      records.push({ localName: name, declaration: node, scope: bindingScopeOf(node) });
    } else if (
      (ts.isFunctionExpression(node) || ts.isClassExpression(node)) &&
      node.name?.text === name
    ) {
      records.push({ localName: name, declaration: node, scope: node });
    } else if (ts.isImportSpecifier(node) && node.name.text === name) {
      records.push({ localName: name, declaration: node, scope: bindingScopeOf(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return records;
}

function ownerImportOfReference(
  reference: ts.Identifier,
  source: ts.SourceFile,
): OwnerImportBinding | undefined {
  const bindings = nearestBindingsOf(reference, source);
  if (bindings.length !== 1) {
    return undefined;
  }
  return ownerImportBindingsOf(source).find(
    (binding) =>
      binding.declaration === bindings[0]?.declaration && binding.localName === reference.text,
  );
}

function calledOwnerApisOf(source: ts.SourceFile): ReadonlySet<string> {
  const calls = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const binding = ownerImportOfReference(node.expression, source);
      if (binding !== undefined) {
        calls.add(binding.importedName);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

function scopeDepthOf(node: ts.Node): number {
  let depth = 0;
  let current: ts.Node | undefined = node;
  while (current !== undefined) {
    depth += 1;
    current = current.parent;
  }
  return depth;
}

function isVisualProjectionReference(reference: ts.Identifier, source: ts.SourceFile): boolean {
  const bindings = nearestBindingsOf(reference, source);
  const declaration = bindings[0]?.declaration;
  return (
    bindings.length === 1 &&
    declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    ts.isIdentifier(declaration.name) &&
    declaration.name.text === reference.text &&
    isConstDeclaration(declaration) &&
    declaration.initializer !== undefined &&
    ts.isCallExpression(declaration.initializer) &&
    ts.isIdentifier(declaration.initializer.expression) &&
    ownerImportOfReference(declaration.initializer.expression, source)?.importedName ===
      'petTaskVisualStateOf' &&
    !isBindingWritten(declaration, source)
  );
}

function numberConstantOf(node: ts.Node): number | undefined {
  if (ts.isNumericLiteral(node)) {
    return Number(node.text.replaceAll('_', ''));
  }
  if (ts.isParenthesizedExpression(node)) {
    return numberConstantOf(node.expression);
  }
  if (ts.isPrefixUnaryExpression(node)) {
    const operand = numberConstantOf(node.operand);
    if (operand === undefined) {
      return undefined;
    }
    return node.operator === ts.SyntaxKind.MinusToken ? -operand : operand;
  }
  if (!ts.isBinaryExpression(node)) {
    return undefined;
  }
  const left = numberConstantOf(node.left);
  const right = numberConstantOf(node.right);
  if (left === undefined || right === undefined) {
    return undefined;
  }
  switch (node.operatorToken.kind) {
    case ts.SyntaxKind.PlusToken:
      return left + right;
    case ts.SyntaxKind.MinusToken:
      return left - right;
    case ts.SyntaxKind.AsteriskToken:
      return left * right;
    case ts.SyntaxKind.SlashToken:
      return right === 0 ? undefined : left / right;
    default:
      return undefined;
  }
}

function isNestedConstant(node: ts.Node): boolean {
  return numberConstantOf(node.parent) !== undefined;
}

function semanticContainerOf(node: ts.Node): ts.Node {
  let current = node;
  while (
    current.parent !== undefined &&
    !ts.isStatement(current) &&
    !ts.isPropertyDeclaration(current) &&
    !ts.isPropertySignature(current)
  ) {
    current = current.parent;
  }
  return current;
}

function semanticContextOf(node: ts.Node, source: ts.SourceFile): string {
  return semanticContainerOf(node).getText(source);
}

function phaseLiteralOf(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) && PHASE_LITERALS.has(node.text)) {
    return node.text;
  }
  if (
    ts.isIdentifier(node) &&
    PHASE_LITERALS.has(node.text) &&
    ts.isPropertyAssignment(node.parent) &&
    node.parent.name === node
  ) {
    return node.text;
  }
  return undefined;
}

function isAllowedIdleVisualComparison(
  node: ts.StringLiteral,
  allowed: boolean,
  source: ts.SourceFile,
): boolean {
  if (!allowed || node.text !== 'idle' || !ts.isBinaryExpression(node.parent)) {
    return false;
  }
  const comparison = node.parent;
  if (comparison.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) {
    return false;
  }
  const counterpart = comparison.left === node ? comparison.right : comparison.left;
  return ts.isIdentifier(counterpart) && isVisualProjectionReference(counterpart, source);
}

function declarationPathOf(node: ts.Node): string {
  const segments: string[] = [];
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (ts.isClassDeclaration(current) && current.name !== undefined) {
      segments.push(`class:${current.name.text}`);
    } else if (ts.isMethodDeclaration(current) && ts.isIdentifier(current.name)) {
      segments.push(`method:${current.name.text}`);
    } else if (ts.isFunctionDeclaration(current) && current.name !== undefined) {
      segments.push(`function:${current.name.text}`);
    } else if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) {
      segments.push(`variable:${current.name.text}`);
    }
    current = current.parent;
  }
  return segments.reverse().join('/');
}

function childOrdinalOf(node: ts.Node): number {
  let ordinal = 0;
  let found = false;
  ts.forEachChild(node.parent, (child) => {
    if (child === node) {
      found = true;
    } else if (!found) {
      ordinal += 1;
    }
  });
  return ordinal;
}

function structuralPathOf(node: ts.Node): string {
  const segments: string[] = [];
  let current: ts.Node | undefined = node;
  while (current.parent !== undefined) {
    segments.push(`${ts.SyntaxKind[current.kind]}[${String(childOrdinalOf(current))}]`);
    current = current.parent;
  }
  return segments.reverse().join('/');
}

function decisionBaseKeyOf(node: ts.Node, source: ts.SourceFile): string {
  const decision = `${ts.SyntaxKind[node.kind]}:${node.getText(source).replaceAll(/\s/gu, '')}`;
  const parent = `${ts.SyntaxKind[node.parent.kind]}:${node.parent
    .getText(source)
    .replaceAll(/\s/gu, '')}`;
  return `${declarationPathOf(node)}|${structuralPathOf(node)}|${decision}@${parent}`;
}

function decisionKeyOf(node: ts.Node, source: ts.SourceFile): string {
  const base = decisionBaseKeyOf(node, source);
  let occurrence = 0;
  const visit = (candidate: ts.Node): void => {
    if (
      candidate.parent !== undefined &&
      candidate.pos <= node.pos &&
      decisionBaseKeyOf(candidate, source) === base
    ) {
      occurrence += 1;
    }
    ts.forEachChild(candidate, visit);
  };
  visit(source);
  return `${base}|#${String(occurrence)}`;
}

function decisionViolations(
  source: ts.SourceFile,
  policy: DesktopPetConsumerPolicy,
): readonly string[] {
  const violations = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      policy.ownsPhase === true &&
      ts.isStringLiteral(node) &&
      PHASE_LITERALS.has(node.text) &&
      !policy.phaseExceptions?.includes(decisionKeyOf(node, source)) &&
      !isAllowedIdleVisualComparison(node, policy.allowIdleVisualComparison === true, source)
    ) {
      violations.add(`本地宠物阶段判据 ${node.text}（${decisionKeyOf(node, source)}）`);
    }
    const constant = policy.ownsScale === true ? numberConstantOf(node) : undefined;
    if (
      constant !== undefined &&
      SCALE_CONSTANTS.has(constant) &&
      !isNestedConstant(node) &&
      !policy.scaleExceptions?.includes(decisionKeyOf(node, source))
    ) {
      violations.add(`本地宠物尺寸判据 ${String(constant)}（${decisionKeyOf(node, source)}）`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...violations];
}

export function scanDesktopPetConsumer(
  sourceText: string,
  fileName: string,
  policy: DesktopPetConsumerPolicy,
): readonly string[] {
  const source = sourceFileOf(sourceText, fileName);
  const actualImports = ownerImportsOf(source);
  const allowedImports = new Set(policy.ownerImports);
  const actualReExports = ownerReExportsOf(source);
  const allowedReExports = new Set(policy.ownerReExports ?? []);
  const calls = calledOwnerApisOf(source);
  const ownerModuleAudit = ownerModuleAuditOf(source);
  return [
    ...ownerModuleAudit.invalid,
    ...actualImports
      .filter((symbol) => !allowedImports.has(symbol))
      .map((symbol) => `未允许的 owner import ${symbol}`),
    ...policy.ownerImports
      .filter((symbol) => !actualImports.includes(symbol))
      .map((symbol) => `缺少 owner import ${symbol}`),
    ...actualReExports
      .filter((symbol) => !allowedReExports.has(symbol))
      .map((symbol) => `未允许的 owner re-export ${symbol}`),
    ...(policy.ownerReExports ?? [])
      .filter((symbol) => !actualReExports.includes(symbol))
      .map((symbol) => `缺少 owner re-export ${symbol}`),
    ...policy.ownerCalls
      .filter((symbol) => !calls.has(symbol))
      .map((symbol) => `缺少 owner 调用 ${symbol}`),
    ...decisionViolations(source, policy),
  ];
}

export function discoverDesktopPetConsumer(
  sourceText: string,
  fileName: string,
): readonly string[] {
  const source = sourceFileOf(sourceText, fileName);
  const reasons = new Set<string>();
  const ownerImports = ownerImportsOf(source);
  const ownerModuleAudit = ownerModuleAuditOf(source);
  let hasPetSourceSemantic =
    ownerModuleAudit.references.length > 0 ||
    PET_SOURCE_FILE.test(fileName.split('/').at(-1) ?? '');
  const findPetSourceSemantic = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && PET_SEMANTIC_IDENTIFIER.test(node.text)) {
      hasPetSourceSemantic = true;
    }
    ts.forEachChild(node, findPetSourceSemantic);
  };
  findPetSourceSemantic(source);
  for (const reference of ownerModuleAudit.references) {
    reasons.add(`引用 owner module：${reference}`);
  }
  for (const symbol of ownerImports) {
    if (SENSITIVE_OWNER_API.has(symbol)) {
      reasons.add(`导入敏感 owner API ${symbol}`);
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && PET_SEMANTIC_IDENTIFIER.test(node.text)) {
      reasons.add(`出现桌面宠物语义 ${node.text}`);
    }
    const constant = numberConstantOf(node);
    if (
      hasPetSourceSemantic &&
      constant !== undefined &&
      SCALE_CONSTANTS.has(constant) &&
      !isNestedConstant(node)
    ) {
      reasons.add(`出现尺寸判据 ${String(constant)}`);
    }
    const phase = phaseLiteralOf(node);
    if (hasPetSourceSemantic && phase !== undefined) {
      reasons.add(`出现阶段判据 ${phase}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...reasons];
}

export function scanDesktopPetPlatformSource(
  sourceText: string,
  fileName: string,
): readonly string[] {
  const source = sourceFileOf(sourceText, fileName);
  const violations = new Set<string>();
  for (const reference of ownerModuleAuditOf(source).references) {
    violations.add(`平台引用 owner module：${reference}`);
  }
  const visit = (node: ts.Node): void => {
    const phase = phaseLiteralOf(node);
    if (ts.isIdentifier(node) && SENSITIVE_OWNER_API.has(node.text)) {
      violations.add(`平台重新声明或引用 owner API ${node.text}`);
    }
    const constant = numberConstantOf(node);
    if (
      constant !== undefined &&
      SCALE_CONSTANTS.has(constant) &&
      !isNestedConstant(node) &&
      SIZE_SEMANTIC_CONTEXT.test(semanticContextOf(node, source))
    ) {
      violations.add(`平台复制宠物尺寸判据 ${String(constant)}`);
    }
    if (phase !== undefined && PHASE_SEMANTIC_CONTEXT.test(semanticContextOf(node, source))) {
      violations.add(`平台复制宠物阶段判据 ${phase}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...violations];
}

export function scanDesktopPetStandaloneCss(css: string): readonly string[] {
  const violations: string[] = [];
  const block = /([^{}]+)\{([^{}]*)\}/gu;
  for (const match of css.matchAll(block)) {
    const selector = match[1] ?? '';
    const declarations = match[2] ?? '';
    if (
      /\[\s*data-pet-standalone(?=\s*(?:[~|^$*]?=|\]))[^\]]*\]/u.test(selector) &&
      /(?:^|;)\s*(?:(?:min|max)-)?(?:width|inline-size)\s*:/mu.test(declarations)
    ) {
      violations.push(`standalone selector 自行声明 width：${selector.trim()}`);
    }
  }
  return violations;
}
