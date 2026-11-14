import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pluginPackageDigest } from '@topos/plugin-runtime';

export async function installFixturePlugin(root: string) {
  const packageRoot = path.join(root, 'catalog', 'packages', 'fixture');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  const declares = {
    tools: [],
    prompts: [],
    controls: [],
    surfaces: [],
    appActions: [],
    cliCommands: [{ id: 'hello', title: '问候', description: '输出传入参数。' }],
    events: [],
    interceptors: [],
    backgroundServices: [],
    providedSlots: [],
    consumedSlots: [],
  };
  await writeFile(
    path.join(packageRoot, 'package.json'),
    JSON.stringify({
      name: '@fixture/cli',
      version: '1.0.0',
      type: 'module',
      toposPlugin: {
        protocol: '1.1',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'fixture-cli',
          title: '命令夹具',
          description: '验证通用 CLI 命令贡献。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares,
      },
    }),
  );
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    `export default { activate(registrar) {
        registrar.register('cli-command', 'hello', {
          execute(context) {
            context.io.out(context.userId + ':' + context.argv.join(','));
            return 9;
          }
        });
      }};\n`,
  );
  const digest = await pluginPackageDigest(packageRoot);
  const catalog = {
    version: 1,
    profile: 'cli',
    entries: [
      {
        manifest: {
          id: '@fixture/cli',
          version: '1.0.0',
          protocol: { major: 1, minor: 1 },
          runtime: { entry: 'dist/plugin.js' },
          capability: {
            key: 'fixture-cli',
            title: '命令夹具',
            description: '验证通用 CLI 命令贡献。',
            defaultEnabled: true,
            activation: 'next-run',
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares,
        },
        packageRoot: 'packages/fixture',
        digest,
        pluginKey: `p_${Buffer.from('@fixture/cli').toString('base64url')}`,
        policy: { trusted: true, removable: true, nativeCapabilities: [] },
        dependencyClosure: [],
      },
    ],
  };
  await writeFile(
    path.join(root, 'catalog', 'plugin-catalog.json'),
    `${JSON.stringify(catalog)}\n`,
  );
}
