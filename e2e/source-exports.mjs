import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';

// 只使用工作区公开导出，按包清单从 dist 投影回本次检出的源码。
const packages = new URL('../packages/', import.meta.url);
const exportsByName = new Map();
for (const directory of readdirSync(packages, { withFileTypes: true })) {
  if (!directory.isDirectory() || !directory.name.startsWith('topos-')) {
    continue;
  }
  const root = new URL(`${directory.name}/`, packages);
  const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  for (const [subpath, entry] of Object.entries(manifest.exports ?? {})) {
    const target = typeof entry === 'string' ? entry : entry?.import;
    if (typeof target !== 'string' || !target.startsWith('./dist/') || !target.endsWith('.js')) {
      continue;
    }
    const name = subpath === '.' ? manifest.name : manifest.name + subpath.slice(1);
    exportsByName.set(
      name,
      new URL(target.replace('./dist/', './src/').replace(/\.js$/, '.ts'), root).href,
    );
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(exportsByName.get(specifier) ?? specifier, context);
  },
});
