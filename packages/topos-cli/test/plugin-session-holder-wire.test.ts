/**
 * 会话归属在命令行这一侧穿过真实目录：插件命令经通用会话宿主跑一轮时，会话归属记在
 * 命令所属插件名下；之后 `topos run --session` 续用它被拒（插件在场指向插件命令，
 * 换一份不含该插件的目录——等同停用或另一台机器——给「已停用」提示），都不碰主模型。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginPackageDigest } from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';
import {
  SESSION_HOLDER_PRESENT_MESSAGE,
  sessionHolderRefusalLine,
} from '@/commands/session-holder.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const PLUGIN_ID = '@fixture/held-session';

async function stageCatalog(root: string): Promise<{ withPlugin: string; empty: string }> {
  const packageRoot = path.join(root, 'catalog', 'packages', 'fixture');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  const declares = {
    tools: [],
    prompts: [],
    controls: [],
    surfaces: [],
    appActions: [],
    cliCommands: [{ id: 'held', title: '会话夹具', description: '验证会话归属。' }],
    events: [],
    interceptors: [],
    backgroundServices: [],
    providedSlots: [],
    consumedSlots: [],
  };
  const capability = {
    key: 'held-session',
    title: '会话归属夹具',
    description: '验证插件会话的归属事实。',
    defaultEnabled: true,
    dependencies: [],
    requires: [],
    modelSlots: [],
  };
  await writeFile(
    path.join(packageRoot, 'package.json'),
    JSON.stringify({
      name: PLUGIN_ID,
      version: '1.0.0',
      type: 'module',
      toposPlugin: { protocol: '1.2', runtime: { entry: 'dist/plugin.js' }, capability, declares },
    }),
  );
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    `export default { activate(registrar) {
      registrar.register('cli-command', 'held', {
        execute(context) {
          return context.sessionHost.execute({
            prompt: '一轮', json: true, interactive: false, maxTurns: undefined,
            sessionId: 'held-session',
            openSession: async () => ({
              sessionId: 'held-session', workspaceId: context.workspaceId, modelName: 'fixture',
              ledger: { runsOpened: 0, runsReleased: 0, sessionsOpened: 1, workspacesOpened: 1 },
              async beginTurn() {
                return { status: 'ok', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
                  cacheWriteTokens: 0, turns: 0, wallMs: 0 } };
              },
              renew: () => 'held-session', useModel() {}, listWorkspaces: async () => [],
              async useWorkspace() {}, dispose() {},
            }),
          });
        }
      });
    }};\n`,
  );
  const manifest = {
    id: PLUGIN_ID,
    version: '1.0.0',
    protocol: { major: 1, minor: 2 },
    runtime: { entry: 'dist/plugin.js' },
    capability,
    declares,
  };
  const entry = {
    manifest,
    packageRoot: 'packages/fixture',
    digest: await pluginPackageDigest(packageRoot),
    pluginKey: `p_${Buffer.from(PLUGIN_ID).toString('base64url')}`,
    policy: { trusted: true, removable: true, nativeCapabilities: [] },
    dependencyClosure: [],
  };
  const catalogOf = (entries: readonly unknown[]) =>
    JSON.stringify({ version: 1, profile: 'cli', entries });
  await writeFile(path.join(root, 'catalog', 'plugin-catalog.json'), catalogOf([entry]));
  const empty = path.join(root, 'empty-catalog');
  await mkdir(empty, { recursive: true });
  await writeFile(path.join(empty, 'plugin-catalog.json'), catalogOf([]));
  return { withPlugin: path.join(root, 'catalog'), empty };
}

describe('命令行的会话归属', () => {
  it('插件会话记下归属；topos run 续用它被拒，插件缺席时给通用的「已停用」提示', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-held-session-cli-'));
    roots.push(root);
    const catalogs = await stageCatalog(root);
    const home = path.join(root, 'home');
    const env = (catalog: string) => ({ TOPOS_HOME: home, TOPOS_PLUGIN_CATALOG_ROOT: catalog });
    const io = () => {
      const err: string[] = [];
      return { err, io: { out() {}, err: (line: string) => err.push(line) } };
    };

    const owned = io();
    expect(await runCli(['held'], owned.io, { env: env(catalogs.withPlugin) })).toBe(0);

    const present = io();
    expect(
      await runCli(['run', '继续', '--session', 'held-session'], present.io, {
        env: env(catalogs.withPlugin),
      }),
    ).toBe(2);
    expect(present.err).toEqual([SESSION_HOLDER_PRESENT_MESSAGE]);

    const absent = io();
    expect(
      await runCli(['run', '继续', '--session', 'held-session'], absent.io, {
        env: env(catalogs.empty),
      }),
    ).toBe(2);
    // 换成不含该插件的目录：按「不在目录」那一档说，且不回落到插件标识。
    expect(absent.err).toEqual([sessionHolderRefusalLine({ kind: 'absent' })]);

    // 未归属的会话不受影响：照常进入主模型那条路（此处没配模型，报的是配置错误而不是归属）。
    const plain = io();
    await runCli(['run', '继续', '--session', 'plain-session'], plain.io, {
      env: env(catalogs.empty),
    });
    expect(plain.err).not.toContain(sessionHolderRefusalLine({ kind: 'absent' }));
  });
});
