import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** 发行图只认各包自己的生产依赖声明，不维护第二份官方插件清单。 */
export function sidecarWorkspacePackages(repoRoot, entryName = '@topos/host') {
  const packagesRoot = path.join(repoRoot, 'packages');
  const packages = new Map();
  for (const dir of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!dir.isDirectory()) {
      continue;
    }
    const file = path.join(packagesRoot, dir.name, 'package.json');
    if (!existsSync(file)) {
      continue;
    }
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof manifest.name !== 'string' || !manifest.name) {
      throw new Error(`${file} 缺少合法包名。`);
    }
    if (packages.has(manifest.name)) {
      throw new Error(`workspace 包名重复：${manifest.name}。`);
    }
    packages.set(manifest.name, { dir: dir.name, manifest });
  }
  const ordered = [];
  const visited = new Set();
  const visit = (name, ancestors) => {
    if (ancestors.includes(name)) {
      throw new Error(`sidecar workspace 依赖循环：${[...ancestors, name].join(' → ')}。`);
    }
    if (visited.has(name)) {
      return;
    }
    const one = packages.get(name);
    if (one === undefined) {
      throw new Error(`sidecar 缺少 workspace 包 ${name}。`);
    }
    for (const [dependency, range] of Object.entries(one.manifest.dependencies ?? {})) {
      if (typeof range === 'string' && range.startsWith('workspace:')) {
        visit(dependency, [...ancestors, name]);
      }
    }
    visited.add(name);
    ordered.push(Object.freeze({ name, dir: one.dir }));
  };
  visit(entryName, []);
  return Object.freeze(ordered);
}
