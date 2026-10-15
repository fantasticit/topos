/**
 * tasks §5：后台作业的四件事——**起得来、数得清、杀得掉、死了有交代**。
 *
 * 用**真子进程**：替身能证明的只是"我们记得调用了某个方法"，而这里被测的性质恰恰是
 * "操作系统层面那个进程真的没了"、"崩了之后工作项真的有交代"。运行器替身只在
 * 一处用到——模拟运行器**自己**炸掉（那不是任何真命令能造出来的形态）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createNodeProcessRunner } from '@core/node/process-runner';
import { createLocalBlobStore } from '@core/store';
import { createJobManager, type JobManager, type JobOutcome } from '@/job';
import type { WorkItem } from '@/types';

import { mkdtempSync, realpathSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const roots: string[] = [];
let manager: JobManager | undefined;

afterEach(() => {
  manager?.cancelAll();
  manager = undefined;
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function jobItem(id: string, command: string): WorkItem {
  return {
    id,
    title: `作业 ${id}`,
    status: 'in_progress',
    scope: 'session',
    assignee: { kind: 'job', command },
    origin: { kind: 'model' },
    lifecycleId: 'life-1',
    attempt: 1,
  };
}

interface Harness {
  readonly manager: JobManager;
  readonly outcomes: JobOutcome[];
  readonly attempts: WorkItem[];
}

function makeManager(options: { outputLimit?: number } = {}): Harness {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-job-')));
  roots.push(root);
  const outcomes: JobOutcome[] = [];
  const attempts: WorkItem[] = [];
  const created = createJobManager({
    shell: ['/bin/sh', '-c'],
    runner: createNodeProcessRunner(),
    blobs: createLocalBlobStore({ root: path.join(root, 'blobs') }),
    cwd: root,
    // 只给 PATH：本端口不与宿主环境合并，凭证不进后台进程。
    env: { PATH: process.env.PATH ?? '' },
    timeoutMs: 20_000,
    ...(options.outputLimit === undefined ? {} : { outputLimit: options.outputLimit }),
    onFinished: (outcome, attempt) => {
      outcomes.push(outcome);
      attempts.push(attempt);
    },
  });
  manager = created;
  return { manager: created, outcomes, attempts };
}

/** 等到收场回调到手为止。轮询而不是定时：定时器写出来的用例在慢机器上会假红。 */
async function waitForOutcome(outcomes: readonly JobOutcome[], timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (outcomes.length === 0) {
    if (Date.now() > deadline) {
      throw new Error('等作业收场超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('后台作业：起得来、数得清', () => {
  it('起作业立刻返回，不等它跑完——否则"后台"二字不成立', async () => {
    const harness = makeManager();
    const started = Date.now();

    harness.manager.start(jobItem('w1', `${process.execPath} -e "setTimeout(()=>{},1500)"`));

    // 起的动作本身必须是瞬时的。
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(harness.manager.list().map((job) => job.workId)).toEqual(['w1']);
    harness.manager.cancelAll();
  });

  it('跑完之后从枚举里消失，且带回退出码', async () => {
    const harness = makeManager();
    const attempt = jobItem('w1', `${process.execPath} -e "process.stdout.write('done')"`);

    harness.manager.start(attempt);
    await waitForOutcome(harness.outcomes);

    expect(harness.outcomes[0]?.status).toBe('done');
    expect(harness.outcomes[0]?.exitCode).toBe(0);
    expect(harness.outcomes[0]?.output).toContain('done');
    expect(harness.attempts).toEqual([attempt]);
    expect(harness.manager.list()).toEqual([]);
  });

  it('同一个工作项不许起两次——两个进程争同一条结局是竞态', () => {
    const harness = makeManager();
    const item = jobItem('w1', `${process.execPath} -e "setTimeout(()=>{},1500)"`);

    harness.manager.start(item);

    expect(() => harness.manager.start(item)).toThrow(/已经有一个作业/);
    harness.manager.cancelAll();
  });

  it('活跃判据同时匹配工作项标识、运行时持有者与完整作业指派', () => {
    const harness = makeManager();
    const running = jobItem('w1', `${process.execPath} -e "setTimeout(()=>{},1500)"`);
    harness.manager.start(running);

    expect(harness.manager.isRunning(running)).toBe(true);
    expect(
      harness.manager.isRunning(jobItem('w1', `${process.execPath} -e "process.exit()"`)),
    ).toBe(false);
    expect(harness.manager.isRunning({ ...running, lifecycleId: 'life-2' })).toBe(false);
    expect(harness.manager.isRunning({ ...running, attempt: (running.attempt ?? 0) + 1 })).toBe(
      false,
    );
    harness.manager.cancelAll();
  });
});

describe('后台作业：杀得掉', () => {
  it('取消之后进程真的结束了，且结局记的是"已取消"而不是"失败"', async () => {
    const harness = makeManager();
    const item = jobItem('w1', `${process.execPath} -e "setTimeout(()=>{},30000)"`);
    harness.manager.start(item);

    expect(harness.manager.cancel(item)).toBe(true);
    await waitForOutcome(harness.outcomes);

    // 被叫停不是一次失败：记成失败会让重试策略、失败预算与人的判断全建在假事实上。
    expect(harness.outcomes[0]?.status).toBe('cancelled');
    expect(harness.outcomes[0]?.reason).toBe('已取消');
    expect(harness.manager.list()).toEqual([]);
  }, 20_000);

  it('取消一个没在跑的作业如实返回 false，不抛异常', () => {
    const harness = makeManager();

    expect(harness.manager.cancel(jobItem('不存在', 'true'))).toBe(false);
  });

  it('同标识的伪指派或伪持有者不能取消在飞的旧作业', async () => {
    const harness = makeManager();
    const running = jobItem('w1', `${process.execPath} -e "setTimeout(()=>{},30000)"`);
    harness.manager.start(running);

    expect(harness.manager.cancel(jobItem('w1', 'printf forged'))).toBe(false);
    expect(harness.manager.cancel({ ...running, lifecycleId: 'life-2' })).toBe(false);
    expect(harness.manager.cancel({ ...running, attempt: (running.attempt ?? 0) + 1 })).toBe(false);
    expect(harness.manager.isRunning(running)).toBe(true);
    expect(harness.manager.cancel(running)).toBe(true);
    await waitForOutcome(harness.outcomes);

    expect(harness.outcomes[0]?.status).toBe('cancelled');
  });
});

describe('后台作业：死了有交代', () => {
  it('非零退出记为失败并带原因，不留下永远进行中的项', async () => {
    const harness = makeManager();

    harness.manager.start(jobItem('w1', `${process.execPath} -e "process.exit(3)"`));
    await waitForOutcome(harness.outcomes);

    expect(harness.outcomes[0]?.status).toBe('failed');
    expect(harness.outcomes[0]?.exitCode).toBe(3);
    expect(harness.outcomes[0]?.reason).toContain('3');
    expect(harness.manager.list()).toEqual([]);
  });

  it('命令根本起不来时同样有交代——僵尸正是从"没人给交代"来的', async () => {
    const harness = makeManager();

    harness.manager.start(jobItem('w1', '/definitely/not/a/program --x'));
    await waitForOutcome(harness.outcomes);

    expect(harness.outcomes[0]?.status).toBe('failed');
    expect(harness.manager.list()).toEqual([]);
  });

  it('运行器自身抛异常时也收得住，工作项不会停在进行中', async () => {
    const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-job-')));
    roots.push(root);
    const outcomes: JobOutcome[] = [];
    const broken = createJobManager({
      shell: ['/bin/sh', '-c'],
      // 这是唯一用替身的地方：真命令造不出"运行器自己炸了"这种形态。
      runner: {
        run: () => Promise.reject(new Error('运行器爆炸')),
      },
      blobs: createLocalBlobStore({ root: path.join(root, 'blobs') }),
      cwd: root,
      env: {},
      onFinished: (outcome) => {
        outcomes.push(outcome);
      },
    });
    manager = broken;

    broken.start(jobItem('w1', 'whatever'));
    await waitForOutcome(outcomes);

    expect(outcomes[0]?.status).toBe('failed');
    expect(outcomes[0]?.reason).toContain('运行器爆炸');
    expect(broken.list()).toEqual([]);
  });
});

describe('后台作业：输出走溢出路径', () => {
  it('超阈输出只留预览与定位符，不把整坨灌进上下文', async () => {
    const harness = makeManager({ outputLimit: 200 });

    harness.manager.start(
      jobItem('w1', `${process.execPath} -e "process.stdout.write('x'.repeat(5000))"`),
    );
    await waitForOutcome(harness.outcomes);

    expect(harness.outcomes[0]?.output.length).toBeLessThan(5_000);
    expect(harness.outcomes[0]?.locator).toBeDefined();
  });
});
