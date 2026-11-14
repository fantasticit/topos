// Cucumber 通过动态 this 提供每个场景独立的 World。
/* eslint-disable prefer-arrow-callback */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { After, Given, Then, When } from '@cucumber/cucumber';
import { EXIT_CODES, runCli } from '@topos/cli';
import { removeRoot, tempRoot } from '../support/host.ts';
import { installFixturePlugin } from '../support/plugin.ts';

interface World {
  cliRoot?: string;
  result?: Awaited<ReturnType<typeof invoke>>;
}

async function invoke(root: string, argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const env = {
    TOPOS_HOME: path.join(root, 'home'),
    TOPOS_PLUGIN_CATALOG_ROOT: path.join(root, 'catalog'),
    TOPOS_USER: 'local',
  };
  const code = await runCli(
    argv,
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    {
      env,
      homedir: root,
    },
  );
  return { code, out, err };
}

After(async function (this: World) {
  if (this.cliRoot) {
    await removeRoot(this.cliRoot);
  }
});

Given('发行目录安装了一个声明命令的插件', async function (this: World) {
  this.cliRoot = await tempRoot();
  await installFixturePlugin(this.cliRoot);
});

Given('发行目录没有安装插件', async function (this: World) {
  this.cliRoot = await tempRoot();
  const catalog = path.join(this.cliRoot, 'catalog');
  await mkdir(catalog);
  await writeFile(
    path.join(catalog, 'plugin-catalog.json'),
    JSON.stringify({
      version: 1,
      profile: 'cli',
      entries: [],
    }),
  );
});

When('用户在 CLI 调用插件命令', async function (this: World) {
  assert.ok(this.cliRoot);
  this.result = await invoke(this.cliRoot, ['hello', 'one', 'two']);
});

Then('CLI 返回插件的结果与退出码', function (this: World) {
  assert.deepEqual(this.result, { code: 9, out: ['local:one,two'], err: [] });
});

Then('CLI 拒绝未知命令且版本命令仍成功', async function (this: World) {
  assert.ok(this.cliRoot);
  assert.equal(this.result?.code, EXIT_CODES.USAGE);
  assert.equal((await invoke(this.cliRoot, ['--version'])).code, EXIT_CODES.OK);
});
