/** CLI 只验证官方贡献接进真实运行；派生运行继承边界由对应插件持有。 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { defaultWritableRootsFor } from '@topos/core/deploy';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function home(extra: Readonly<Record<string, string>> = {}): {
  readonly made: TempHome;
  readonly env: Readonly<Record<string, string>>;
} {
  const made = makeHome();
  homes.push(made);
  return { made, env: made.env(extra) };
}

/** 跑完一轮 CLI 之后，那个工作区的沙箱根。 */
async function workspaceRootOf(
  made: TempHome,
  env: Readonly<Record<string, string>>,
): Promise<string> {
  const workspace = await openWorkspace(openProcess({ home: made.home, env }), {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: false,
  });
  return workspace.scope.root;
}

describe('真跑一轮命令行，落点就被建出来了', () => {
  it('一轮普通对话之后，工作区里 out 与 drafts 都在', async () => {
    const { made, env } = home();
    const model = fakeModel([saysTurn('好')]);

    await runCli(['run', '干点活', '--session', 'sess-roots'], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
    });

    const root = await workspaceRootOf(made, env);
    expect(fs.existsSync(path.join(root, 'out'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'drafts'))).toBe(true);
  });

  it('派生能力关闭不影响交付插件自己的受控落点', async () => {
    const { made, env } = home({ ['TOPOS_SUBAGENT']: '0' });
    const model = fakeModel([saysTurn('好')]);

    await runCli(['run', '干点活', '--session', 'sess-noroots'], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
    });

    const root = await workspaceRootOf(made, env);
    expect(fs.existsSync(path.join(root, 'out'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'drafts'))).toBe(true);
  });

  /**
   * 第 2 部分是**这台机器上的缺省**（非 Windows 上是 `$HOME`），不是父运行那一份。
   * 少了它就是那个 `EPERM`；靠继承拿它则会把宿主可能放宽过的那份一并带下去。
   */
  it('这台机器的缺省可写根算得出来——两个宿主在这件事上必须是同一个答案', () => {
    const defaults = defaultWritableRootsFor({
      platform: process.platform,
      homedir: '/tmp/topos-probe-home',
    });

    expect(defaults).toEqual(process.platform === 'win32' ? [] : ['/tmp/topos-probe-home']);
  });
});
