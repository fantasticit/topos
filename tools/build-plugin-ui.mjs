import { build } from 'esbuild';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sharedUiDependencies } from './plugin-ui-shared-dependencies.mjs';

// 静态./ui保留ESM；动态入口内联插件实现，通过公开协议共享框架，不依赖App私有模块。
const root = path.resolve(process.argv[2] ?? process.cwd());
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const declared = manifest.toposKernel?.registers?.ui;
if (declared !== undefined && (declared.length !== 1 || declared[0] !== 'dist/ui/bundle.js')) {
  throw new Error('插件界面清单必须声明dist/ui/bundle.js作为唯一动态入口。');
}
let entry;
for (const extension of ['tsx', 'ts', 'jsx', 'js']) {
  const candidate = `./src/ui/index.${extension}`;
  try {
    await access(path.join(root, candidate));
    entry = candidate;
    break;
  } catch {
    /* 尝试下一个源码后缀。 */
  }
}
if (entry === undefined) {
  throw new Error('插件缺少src/ui/index源码入口。');
}
const result = await build({
  absWorkingDir: root,
  stdin: {
    contents: `export * from ${JSON.stringify(entry)}; export const styles = ["dist/ui/bundle.css"];`,
    resolveDir: root,
    sourcefile: 'plugin-ui-entry.js',
    loader: 'js',
  },
  outfile: 'dist/ui/bundle.js',
  bundle: true,
  splitting: false,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  sourcemap: false,
  write: false,
  metafile: true,
  plugins: [sharedUiDependencies(root)],
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: {
    '.png': 'dataurl',
    '.jpg': 'dataurl',
    '.jpeg': 'dataurl',
    '.gif': 'dataurl',
    '.svg': 'dataurl',
    '.woff': 'dataurl',
    '.woff2': 'dataurl',
  },
});
const bundledFrameworks = Object.keys(result.metafile.inputs).filter((input) =>
  /(?:^|\/)node_modules\/(?:react|react-dom|antd)\//u.test(input.replaceAll('\\', '/')),
);
if (bundledFrameworks.length > 0) {
  throw new Error(`插件界面不能内联共享框架实现：${bundledFrameworks.join('、')}`);
}
for (const output of Object.values(result.metafile.outputs)) {
  if (output.imports.some((item) => item.external)) {
    throw new Error('动态插件界面不能保留外部模块或资源依赖。');
  }
}
await mkdir(path.join(root, 'dist/ui'), { recursive: true });
for (const output of result.outputFiles) {
  await writeFile(output.path, output.contents);
}
if (!result.outputFiles.some((output) => output.path.endsWith('.css'))) {
  await writeFile(path.join(root, 'dist/ui/bundle.css'), '');
}
console.log(`${manifest.name}: 已生成独立界面入口`);
