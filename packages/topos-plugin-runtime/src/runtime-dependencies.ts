import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { boundedPool, settleAll } from './bounded-concurrency.js';
import {
  assertRuntimeDependencyOmissions,
  runtimeDependencyOmissionsOf,
  type OmissionAudit,
} from './runtime-dependency-omissions.js';

export interface RuntimeDependencyTarget {
  readonly os: string;
  readonly cpu: string;
}

export interface RuntimeDependencyWorkspacePackage {
  readonly dir: string;
  readonly name: string;
  readonly consumer?: string | undefined;
}

export interface StageRuntimeDependenciesOptions {
  readonly repoRoot: string;
  readonly packages: readonly RuntimeDependencyWorkspacePackage[];
  readonly copy: (source: string, target: string) => void | Promise<void>;
  readonly target?: RuntimeDependencyTarget | undefined;
  readonly exclude?: readonly string[] | undefined;
  readonly includeWorkspaceDependencies?: boolean | undefined;
}

interface DependencyManifest {
  readonly dependencies?: unknown;
  readonly optionalDependencies?: unknown;
  readonly os?: unknown;
  readonly cpu?: unknown;
  readonly topos?: { readonly runtimeDependencies?: unknown } | undefined;
}

interface DependencyReference {
  readonly name: string;
  readonly range: unknown;
  readonly optional: boolean;
}

interface DependencyNode {
  readonly name: string;
  readonly source: string;
}

interface DependencyRoot extends DependencyNode {
  readonly consumer: string;
}

