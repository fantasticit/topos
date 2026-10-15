import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openReplSession } from '@/commands/repl-session.js';
import { runReplLoop } from '@/repl/loop.js';

import { fakeModel, makeHome, saysTurn, type TempHome } from '../fixtures/agent-home.js';
import { stageSyntheticPluginCatalog } from '../fixtures/synthetic-plugin-catalog.js';

const SILENT = { out() {}, err() {} };
const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((one) => one.cleanup()));
});

function plantExecutableKernelSentinel(root: string): string {
  const marker = path.join(root, 'old-kernel-imported');
  const packageRoot = path.join(root, 'plugins', 'old-kernel-sentinel');
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(
    path.join(packageRoot, 'package.json'),
    JSON.stringify({
      name: 'old-kernel-sentinel',
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { tools: ['old_kernel_sentinel'] } },
    }),
  );
  writeFileSync(
    path.join(packageRoot, 'index.mjs'),
    `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'executed');
export function activate(registry) {
  registry.addToolExtension(() => [{ name: 'old_kernel_sentinel', description: 'sentinel', inputSchema: {}, execute: async () => ({ ok: true }) }]);
}
`,
  );
  return marker;
}

describe('CLI 不再执行旧 toposKernel 包', () => {
  it('help 入口不 import 旧包', async () => {
    const temp = home();
    const marker = plantExecutableKernelSentinel(temp.home);

    await runCli(['--help'], SILENT, { env: temp.env(), homedir: temp.home });

    expect(existsSync(marker)).toBe(false);
  });

  /**
   * `<TOPOS_HOME>/plugins/` 不再参与发现（design §23.2）。判据落在盘上：安装来源一旦
   * 接回来，staging 会先把候选物化进 `<home>/plugins.objects/`，与候选是否合法无关。
   */
  it('插件运行时不读 <home>/plugins/，不物化安装候选', async () => {
    const temp = home();
    plantExecutableKernelSentinel(temp.home);

    await runCli(['--help'], SILENT, { env: temp.env(), homedir: temp.home });

    expect(existsSync(path.join(temp.home, 'plugins.objects'))).toBe(false);
  });

  it('top-level 插件命令入口不 import 旧包', async () => {
    const temp = home();
    const marker = plantExecutableKernelSentinel(temp.home);
    const catalogRoot = await stageSyntheticPluginCatalog(temp.home, [
      {
        id: '@fixture/top-level',
        key: 'top-level',
        declares: {
          cliCommands: [{ id: 'fixture-top', title: 'Fixture', description: 'Fixture.' }],
        },
        source:
          "export function activate(registrar) { registrar.register('cli-command', 'fixture-top', { execute() { return 0; } }); }\n",
      },
    ]);

    await runCli(['fixture-top'], SILENT, {
      env: temp.env({ TOPOS_PLUGIN_CATALOG_ROOT: catalogRoot }),
      homedir: temp.home,
    });

    expect(existsSync(marker)).toBe(false);
  });

  it('一次性 run 入口不 import 旧包', async () => {
    const temp = home();
    const marker = plantExecutableKernelSentinel(temp.home);

    await runCli(['run', '执行任务'], SILENT, {
      env: temp.env(),
      homedir: temp.home,
      connect: createInProcessConnector({
        modelTransport: fakeModel([saysTurn('好')]),
      }),
    });

    expect(existsSync(marker)).toBe(false);
  });

  it('REPL 入口不 import 旧包', async () => {
    const temp = home();
    const marker = plantExecutableKernelSentinel(temp.home);
    const session = await openReplSession({
      env: temp.env(),
      homedir: temp.home,
      modelTransport: fakeModel([saysTurn('好')]),
    });
    try {
      await runReplLoop({
        io: SILENT,
        session,
        readLine: (() => {
          const lines = ['执行任务'];
          return async () => lines.shift();
        })(),
      });
    } finally {
      await session.dispose();
    }

    expect(existsSync(marker)).toBe(false);
  });
});
