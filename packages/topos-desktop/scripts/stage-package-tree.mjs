/**
 * 把一个第三方包及其生产依赖铺进扁平的 sidecar `node_modules`。
 *
 * pnpm 工作区里的依赖是指向虚拟仓库的链接，不能原样复制；同时也不能只复制根包，
 * 否则开发机可运行、安装包会在加载第一个裸模块引用时退出。这里从真正的入口逐层
 * 解析，每一层都以依赖它的包为解析起点，保持与 Node 生产解析一致。
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 从指定入口旁解析包根；可选依赖不存在时返回 `undefined`。 */
function resolvePackage(name, from) {
  const require_ = createRequire(from.startsWith('file:') ? from : pathToFileURL(from));
  let entry;
  try {
    entry = require_.resolve(name);
  } catch {
    return undefined;
  }
  const marker = `${path.sep}${name.split('/').join(path.sep)}${path.sep}`;
  const prefix = entry.split(marker)[0];
  if (prefix === undefined || prefix === entry) {
    throw new Error(`从 ${entry} 回溯不出 ${name} 的包根`);
  }
  return { dir: path.join(prefix, ...name.split('/')), entry };
}

/** 读取只影响运行时的依赖，并标明缺失是否可以接受。 */
async function runtimeDependencies(dir) {
  const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
  const required = Object.keys(manifest.dependencies ?? {});
  const optional = new Set(Object.keys(manifest.optionalDependencies ?? {}));
  return [...new Set([...required, ...optional])].map((name) => ({
    name,
    optional: optional.has(name),
  }));
}

/**
 * 复制根包与完整生产依赖闭包。若同名包解析出两个版本就当场拒绝：扁平树无法诚实表达
 * 这种图，静默覆盖只会把错误推迟到用户机器。
 */
export async function stagePackageTree({ name, from, copy }) {
  const staged = new Map();

  async function visit(packageName, parentEntry, optional) {
    const found = resolvePackage(packageName, parentEntry);
    if (found === undefined) {
      if (optional) {
        return;
      }
      throw new Error(`${packageName} 是运行时依赖，但从 ${parentEntry} 解析不到它`);
    }

    const manifest = JSON.parse(await readFile(path.join(found.dir, 'package.json'), 'utf8'));
    const version = String(manifest.version ?? 'unknown');
    const previous = staged.get(packageName);
    if (previous !== undefined) {
      if (previous !== version) {
        throw new Error(
          `sidecar 依赖图同时需要 ${packageName}@${previous} 与 ${packageName}@${version}`,
        );
      }
      return;
    }
    staged.set(packageName, version);

    await copy(found.dir, path.join('node_modules', ...packageName.split('/')));
    for (const dependency of await runtimeDependencies(found.dir)) {
      await visit(dependency.name, found.entry, dependency.optional);
    }
  }

  await visit(name, from, false);
}
