import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { satisfiesSemver } from './semver.js';

/** 按就近目录规则验证包内生产依赖闭包，不执行模块或借用包外依赖。 */
export async function requireLocalRuntimeDependencies(
  root: string,
  pkg: Record<string, unknown>,
): Promise<void> {
  const seen = new Set<string>();
  const visit = async (consumer: string, declaration: Record<string, unknown>): Promise<void> => {
    assertPlatform(declaration);
    const dependencies = declaration.dependencies;
    if (dependencies === undefined) {
      return;
    }
    if (typeof dependencies !== 'object' || dependencies === null || Array.isArray(dependencies)) {
      throw new Error('插件生产依赖声明无效，请重新生成发行目录。');
    }
    for (const [name, range] of Object.entries(dependencies)) {
      if (
        !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/iu.test(name) ||
        name.includes('..') ||
        typeof range !== 'string'
      ) {
        throw new Error('插件依赖名称或版本不受支持，请重新生成发行目录。');
      }
      const dependency = await dependencyRoot(root, consumer, name);
      const metadata = JSON.parse(
        await readFile(path.join(dependency, 'package.json'), 'utf8'),
      ) as Record<string, unknown>;
      if (typeof metadata.version !== 'string' || !satisfiesSemver(metadata.version, range)) {
        throw new Error('插件生产依赖版本不匹配，请重新生成完整发行目录。');
      }
      if (!seen.has(dependency)) {
        seen.add(dependency);
        await visit(dependency, metadata);
      }
    }
  };
  await visit(root, pkg);
}

async function dependencyRoot(root: string, consumer: string, name: string): Promise<string> {
  let current = consumer;
  while (current === root || current.startsWith(`${root}${path.sep}`)) {
    const candidate = path.join(current, 'node_modules', name);
    try {
      if ((await lstat(path.join(candidate, 'package.json'))).isFile()) {
        return candidate;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    current = path.dirname(current);
  }
  throw new Error('插件生产依赖不完整，请选择包含完整依赖的发行目录。');
}

function assertPlatform(pkg: Record<string, unknown>): void {
  for (const [field, current] of [
    ['os', process.platform],
    ['cpu', process.arch],
  ] as const) {
    const values = pkg[field];
    if (values === undefined) {
      continue;
    }
    if (!Array.isArray(values) || values.some((item) => typeof item !== 'string')) {
      throw new Error('插件目标系统声明无效，请重新生成发行目录。');
    }
    const allowed = values.filter((item: string) => !item.startsWith('!'));
    if (
      values.includes(`!${current}`) ||
      (allowed.length > 0 && !allowed.includes(current) && !allowed.includes('any'))
    ) {
      throw new Error('插件或其依赖不支持当前系统，请选择匹配当前系统的发行目录。');
    }
  }
}
