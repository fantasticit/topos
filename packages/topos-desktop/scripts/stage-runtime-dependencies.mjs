/**
 * 把 sidecar 工作区包声明的外部运行时依赖连同硬依赖闭包铺成普通 Node 包树。
 *
 * pnpm 的开发树靠符号链接与虚拟仓库解析依赖；把工作区包单独复制出去以后，那些链接不再
 * 存在。这里从真正的消费包位置解析每一环，相同包复用、冲突版本放在消费者自己的
 * `node_modules`。先规划父级绑定，再展开子级，保持 Node 就近解析语义。
 * 可选原生依赖仍由目标平台专用装配处理。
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
  // 包可以只导出子路径；复制依赖树不要求它暴露可执行根入口或 package.json。
  for (const searchRoot of require_.resolve.paths(name) ?? []) {
    const candidate = path.join(searchRoot, ...name.split('/'));
    try {
      await readFile(path.join(candidate, 'package.json'), 'utf8');
      return await realpath(candidate);
    } catch (cause) {
      if (cause.code !== 'ENOENT' && cause.code !== 'ENOTDIR') {
        throw cause;
      }
    }
  }
  throw new Error(`${path.dirname(from)} 声明了 ${name}，但打包时无法解析它。`);
}

function visibleBinding(staged, consumer, name) {
  let cursor = consumer || '.';
  for (;;) {
    if (path.basename(cursor) !== 'node_modules') {
      const into = path.join(cursor, 'node_modules', ...name.split('/'));
      if (staged.has(into)) {
        return { into, source: staged.get(into) };
      }
    }
    if (cursor === '.') {
      return undefined;
    }
    cursor = path.dirname(cursor);
  }
}

function planBinding(input, name, source, consumer) {
  const visible = visibleBinding(input.staged, consumer, name);
  if (visible?.source === source) {
    return { source, into: visible.into };
  }
  const into = path.join(visible === undefined ? '' : consumer, 'node_modules', ...name.split('/'));
  const prior = input.staged.get(into);
  if (prior !== undefined && prior !== source) {
    throw new Error(`sidecar 依赖落点冲突：${into}`);
  }
  input.staged.set(into, source);
  return { source, into };
}

async function stageDependencies(input, source, consumer, ancestors) {
  const bindings = [];
  // 本层全部绑定先确定，子依赖才可据此判断祖先遮蔽，不能边递归边改父层解析。
  for (const [name, range] of await dependenciesOf(source)) {
    if (typeof range === 'string' && range.startsWith('workspace:')) {
      continue;
    }
    const resolved = await packageRootOf(name, path.join(source, 'package.json'));
    bindings.push(planBinding(input, name, resolved, consumer));
  }
  for (const binding of bindings) {
    if (input.copied.has(binding.into)) {
      continue;
    }
    if (ancestors.has(binding.source)) {
      throw new Error(`sidecar 循环依赖被不同版本遮蔽，不能无损展开：${binding.source}`);
    }
    input.copied.add(binding.into);
    await input.copy(binding.source, binding.into);
    await stageDependencies(
      input,
      binding.source,
      binding.into,
      new Set(ancestors).add(binding.source),
    );
  }
}

export async function stageExternalRuntimeDependencies(options) {
  const input = { copy: options.copy, staged: new Map(), copied: new Set() };
  // host 位于发行树根；它的直接依赖优先占位，不能被别包的传递依赖提升抢占。
  const ordered = [...options.packages].sort(
    (left, right) => Number(right.name === '@topos/host') - Number(left.name === '@topos/host'),
  );
  for (const workspacePackage of ordered) {
    const source = path.join(options.repoRoot, 'packages', workspacePackage.dir);
    const consumer =
      workspacePackage.name === '@topos/host'
        ? ''
        : path.join('node_modules', ...workspacePackage.name.split('/'));
    await stageDependencies(input, source, consumer, new Set());
  }
}
