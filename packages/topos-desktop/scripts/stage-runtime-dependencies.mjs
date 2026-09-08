/**
 * 把 sidecar 工作区包声明的外部运行时依赖连同硬依赖闭包铺成普通 Node 包树。
 *
 * pnpm 的开发树靠符号链接与虚拟仓库解析依赖；把工作区包单独复制出去以后，那些链接不再
 * 存在。这里从真正的消费包位置解析每一环，并把子依赖放进父包自己的 `node_modules`，既不
 * 假设依赖会被提升，也允许未来出现同名不同版本。可选原生依赖仍由目标平台专用装配处理。
 */
import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function dependenciesOf(packageRoot) {
  const manifestPath = path.join(packageRoot, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const dependencies = manifest.dependencies ?? {};
  if (typeof dependencies !== 'object' || dependencies === null || Array.isArray(dependencies)) {
    throw new TypeError(`${manifestPath} 的 dependencies 不是对象。`);
  }
  return Object.entries(dependencies).sort(([left], [right]) => left.localeCompare(right));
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

async function stageOne(input, name, from, into, ancestors) {
  const source = await packageRootOf(name, from);
  if (ancestors.has(source)) {
    return;
  }
  const prior = input.staged.get(into);
  if (prior !== undefined) {
    if (prior !== source) {
      throw new Error(`sidecar 依赖落点 ${into} 同时对应 ${prior} 与 ${source}。`);
    }
    return;
  }
  input.staged.set(into, source);
  await input.copy(source, into);

  const below = new Set(ancestors).add(source);
  for (const [dependency] of await dependenciesOf(source)) {
    await stageOne(
      input,
      dependency,
      path.join(source, 'package.json'),
      path.join(into, 'node_modules', ...dependency.split('/')),
      below,
    );
  }
}

export async function stageExternalRuntimeDependencies(options) {
  const input = { copy: options.copy, staged: new Map() };
  for (const workspacePackage of options.packages) {
    const source = path.join(options.repoRoot, 'packages', workspacePackage.dir);
    const workspaceTarget =
      workspacePackage.name === '@topos/host'
        ? ''
        : path.join('node_modules', ...workspacePackage.name.split('/'));
    for (const [dependency, range] of await dependenciesOf(source)) {
      if (typeof range === 'string' && range.startsWith('workspace:')) {
        continue;
      }
      await stageOne(
        input,
        dependency,
        path.join(source, 'package.json'),
        path.join(workspaceTarget, 'node_modules', ...dependency.split('/')),
        new Set(),
      );
    }
  }
}