function dependencyTableOf(value: unknown, name: string): Readonly<Record<string, unknown>> {
  if (value === undefined) {
    return {};
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${name} 不是对象。`);
  }
  return value as Readonly<Record<string, unknown>>;
}

async function manifestOf(packageRoot: string): Promise<DependencyManifest> {
  return JSON.parse(
    await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
  ) as DependencyManifest;
}

async function dependenciesOf(
  packageRoot: string,
  honorRuntimeSelection = false,
): Promise<readonly DependencyReference[]> {
  const manifestPath = path.join(packageRoot, 'package.json');
  const manifest = await manifestOf(packageRoot);
  const dependencies = dependencyTableOf(manifest.dependencies, `${manifestPath} 的 dependencies`);
  const optionalDependencies = dependencyTableOf(
    manifest.optionalDependencies,
    `${manifestPath} 的 optionalDependencies`,
  );
  const selected = honorRuntimeSelection ? manifest.topos?.runtimeDependencies : undefined;
  if (selected !== undefined) {
    if (
      !Array.isArray(selected) ||
      selected.some((name) => typeof name !== 'string' || !Object.hasOwn(dependencies, name))
    ) {
      throw new TypeError(`${manifestPath} 的 topos.runtimeDependencies 必须只包含已声明的依赖。`);
    }
    return Object.freeze(
      [...new Set(selected as string[])]
        .sort()
        .map((name) => ({ name, range: dependencies[name], optional: false })),
    );
  }
  return Object.freeze(
    [
      ...Object.entries(dependencies).map(([name, range]) => ({
        name,
        range,
        optional: false,
      })),
      ...Object.entries(optionalDependencies)
        .filter(([name]) => !Object.hasOwn(dependencies, name))
        .map(([name, range]) => ({ name, range, optional: true })),
    ].sort((left, right) => left.name.localeCompare(right.name)),
  );
}

async function packageRootFromSearchPaths(name: string, from: string): Promise<string | undefined> {
  const require_ = createRequire(pathToFileURL(from));
  for (const directory of require_.resolve.paths(`${name}/package.json`) ?? []) {
    const candidate = path.join(directory, ...name.split('/'));
    try {
      // eslint-disable-next-line no-await-in-loop -- Node 查找路径有明确优先级，必须顺序探测。
      await readFile(path.join(candidate, 'package.json'), 'utf8');
      // eslint-disable-next-line no-await-in-loop -- 与刚命中的同一路径绑定。
      return await realpath(candidate);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw error;
      }
    }
  }
  return undefined;
}

async function namedPackageRootContaining(
  name: string,
  entry: string,
): Promise<string | undefined> {
  let directory = path.dirname(entry);
  for (;;) {
    try {
      // eslint-disable-next-line no-await-in-loop -- 从 Node 命中的入口逐级寻找所属包清单。
      const manifest = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8')) as {
        readonly name?: unknown;
      };
      if (manifest.name === name) {
        // eslint-disable-next-line no-await-in-loop -- 返回命中的真实包根，消除 workspace 符号链接。
        return await realpath(directory);
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw error;
      }
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
}

async function packageRootOf(name: string, from: string): Promise<string> {
  const require_ = createRequire(pathToFileURL(from));
  let entry: string;
  try {
    entry = require_.resolve(name);
    if (!path.isAbsolute(entry)) {
      entry = require_.resolve(`${name}/package.json`);
    }
  } catch {
    try {
      entry = require_.resolve(`${name}/package.json`);
    } catch (manifestCause) {
      const found = await packageRootFromSearchPaths(name, from);
      if (found !== undefined) {
        return found;
      }
      throw new Error(`${path.dirname(from)} 声明了 ${name}，但打包时无法解析它。`, {
        cause: manifestCause,
      });
    }
  }
  const marker = `${path.sep}${name.split('/').join(path.sep)}${path.sep}`;
  const at = entry.lastIndexOf(marker);
  if (at >= 0) {
    return path.join(entry.slice(0, at), ...name.split('/'));
  }
  const containing = await namedPackageRootContaining(name, entry);
  if (containing !== undefined) {
    return containing;
  }
  throw new Error(`从 ${entry} 回溯不出 ${name} 的包根。`);
}

function platformFieldAllows(field: unknown, value: string): boolean {
  if (!Array.isArray(field) || field.length === 0) {
    return true;
  }
  if (field.includes(`!${value}`)) {
    return false;
  }
  const allowed = field.filter(
    (one): one is string => typeof one === 'string' && !one.startsWith('!'),
  );
  return allowed.length === 0 || allowed.includes(value);
}

function platformRestricted(field: unknown): boolean {
  return Array.isArray(field) && field.length > 0;
}

type TargetFit = 'neutral' | 'match' | 'foreign';

/** 可选包对目标平台的适配：不限平台、限定且适用、限定但不适用。 */
async function targetFitOf(
  packageRoot: string,
  target: RuntimeDependencyTarget,
): Promise<TargetFit> {
  const manifest = await manifestOf(packageRoot);
  if (
    !platformFieldAllows(manifest.os, target.os) ||
    !platformFieldAllows(manifest.cpu, target.cpu)
  ) {
    return 'foreign';
  }
  return platformRestricted(manifest.os) || platformRestricted(manifest.cpu) ? 'match' : 'neutral';
}

/** 一个包的可选依赖按目标平台裁决后的结果，用来判断「目标那一份是不是没装」。 */
interface OptionalOutcome {
  readonly unresolved: string[];
  readonly foreign: string[];
  matched: boolean;
}

function optionalOutcome(): OptionalOutcome {
  return { unresolved: [], foreign: [], matched: false };
}

/**
 * 按平台分发原生变体的包（sharp → `@img/sharp-<平台>-<架构>`、koffi →
 * `@koromix/koffi-<平台>-<架构>`）：本机那一份装着、却不适用于目标，同时还有可选依赖
 * 根本没装、也没有任何一份适用于目标——说明目标平台的那一份就在没装的里面。
 *
 * 此时静默跳过等于铺出一棵在目标机器上一加载就炸的树（交叉打包实测撞到过：Windows 包里
 * 只有 darwin-arm64 的 sharp 与 koffi），因此当场抛。纯粹只为别的平台准备的可选包
 * （如只在 macOS 上有的 fsevents）没有「未安装的兄弟」，不会误判。
 */
function assertTargetVariantInstalled(
  owner: string,
  outcome: OptionalOutcome,
  target: RuntimeDependencyTarget,
): void {
  if (outcome.matched || outcome.foreign.length === 0 || outcome.unresolved.length === 0) {
    return;
  }
  throw new Error(
    `${owner} 按平台分发原生可选依赖：本机装着的 ${outcome.foreign.join('、')} 不适用于目标 ` +
      `${target.os}-${target.cpu}，而适用于目标的那一份没有安装（未解析：${outcome.unresolved.join('、')}）。` +
      '装进包里不会报错，到目标机器上一加载就失败。交叉打包前先让 pnpm 装上目标平台的可选依赖' +
      '（根 package.json 的 pnpm.supportedArchitectures 加入目标 os / cpu 后重跑 pnpm install），' +
      '或在目标平台上打包。',
  );
}

/**
 * 解析一条依赖边并按目标平台裁决。返回 `undefined` 表示这条可选边不进图；
 * 裁决结果记进 `outcome`，供 {@link assertTargetVariantInstalled} 判断目标那一份是否缺装。
 */
async function resolveDependency(
  dependency: DependencyReference,
  consumer: string,
  target: RuntimeDependencyTarget,
  outcome: OptionalOutcome,
): Promise<string | undefined> {
  let resolved: string;
  try {
    resolved = await packageRootOf(dependency.name, path.join(consumer, 'package.json'));
  } catch (error) {
    if (dependency.optional) {
      outcome.unresolved.push(dependency.name);
      return undefined;
    }
    throw error;
  }
  if (!dependency.optional) {
    return resolved;
  }
  const fit = await targetFitOf(resolved, target);
  if (fit === 'foreign') {
    outcome.foreign.push(dependency.name);
    return undefined;
  }
  if (fit === 'match') {
    outcome.matched = true;
  }
  return resolved;
}

async function dependencyGraph(
  roots: readonly DependencyRoot[],
  target: RuntimeDependencyTarget,
  omitted: ReadonlySet<string>,
): Promise<{
  readonly graph: ReadonlyMap<string, readonly DependencyNode[]>;
  readonly canonical: ReadonlyMap<string, string>;
  readonly omittedEdges: ReadonlyMap<string, readonly string[]>;
}> {
  const omittedEdges = new Map<string, string[]>();
  const graph = new Map<string, DependencyNode[]>();
  const canonical = new Map<string, string>();
  for (const root of roots) {
    if (!canonical.has(root.name) || root.consumer === '') {
      canonical.set(root.name, root.source);
    }
  }
  const pending = [...new Set(roots.map((root) => root.source))];
  for (let index = 0; index < pending.length; index += 1) {
    const source = pending[index];
    if (source === undefined || graph.has(source)) {
      continue;
    }
    const dependencies: DependencyNode[] = [];
    graph.set(source, dependencies);
    const outcome = optionalOutcome();
    // eslint-disable-next-line no-await-in-loop -- 图按已解析包逐层展开，顺序决定确定输出。
    for (const dependency of await dependenciesOf(source, true)) {
      // 声明为不随包的整枝跳过：不解析，也不参与目标平台变体的裁决。
      if (omitted.has(dependency.name)) {
        omittedEdges.set(source, [...(omittedEdges.get(source) ?? []), dependency.name]);
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- 每条边必须从真实消费者位置解析。
      const child = await resolveDependency(dependency, source, target, outcome);
      if (child === undefined) {
        continue;
      }
      dependencies.push({ name: dependency.name, source: child });
      if (!canonical.has(dependency.name)) {
        canonical.set(dependency.name, child);
      }
      if (!graph.has(child)) {
        pending.push(child);
      }
    }
    assertTargetVariantInstalled(source, outcome, target);
  }
  return { graph, canonical, omittedEdges };
}

function visiblePackage(
  layout: ReadonlyMap<string, string>,
  consumer: string,
  name: string,
): string | undefined {
  let directory = consumer;
  for (;;) {
    const candidate = path.join(directory, 'node_modules', ...name.split('/'));
    if (layout.has(candidate)) {
      return layout.get(candidate);
    }
    if (directory === '.' || directory === '') {
      return undefined;
    }
    directory = path.dirname(directory);
  }
}

/** 复制同时在途的包数：几百个包逐个串行等 IO 是打包与验收的主要耗时，无界并发会撞 EMFILE。 */
const COPY_CONCURRENCY = 8;

async function stageGraph(
  options: StageRuntimeDependenciesOptions & { readonly target: RuntimeDependencyTarget },
  roots: readonly DependencyRoot[],
  audits: readonly OmissionAudit[],
): Promise<void> {
  const omitted = new Set(audits.flatMap((audit) => [...audit.omissions]));
  const { graph, canonical, omittedEdges } = await dependencyGraph(roots, options.target, omitted);
  assertRuntimeDependencyOmissions(audits, graph, omittedEdges);
  const layout = new Map<string, string>();
  const pending: Array<{ readonly source: string; readonly into: string }> = [];
  const place = (source: string, into: string): void => {
    const existing = layout.get(into);
    if (existing !== undefined) {
      if (existing !== source) {
        throw new Error(`依赖落点冲突：${into}`);
      }
      return;
    }
    layout.set(into, source);
    pending.push({ source, into });
  };
  for (const [name, source] of canonical) {
    place(source, path.join('node_modules', ...name.split('/')));
  }
  for (const root of roots) {
    if (visiblePackage(layout, root.consumer, root.name) !== root.source) {
      place(root.source, path.join(root.consumer, 'node_modules', ...root.name.split('/')));
    }
  }
  const copyPool = boundedPool(COPY_CONCURRENCY);
  const copies: Promise<void>[] = [];
  const copyOf = new Map<string, Promise<void>>();
  for (let index = 0; index < pending.length; index += 1) {
    const current = pending[index];
    if (current === undefined) {
      continue;
    }
    // 落点（layout）只由依赖图决定，与复制是否完成无关：复制交给有界并发池，布局循环不等 IO。
    // 嵌套落点（`a/node_modules/b`）排在祖先落点（`a`）复制完之后：两边的复制都会建 `a`
    // 这一层目录，同时进行会撞 EEXIST。祖先失败时它不再复制，失败由 settleAll 统一抛出。
    const ancestor = ancestorCopyOf(copyOf, current.into);
    const copy = (ancestor ?? Promise.resolve()).then(() =>
      copyPool.run(() => options.copy(current.source, current.into)),
    );
    copyOf.set(current.into, copy);
    copy.catch(() => undefined); // 失败由末尾的 settleAll 在全部落定后抛出；此处只避免循环期间被判为未处理拒绝。
    copies.push(copy);
    for (const child of graph.get(current.source) ?? []) {
      if (visiblePackage(layout, current.into, child.name) !== child.source) {
        place(child.source, path.join(current.into, 'node_modules', ...child.name.split('/')));
      }
    }
  }
  await settleAll(copies);
}

/** 已排程的落点里，离 `into` 最近的祖先落点的复制。 */
function ancestorCopyOf(
  copyOf: ReadonlyMap<string, Promise<void>>,
  into: string,
): Promise<void> | undefined {
  for (
    let dir = path.dirname(into);
    dir !== '.' && dir !== path.dirname(dir);
    dir = path.dirname(dir)
  ) {
    const copy = copyOf.get(dir);
    if (copy !== undefined) {
      return copy;
    }
  }
  return undefined;
}

function consumerOf(workspacePackage: RuntimeDependencyWorkspacePackage): string {
  if (workspacePackage.consumer !== undefined) {
    return workspacePackage.consumer;
  }
  return path.join('node_modules', ...workspacePackage.name.split('/'));
}

export async function stageRuntimeDependencies(
  options: StageRuntimeDependenciesOptions,
): Promise<void> {
  const target = options.target ?? { os: process.platform, cpu: process.arch };
  const roots: DependencyRoot[] = [];
  const audits: OmissionAudit[] = [];
  for (const workspacePackage of options.packages) {
    const source = path.join(options.repoRoot, 'packages', workspacePackage.dir);
    const outcome = optionalOutcome();
    // eslint-disable-next-line no-await-in-loop -- 根包的声明逐包读取，保持调用方顺序。
    const omissions = await runtimeDependencyOmissionsOf(source);
    const audit = {
      owner: source,
      omissions,
      roots: [] as string[],
      omittedAtRoot: [] as string[],
    };
    audits.push(audit);
    // eslint-disable-next-line no-await-in-loop -- 同上。
    for (const dependency of await dependenciesOf(source, true)) {
      if (
        !options.includeWorkspaceDependencies &&
        typeof dependency.range === 'string' &&
        dependency.range.startsWith('workspace:')
      ) {
        continue;
      }
      if (omissions.has(dependency.name)) {
        audit.omittedAtRoot.push(dependency.name);
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- 必须从声明依赖的工作区包位置解析；根级可选包同样按目标平台裁决。
      const resolved = await resolveDependency(dependency, source, target, outcome);
      if (resolved === undefined || options.exclude?.includes(dependency.name)) {
        continue;
      }
      audit.roots.push(resolved);
      roots.push({
        name: dependency.name,
        consumer: consumerOf(workspacePackage),
        source: resolved,
      });
    }
    assertTargetVariantInstalled(source, outcome, target);
  }
  await stageGraph({ ...options, target }, roots, audits);
}
