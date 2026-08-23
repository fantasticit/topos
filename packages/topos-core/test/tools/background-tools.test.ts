/**
 * 长驻进程的两个配套工具：读输出 / 收走。
 *
 * 为什么只有两个而不是三个（第三个本该是"列出来"）：一条工具描述每次请求都进上下文，
 * 而"现在有哪些"与"那一条怎么样了"本来就是同一个问题的两种粒度。因此 `BackgroundOutput`
 * 的 `id` 是**可选**的——不给就是那张清单。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Tool } from '@/tools';
import { createBackgroundProcesses } from '@/tools/background';
import { createBackgroundTools } from '@/tools/background-tools';

import { pendingRunner, until } from './background-support';
import { makeFixture, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('background-tools');
});

afterEach(() => {
  fixture.cleanup();
});

function toolNamed(tools: readonly Tool[], name: string): Tool {
  const found = tools.find((tool) => tool.name === name);
  if (found === undefined) {
    throw new Error(`没有名为 ${name} 的工具，装出来的是：${tools.map((t) => t.name).join(', ')}`);
  }
  return found;
}

function harness() {
  const runner = pendingRunner();
  const background = createBackgroundProcesses();
  const tools = createBackgroundTools(background);
  const start = (command: string) =>
    background.start({
      command,
      runner: runner.runner,
      request: { argv: ['/bin/bash', '--norc', '-c', command], cwd: '/ws', env: {} },
    });
  return {
    runner,
    background,
    output: toolNamed(tools, 'BackgroundOutput'),
    kill: toolNamed(tools, 'BackgroundKill'),
    start,
  };
}

describe('读一条长驻进程的输出', () => {
  it('交出的是自上次以来的新增，而不是从头再来一遍', async () => {
    const { runner, output, start } = harness();
    const started = start('pnpm dev');

    runner.emit('listening on 127.0.0.1:3000\n');
    const first = await output.execute({ id: started.id }, fixture.ctx);
    runner.emit('rebuilt\n');
    const second = await output.execute({ id: started.id }, fixture.ctx);

    expect(first.output).toContain('listening on 127.0.0.1:3000');
    expect(second.output).toContain('rebuilt');
    expect(second.output).not.toContain('listening on');
  });

  it('说得出它现在是死是活：跑着的和退出的不是同一句话', async () => {
    const { runner, background, output, start } = harness();
    const started = start('pnpm build');
    const running = await output.execute({ id: started.id }, fixture.ctx);

    runner.exit({ exitCode: 3 });
    // 用 `list` 而不是 `read` 等它落地：后者会把输出取走，那正是下一句要断言的东西。
    await until(() => background.list()[0]?.status !== 'running', '进程落终态');
    const settled = await output.execute({ id: started.id }, fixture.ctx);

    expect(running.output).toContain('运行中');
    expect(settled.exitCode).toBe(3);
  });

  it('不给 id 就是这条会话上的清单，跑着的和已收场的都列出来', async () => {
    const { runner, output, start } = harness();
    start('pnpm dev');
    const done = start('pnpm build');
    runner.exit({ exitCode: 0 });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    const listed = await output.execute({}, fixture.ctx);

    expect(listed.output).toContain('pnpm dev');
    expect(listed.output).toContain(done.id);
  });

  it('给了一个不存在的 id 要说得出口，而不是回一段空输出', async () => {
    const { output } = harness();

    const missing = await output.execute({ id: 'bg_404' }, fixture.ctx);

    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('invalid-input');
  });

  it('缓冲丢过东西时如实说，不许让模型把半截日志当成全部', async () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses({ outputLimit: 8 });
    const output = toolNamed(createBackgroundTools(background), 'BackgroundOutput');
    const started = background.start({
      command: 'pnpm dev',
      runner: runner.runner,
      request: { argv: ['/bin/bash', '-c', 'pnpm dev'], cwd: '/ws', env: {} },
    });

    runner.emit('0123456789abc');
    const read = await output.execute({ id: started.id }, fixture.ctx);

    // 十三个字符进去、八个留下：丢掉的那五个必须在正文里报出来。
    expect(read.output).toContain('5');
    expect(read.output).toContain('56789abc');
  });
});

describe('收走一条长驻进程', () => {
  it('掐完状态是"已收走"，而且真的对进程发了中止', async () => {
    const { runner, kill, background, start } = harness();
    const started = start('pnpm dev');

    const result = await kill.execute({ id: started.id }, fixture.ctx);
    await until(() => background.read(started.id)?.status === 'killed', '进程落终态');

    expect(result.ok).toBe(true);
    expect(runner.seen[0]?.signal?.aborted).toBe(true);
  });

  it('掐一个不存在的 id 要说得出口', async () => {
    const { kill } = harness();

    const result = await kill.execute({ id: 'bg_404' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
  });
});
