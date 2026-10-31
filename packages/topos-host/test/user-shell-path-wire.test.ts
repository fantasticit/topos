/**
 * **回填这条线真的接在产线入口上。**
 *
 * `startShellPathHydration` 的唯一调用方是 `startFromArgv`，那一层只有真进程走得到。这里
 * 让 `SHELL` 指向一个挂住的假壳：它被拉起来说明接线在，后台服务退出后它没了说明
 * `exit` 上那一下真的收走了独立进程组，而不只是把 `AbortSignal` 置位。
 */
import { type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { isProcessAlive } from '@/process-alive.js';

import { reapDaemonFixture, spawnDaemonFixture } from './daemon-fixture-process.js';
import { tempHome } from './support.js';

const started: { child: ChildProcess; home: string }[] = [];

afterEach(() => {
  for (const one of started.splice(0)) {
    reapDaemonFixture(one.child, one.home);
  }
});

async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const begun = Date.now();
  while (!ready()) {
    if (Date.now() - begun > 60_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

describe.skipIf(process.platform === 'win32')('后台服务与用户 shell', () => {
  it('就绪后拉起用户 shell，退出时把卡在启动文件里的它收走', async () => {
    const home = await tempHome();
    const pidFile = path.join(home, 'shell.pid');
    const shell = path.join(home, 'fake-shell');
    writeFileSync(shell, `#!/bin/sh\necho $$ > "${pidFile}"\nexec /bin/sleep 120\n`, {
      mode: 0o755,
    });
    const child = spawnDaemonFixture(home, 'pipe', [], { ...process.env, SHELL: shell });
    started.push({ child, home });

    await waitFor('假壳被拉起', () => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    expect(isProcessAlive(pid)).toBe(true);

    child.stdin?.write('shutdown\n');
    await waitFor('后台服务退出', () => child.exitCode !== null);
    await waitFor('假壳被收走', () => !isProcessAlive(pid));
  }, 120_000);

  it('取回的 PATH 写进后台服务自己的 process.env', async () => {
    const home = await tempHome();
    const shell = path.join(home, 'fake-shell');
    writeFileSync(shell, `#!/bin/sh\nPATH="/from/user/rc:$PATH" exec /bin/sh -c "$2"\n`, {
      mode: 0o755,
    });
    const child = spawnDaemonFixture(home, 'pipe', ['report-path', '/from/user/rc'], {
      ...process.env,
      SHELL: shell,
    });
    started.push({ child, home });

    const report = path.join(home, 'hydrated-path');
    await waitFor('回填写进 process.env', () => existsSync(report));
    expect(readFileSync(report, 'utf8').split(':')).toContain('/from/user/rc');
  }, 120_000);
});
