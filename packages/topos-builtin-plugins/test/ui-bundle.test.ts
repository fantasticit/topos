import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
const exec = promisify(execFile);
const builder = path.resolve(process.cwd(), '../../tools/build-plugin-ui.mjs');
async function fixture(css: boolean, run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-ui-bundle-'));
  try {
    await mkdir(path.join(root, 'src/ui'), { recursive: true });
    await mkdir(path.join(root, 'node_modules/fixture-dependency'), { recursive: true });
    await writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'fixture-plugin',
        type: 'module',
        toposKernel: { registers: { ui: ['dist/ui/bundle.js'] } },
      }),
    );
    await writeFile(
      path.join(root, 'node_modules/fixture-dependency/package.json'),
      JSON.stringify({ name: 'fixture-dependency', type: 'module', exports: './index.js' }),
    );
    await writeFile(
      path.join(root, 'node_modules/fixture-dependency/index.js'),
      'export const marker = 42;',
    );
    await writeFile(
      path.join(root, 'src/ui/index.js'),
      `${css ? "import styles from './view.module.css';\n" : ''}import { marker } from 'fixture-dependency'; export const owner = 'fixture-plugin'; export function activateUi() { return marker; } export const configurationNamespaces = ['fixture'];${css ? 'export const className = styles.view;' : ''}`,
    );
    if (css) {
      await writeFile(path.join(root, 'src/ui/view.module.css'), '.view { display: flex; }');
    }
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
it('动态入口内联裸依赖并输出独立CSS，可从无node_modules上下文导入', async () => {
  await fixture(true, async (root) => {
    await exec(process.execPath, [builder, root]);
    const code = await readFile(path.join(root, 'dist/ui/bundle.js'), 'utf8');
    const module = await import(
      `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
    );
    expect(module.owner).toBe('fixture-plugin');
    expect(module.activateUi()).toBe(42);
    expect(module.configurationNamespaces).toEqual(['fixture']);
    expect(module.styles).toEqual(['dist/ui/bundle.css']);
    expect((await readFile(path.join(root, 'dist/ui/bundle.css'), 'utf8')).length).toBeGreaterThan(
      0,
    );
  });
});
it('没有样式的插件仍产出声明对应的空CSS文件，不制造404', async () => {
  await fixture(false, async (root) => {
    await exec(process.execPath, [builder, root]);
    expect(await readFile(path.join(root, 'dist/ui/bundle.css'), 'utf8')).toBe('');
  });
});
