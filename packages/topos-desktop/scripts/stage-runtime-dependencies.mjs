/**
 * 把 sidecar 工作区包声明的外部运行时依赖连同硬依赖闭包铺成普通 Node 包树。
 *
 * pnpm 的开发树靠符号链接与虚拟仓库解析依赖；把工作区包单独复制出去以后，那些链接不再
 * 存在。这里从真正的消费包位置解析每一环，统一提升可共享依赖；有版本或解析环境冲突时
 * 才在消费者下保留局部副本。可选原生依赖仍由目标平台专用装配处理。
 */
import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function dependenciesOf(packageRoot, workspace = false) {
  const manifestPath = path.join(packageRoot, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const dependencies = manifest.dependencies ?? {};
  const optionalDependencies = manifest.optionalDependencies ?? {};
  if (typeof dependencies !== 'object' || dependencies === null || Array.isArray(dependencies)) {
    throw new TypeError(`${manifestPath} 的 dependencies 不是对象。`);
  }
  if (
    typeof optionalDependencies !== 'object' ||
    optionalDependencies === null ||
    Array.isArray(optionalDependencies)
  ) {
    throw new TypeError(`${manifestPath} 的 optionalDependencies 不是对象。`);
  }
  const selected = workspace ? manifest.topos?.runtimeDependencies : undefined;
  if (selected !== undefined) {
    if (
      !Array.isArray(selected) ||
      selected.some((name) => typeof name !== 'string' || !Object.hasOwn(dependencies, name))
    ) {
      throw new TypeError(`${manifestPath} 的 topos.runtimeDependencies 必须只包含已声明的依赖。`);
    }
    return [...new Set(selected)].sort().map((name) => [name, dependencies[name], false]);
  }
  return [
    ...Object.entries(dependencies).map(([name, range]) => [name, range, false]),
    ...Object.entries(optionalDependencies)
      .filter(([name]) => !Object.hasOwn(dependencies, name))
      .map(([name, range]) => [name, range, true]),
  ].sort(([left], [right]) => left.localeCompare(right));
}

async function packageRootOf(name, from) {
  const require_ = createRequire(pathToFileURL(from));
  let entry;
  try {
    entry = require_.resolve(name);
    // 显式依赖可能与 Node 内置模块同名（如 buffer）。内置标识不是可复制的包根。
    if (!path.isAbsolute(entry)) {
      entry = require_.resolve(`${name}/package.json`);
    }
  } catch {
    try {
      // 少数合法包只导出子路径而没有 `.`（例如 dunder-proto）。它们无法按包名
      // resolve，但 package.json 仍可定位包根；打包依赖闭包不能因此漏掉整包。
      entry = require_.resolve(`${name}/package.json`);
    } catch (manifestCause) {
      // import-only 包可能同时隐藏清单；沿 Node 的真实查找路径定位已安装包，
      // 不执行入口，也不把 require 条件误当作包是否存在的依据。
      for (const directory of require_.resolve.paths(`${name}/package.json`) ?? []) {
        const candidate = path.join(directory, ...name.split('/'));
        try {
          await readFile(path.join(candidate, 'package.json'), 'utf8');
          return await realpath(candidate);
        } catch (error) {
          if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
            throw error;
          }
        }
      }
      throw new Error(`${path.dirname(from)} 声明了 ${name}，但打包时无法解析它。`, {
        cause: manifestCause,
      });
    }
  }
  const marker = `${path.sep}${name.split('/').join(path.sep)}${path.sep}`;
  const at = entry.lastIndexOf(marker);
  if (at < 0) {
    throw new Error(`从 ${entry} 回溯不出 ${name} 的包根。`);
  }
  return path.join(entry.slice(0, at), ...name.split('/'));
}

function platformFieldAllows(field, value) {
  if (!Array.isArray(field) || field.length === 0) {
    return true;
  }
  if (field.includes(`!${value}`)) {
    return false;
  }
  const allowed = field.filter((one) => typeof one === 'string' && !one.startsWith('!'));
  return allowed.length === 0 || allowed.includes(value);
}

async function supportsTarget(packageRoot, target) {
  const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
  return (
    platformFieldAllows(manifest.os, target.os) && platformFieldAllows(manifest.cpu, target.cpu)
  );
}

/** 先建立真实依赖图，再安排落点，避免按引用路径指数展开。 */
async function dependencyGraph(roots, target) {
  const graph = new Map();
  const canonical = new Map();
  for (const root of roots) {
    if (!canonical.has(root.name) || root.consumer === '') {
      canonical.set(root.name, root.source);
    }
  }
  const pending = [...new Set(roots.map((root) => root.source))];
  for (let index = 0; index < pending.length; index += 1) {
    const source = pending[index];
    if (graph.has(source)) {
      continue;
    }
    const dependencies = [];
    graph.set(source, dependencies);
    for (const [name, , optional] of await dependenciesOf(source)) {
      let child;
      try {
        child = await packageRootOf(name, path.join(source, 'package.json'));
      } catch (error) {
        if (optional) {
          continue;
        }
        throw error;
      }
      if (optional && !(await supportsTarget(child, target))) {
        continue;
      }
      dependencies.push({ name, source: child });
      if (!canonical.has(name)) {
        canonical.set(name, child);
      }
      if (!graph.has(child)) {
        pending.push(child);
      }
    }
  }
  return { graph, canonical };
}

function visiblePackage(layout, consumer, name) {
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

/** 顶层共享同一来源；版本或解析环境冲突时，只在真实消费者下保留局部副本。 */
async function stageGraph(options, roots) {
  const { graph, canonical } = await dependencyGraph(roots, options.target);
  const layout = new Map();
  const pending = [];
  const place = (source, into) => {
    if (layout.has(into)) {
      if (layout.get(into) !== source) {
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
  // 按层安装：先固定父包所有直接依赖，再处理下一层，后来的兄弟不能改变既有解析。
  for (let index = 0; index < pending.length; index += 1) {
    const { source, into } = pending[index];
    await options.copy(source, into);
    for (const child of graph.get(source)) {
      if (visiblePackage(layout, into, child.name) !== child.source) {
        place(child.source, path.join(into, 'node_modules', ...child.name.split('/')));
      }
    }
  }
}

export async function stageExternalRuntimeDependencies(options) {
  options.target ??= { os: process.platform, cpu: process.arch };
  const roots = [];
  for (const workspacePackage of options.packages) {
    const source = path.join(options.repoRoot, 'packages', workspacePackage.dir);
    const consumer =
      workspacePackage.name === '@topos/host'
        ? ''
        : path.join('node_modules', ...workspacePackage.name.split('/'));
    for (const [name, range, optional] of await dependenciesOf(source, true)) {
      if (typeof range === 'string' && range.startsWith('workspace:')) {
        continue;
      }
      let dependency;
      try {
        dependency = await packageRootOf(name, path.join(source, 'package.json'));
      } catch (error) {
        if (optional) {
          continue;
        }
        throw error;
      }
      if (optional && !(await supportsTarget(dependency, options.target))) {
        continue;
      }
      // 调用方按目标平台显式排除的包（例如 Windows 专用、却没在清单里声明 `os` 的受限令牌启动器）。
      if (options.exclude?.includes(name)) {
        continue;
      }
      roots.push({
        name,
        consumer,
        source: dependency,
      });
    }
  }
  await stageGraph(options, roots);
}
