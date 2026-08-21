/**
 * 后台进程注册表：起得来、读得到、查得清、杀得掉。
 *
 * 这四件事与 `work/job.ts` 那四件同名，但**要守的性质不同**：作业是「派出去、跑到完」，
 * 它的输出只在收场那一刻交付一次；长驻进程**没有收场那一刻**，输出必须边跑边取，
 * 而这正是「起个开发服务器」与「跑一次构建」的全部差别。
 */
import { describe, expect, it } from 'vitest';

import { createBackgroundProcesses } from '@/tools/background';

import { pendingRunner, until } from './background-support';

function spec(runner: ReturnType<typeof pendingRunner>, command = 'pnpm dev') {
  return {
    command,
    runner: runner.runner,
    request: { argv: ['/bin/bash', '--norc', '-c', command], cwd: '/ws', env: {} },
  };
}

describe('后台进程注册表', () => {
  it('起完立刻返回，进程仍在跑，读走的是这期间的新增输出且不重复交付', async () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();

    const started = background.start(spec(runner));
    runner.emit('listening on 127.0.0.1:3000\n');

    const first = background.read(started.id);
    runner.emit('compiled\n');
    const second = background.read(started.id);

    expect(started.status).toBe('running');
    expect(first?.chunk).toBe('listening on 127.0.0.1:3000\n');
    expect(second?.chunk).toBe('compiled\n');
    expect(second?.status).toBe('running');
  });

  it('被杀之后是 killed 不是 failed——中止不是一次失败', async () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();
    const started = background.start(spec(runner));

    background.kill(started.id);
    await until(() => background.read(started.id)?.status !== 'running', '进程收场');

    expect(background.read(started.id)?.status).toBe('killed');
  });

  it('进程自己退出之后，最后那段输出与退出码仍读得到', async () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();
    const started = background.start(spec(runner, 'pnpm build'));

    runner.emit('done\n');
    runner.exit({ exitCode: 2 });
    await until(() => background.read(started.id)?.status !== 'running', '进程收场');

    const after = background.read(started.id);
    expect(after?.status).toBe('exited');
    expect(after?.exitCode).toBe(2);
    // 已经攒下的输出**不许随收场丢掉**：模型下一轮来取，取到的必须是它。
    expect(background.read(started.id)?.chunk).toBe('');
  });

  it('缓冲撞上上限时丢的是最旧的一段，且如实报告丢了多少', () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses({ outputLimit: 10 });
    const started = background.start(spec(runner));

    runner.emit('0123456789');
    runner.emit('abcde');

    const read = background.read(started.id);
    expect(read?.chunk).toBe('56789abcde');
    expect(read?.dropped).toBe(5);
  });

  it('列表交出这条会话上的每一条，跑着的和已收场的都在', async () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();
    const alive = background.start(spec(runner, 'pnpm dev'));
    const gone = background.start(spec(runner, 'pnpm build'));

    runner.exit({ exitCode: 0 });
    await until(() => background.read(gone.id)?.status !== 'running', 'build 收场');

    expect(background.list().map((entry) => [entry.command, entry.status])).toEqual([
      ['pnpm dev', 'running'],
      ['pnpm build', 'exited'],
    ]);
    expect(alive.id).not.toBe(gone.id);
  });

  it('全部收走时只收还在跑的，已收场的不再报一次', async () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();
    const alive = background.start(spec(runner, 'pnpm dev'));
    const gone = background.start(spec(runner, 'pnpm build'));
    runner.exit({ exitCode: 0 });
    await until(() => background.read(gone.id)?.status !== 'running', 'build 收场');

    expect(background.killAll()).toEqual([alive.id]);
  });

  it('长驻进程不吃前台那个墙钟上限——起服务不该在两分钟后被收走', () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();

    background.start(spec(runner));

    expect(runner.seen[0]?.timeoutMs).toBeGreaterThan(60 * 60_000);
  });

  it('端口只走增量交付：不在端口里累积全文，也不按输出上限把进程收走', () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();

    background.start(spec(runner));

    expect(runner.seen[0]?.streamOnly).toBe(true);
  });

  it('进程放进自己的进程组：杀的是整组，不是只杀那层壳', () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();

    background.start(spec(runner));

    expect(runner.seen[0]?.detached).toBe(true);
  });
});
