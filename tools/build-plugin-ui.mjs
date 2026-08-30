import { build } from 'esbuild';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// 静态./ui出口保留ESM和CSS模块；动态资源使用单一自包含入口，不依赖App的模块解析器。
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
