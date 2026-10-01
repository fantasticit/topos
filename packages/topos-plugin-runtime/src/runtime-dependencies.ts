import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

async function supportsTarget(
  packageRoot: string,
  target: RuntimeDependencyTarget,
): Promise<boolean> {
  const manifest = await manifestOf(packageRoot);
  return (
    platformFieldAllows(manifest.os, target.os) && platformFieldAllows(manifest.cpu, target.cpu)
  );
}

async function dependencyGraph(
  roots: readonly DependencyRoot[],
  target: RuntimeDependencyTarget,
): Promise<{
  readonly graph: ReadonlyMap<string, readonly DependencyNode[]>;
  readonly canonical: ReadonlyMap<string, string>;
}> {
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
    // eslint-disable-next-line no-await-in-loop -- 图按已解析包逐层展开，顺序决定确定输出。
    for (const dependency of await dependenciesOf(source, true)) {
      let child: string;
      try {
        // eslint-disable-next-line no-await-in-loop -- 每条边必须从真实消费者位置解析。
        child = await packageRootOf(dependency.name, path.join(source, 'package.json'));
      } catch (error) {
        if (dependency.optional) {
          continue;
        }
        throw error;
      }
      // eslint-disable-next-line no-await-in-loop -- 可选原生包必须在入图前按目标平台裁决。
      if (dependency.optional && !(await supportsTarget(child, target))) {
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
  }
  return { graph, canonical };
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

async function stageGraph(
  options: StageRuntimeDependenciesOptions & { readonly target: RuntimeDependencyTarget },
  roots: readonly DependencyRoot[],
): Promise<void> {
  const { graph, canonical } = await dependencyGraph(roots, options.target);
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
  for (let index = 0; index < pending.length; index += 1) {
    const current = pending[index];
    if (current === undefined) {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- 父包先复制，随后才固定其局部依赖布局。
    await options.copy(current.source, current.into);
    for (const child of graph.get(current.source) ?? []) {
      if (visiblePackage(layout, current.into, child.name) !== child.source) {
        place(child.source, path.join(current.into, 'node_modules', ...child.name.split('/')));
      }
    }
  }
}

function consumerOf(workspacePackage: RuntimeDependencyWorkspacePackage): string {
  if (workspacePackage.consumer !== undefined) {
    return workspacePackage.consumer;
  }
  return workspacePackage.name === '@topos/host'
    ? ''
    : path.join('node_modules', ...workspacePackage.name.split('/'));
}

export async function stageRuntimeDependencies(
  options: StageRuntimeDependenciesOptions,
): Promise<void> {
  const target = options.target ?? { os: process.platform, cpu: process.arch };
  const roots: DependencyRoot[] = [];
  for (const workspacePackage of options.packages) {
    const source = path.join(options.repoRoot, 'packages', workspacePackage.dir);
    // eslint-disable-next-line no-await-in-loop -- 根包的声明逐包读取，保持调用方顺序。
    for (const dependency of await dependenciesOf(source, true)) {
      if (
        !options.includeWorkspaceDependencies &&
        typeof dependency.range === 'string' &&
        dependency.range.startsWith('workspace:')
      ) {
        continue;
      }
      let resolved: string;
      try {
        // eslint-disable-next-line no-await-in-loop -- 必须从声明依赖的工作区包位置解析。
        resolved = await packageRootOf(dependency.name, path.join(source, 'package.json'));
      } catch (error) {
        if (dependency.optional) {
          continue;
        }
        throw error;
      }
      // eslint-disable-next-line no-await-in-loop -- 根级可选包同样要按目标平台裁决。
      if (dependency.optional && !(await supportsTarget(resolved, target))) {
        continue;
      }
      if (options.exclude?.includes(dependency.name)) {
        continue;
      }
      roots.push({
        name: dependency.name,
        consumer: consumerOf(workspacePackage),
        source: resolved,
      });
    }
  }
  await stageGraph({ ...options, target }, roots);
}
