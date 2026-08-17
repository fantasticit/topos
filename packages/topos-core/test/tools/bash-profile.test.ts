/**
 * tasks 5.4：**`Bash` 不加载登录 profile。**
 *
 * 断言 argv 里没有 `-l` 只是在测实现——换一种加载 profile 的写法（`--login`、
 * `BASH_ENV`）照样能过。这里改用一条**行为**证据：在 HOME 里放一份会覆盖环境变量的
 * `.bash_profile`，看它到底生不生效。
 *
 * 对照组同样必要：先用登录 shell 跑一遍，确认这份 profile **确实会**改掉变量。
 * 少了对照，一个「profile 根本没被写对」的空测试同样是绿的。
 *
 * 被测的一侧**刻意不传 `shell`**，走工具的缺省值：显式传 `['/bin/bash','-c']`
 * 只能证明「这条 argv 不读 profile」，证明不了工具缺省用的就是它。缺省改成
 * `/bin/zsh -c`（zsh 即便 `-c` 也读 `.zshenv`）这类形态，只有走缺省的用例才会红。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createNodeProcessRunner } from '@/node/process-runner';
import { createBashTool } from '@/tools';

import { makeFixture, recordingSandbox, type Fixture } from './support';

const SHELL = '/bin/bash';
const PROBE = 'TOPOS_PROFILE_PROBE';
const COMMAND = `printf %s "$${PROBE}"`;

let fixture: Fixture;
let home = '';

const runner = createNodeProcessRunner();

beforeAll(() => {
  fixture = makeFixture('profile');
  home = path.join(fixture.base, 'home');
  fs.mkdirSync(home, { recursive: true });
  // 登录 shell 会读它；非登录 shell 不会。两者的差别正是本节要钉住的。
  for (const name of ['.bash_profile', '.profile']) {
    fs.writeFileSync(path.join(home, name), `export ${PROBE}=from-profile\n`);
  }
});

afterAll(() => {
  fixture.cleanup();
});

/** 沙箱替身在这里必须是**透传**：本节验的是 shell 的启动方式，不是包装。 */
function passthroughSandbox(): ReturnType<typeof recordingSandbox> {
  const sandbox = recordingSandbox();
  return {
    calls: sandbox.calls,
    confine(argv, policy) {
      sandbox.calls.push({ argv, policy });
      return {
        argv,
        backend: 'passthrough',
        denialSignatures: [],
        enforcement: 'full',
        runnerFailureRules: [],
      };
    },
  };
}

describe('Bash 不加载登录 profile', () => {
  it('对照组：登录 shell 确实会被这份 profile 覆盖掉环境变量', async () => {
    const observed = await runner.run({
      argv: [SHELL, '-lc', COMMAND],
      cwd: fixture.root,
      env: { HOME: home, PATH: '/usr/bin:/bin', [PROBE]: 'inherited' },
      timeoutMs: 10_000,
    });

    expect(observed.stdout).toBe('from-profile');
  });

  it('工具启动的 shell 不读 profile，调用方给的环境变量原样保留', async () => {
    const tool = createBashTool({
      env: { HOME: home, PATH: '/usr/bin:/bin', [PROBE]: 'inherited' },
      requiredEnforcement: 'full',
      runner,
      sandbox: passthroughSandbox(),
    });

    const result = await tool.execute({ command: COMMAND }, fixture.ctx);

    expect(result.exitCode).toBe(0);
    expect(result.output).toContain('inherited');
    expect(result.output).not.toContain('from-profile');
  });

  /**
   * **`.bashrc` 是第三条路，而且它是唯一一条在本机真的漏过的。**
   *
   * 非交互 shell 本不该读 `.bashrc`——除非 bash 认为自己是被 rshd / sshd 启动的。
   * 它的判据是 `isnetconn(0)`：**标准输入是不是一个 socket**。而 Node 在 macOS 上
   * 给子进程的 stdio 管道正是 socketpair（`ls -l /dev/fd/0` 显示 `srw-rw-rw-`），
   * 于是 agent 起的每一条命令都会去读部署方的 `.bashrc`。
   *
   * 实测证据：一次普通的 `echo hi` 在 stderr 里带回来
   * `/Users/…/.bashrc: line 8: /.cargo/env: No such file or directory`——
   * 那是开发者自己的 rc 文件在 agent 的进程里执行，而环境表是空的（`$HOME` 未设）。
   * 剔除 `BASH_ENV` / `ENV` 挡不住这一条，只有 `--norc` 能。
   */
  it('`.bashrc` 也不读——Node 的 stdio 是 socket，bash 会当成远程调用', async () => {
    fs.writeFileSync(path.join(home, '.bashrc'), `export ${PROBE}=from-bashrc\n`);
    const tool = createBashTool({
      env: { HOME: home, PATH: '/usr/bin:/bin', [PROBE]: 'inherited' },
      requiredEnforcement: 'full',
      runner,
      sandbox: passthroughSandbox(),
    });

    const result = await tool.execute({ command: COMMAND }, fixture.ctx);

    expect(result.output).toContain('inherited');
    expect(result.output).not.toContain('from-bashrc');
  });

  it('BASH_ENV 这条非交互 shell 的后门同样无效', async () => {
    const script = path.join(fixture.base, 'bash-env.sh');
    fs.writeFileSync(script, `export ${PROBE}=from-bash-env\n`);
    const tool = createBashTool({
      env: { BASH_ENV: script, HOME: home, PATH: '/usr/bin:/bin', [PROBE]: 'inherited' },
      requiredEnforcement: 'full',
      runner,
      sandbox: passthroughSandbox(),
    });

    const result = await tool.execute({ command: COMMAND }, fixture.ctx);

    expect(result.output).toContain('inherited');
    expect(result.output).not.toContain('from-bash-env');
  });
});
