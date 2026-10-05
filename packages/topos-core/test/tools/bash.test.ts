/**
 * tasks 5.4 / 5.5：`Bash` 的沙箱接入、退出码回传、超时与截断。
 *
 * 「不加载登录 profile」用真进程另行证明，见 `bash-profile.test.ts`——
 * 断言 argv 里没有 `-l` 只是在测实现，证明不了 profile 真的没生效。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBashTool } from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('bash');
});

afterEach(() => {
  fixture.cleanup();
});

describe('Bash 经沙箱接缝包装后启动', () => {
  it('启动的是包装后的 argv，而不是原命令行', async () => {
    const sandbox = recordingSandbox();
    const runner = scriptedRunner({ stdout: 'ok\n' });
    const tool = createBashTool({ requiredEnforcement: 'full', runner: runner.runner, sandbox });

    await tool.execute({ command: 'echo ok' }, fixture.ctx);

    expect(sandbox.calls).toHaveLength(1);
    expect(runner.requests[0]?.argv[0]).toBe('/usr/bin/stub-confine');
    expect(runner.requests[0]?.argv).toContain('echo ok');
  });

  it('本次执行的策略随调用带给接缝，不是接缝上的固定值', async () => {
    const sandbox = recordingSandbox();
    const runner = scriptedRunner();
    const tool = createBashTool({ requiredEnforcement: 'full', runner: runner.runner, sandbox });

    await tool.execute({ command: 'true' }, fixture.ctx);

    expect(sandbox.calls[0]?.policy.workspaceRoot).toBe(fixture.root);
    expect(sandbox.calls[0]?.policy.mode).toBe('workspace-write');
  });

  it('派生落点在装配后被替换成逃逸软链时，最终 confine 不授权它且保留普通额外根', async () => {
    const landing = path.join(fixture.root, 'out');
    const outside = path.join(fixture.base, 'outside');
    const ordinary = path.join(fixture.base, 'cache');
    fs.mkdirSync(landing);
    fs.mkdirSync(outside);
    fs.mkdirSync(ordinary);
    const context = {
      ...fixture.ctx,
      policy: {
        ...fixture.ctx.policy,
        extraWritableRoots: [landing, ordinary],
        workspaceConstrainedWritableRoots: [landing],
        workspaceConstrainedRootIdentity: fixture.root,
      },
    };
    fs.rmSync(landing, { recursive: true });
    fs.symlinkSync(outside, landing, 'dir');
    const sandbox = recordingSandbox();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: scriptedRunner().runner,
      sandbox,
    });

    await tool.execute({ command: 'true' }, context);

    expect(sandbox.calls[0]?.policy.extraWritableRoots).toEqual([ordinary]);
    expect(sandbox.calls[0]?.policy.workspaceConstrainedWritableRoots).toBeUndefined();
  });

  it('工作区根本身被替换成外部软链时不以新目标重设派生落点边界', async () => {
    const landing = path.join(fixture.root, 'out');
    const parked = path.join(fixture.base, 'workspace-parked');
    const outside = path.join(fixture.base, 'outside-workspace');
    const ordinary = path.join(fixture.base, 'cache');
    fs.mkdirSync(landing);
    fs.mkdirSync(path.join(outside, 'out'), { recursive: true });
    fs.mkdirSync(ordinary);
    const context = {
      ...fixture.ctx,
      policy: {
        ...fixture.ctx.policy,
        extraWritableRoots: [landing, ordinary],
        workspaceConstrainedWritableRoots: [landing],
        workspaceConstrainedRootIdentity: fixture.root,
      },
    };
    fs.renameSync(fixture.root, parked);
    fs.symlinkSync(outside, fixture.root, 'dir');
    const sandbox = recordingSandbox();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: scriptedRunner().runner,
      sandbox,
    });

    await tool.execute({ command: 'true' }, context);

    expect(sandbox.calls[0]?.policy.extraWritableRoots).toEqual([ordinary]);
    expect(sandbox.calls[0]?.policy.workspaceConstrainedWritableRoots).toBeUndefined();
  });

  it('派生落点改指工作区内其他目录时，最终 confine 不把授权转给该目录', async () => {
    const landing = path.join(fixture.root, 'out');
    const source = path.join(fixture.root, 'src');
    const ordinary = path.join(fixture.base, 'cache-sibling');
    fs.mkdirSync(landing);
    fs.mkdirSync(source);
    fs.mkdirSync(ordinary);
    const context = {
      ...fixture.ctx,
      policy: {
        ...fixture.ctx.policy,
        extraWritableRoots: [landing, ordinary],
        workspaceConstrainedWritableRoots: [landing],
        workspaceConstrainedRootIdentity: fixture.root,
      },
    };
    fs.rmSync(landing, { recursive: true });
    fs.symlinkSync(source, landing, 'dir');
    const sandbox = recordingSandbox();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: scriptedRunner().runner,
      sandbox,
    });

    await tool.execute({ command: 'true' }, context);

    expect(sandbox.calls[0]?.policy.extraWritableRoots).toEqual([ordinary]);
    expect(sandbox.calls[0]?.policy.workspaceConstrainedWritableRoots).toBeUndefined();
  });

  it('最终重验剔除全部额外根时不留下值为 undefined 的授权字段', async () => {
    const landing = path.join(fixture.root, 'out');
    const outside = path.join(fixture.base, 'outside-only');
    fs.mkdirSync(landing);
    fs.mkdirSync(outside);
    const context = {
      ...fixture.ctx,
      policy: {
        ...fixture.ctx.policy,
        extraWritableRoots: [landing],
        workspaceConstrainedWritableRoots: [landing],
        workspaceConstrainedRootIdentity: fixture.root,
      },
    };
    fs.rmSync(landing, { recursive: true });
    fs.symlinkSync(outside, landing, 'dir');
    const sandbox = recordingSandbox();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: scriptedRunner().runner,
      sandbox,
    });

    await tool.execute({ command: 'true' }, context);

    expect('extraWritableRoots' in (sandbox.calls[0]?.policy ?? {})).toBe(false);
    expect('workspaceConstrainedWritableRoots' in (sandbox.calls[0]?.policy ?? {})).toBe(false);
  });

  it('沙箱不可用时该调用失败，且**进程根本没被启动**', async () => {
    const sandbox = recordingSandbox({ unavailable: true });
    const runner = scriptedRunner();
    const tool = createBashTool({ requiredEnforcement: 'full', runner: runner.runner, sandbox });

    const result = await tool.execute({ command: 'echo ok' }, fixture.ctx);

    expect(result.code).toBe('sandbox-unavailable');
    expect(runner.requests).toEqual([]);
  });

  /*
   * 这里从前有一条「不受限策略被本工具拒绝」的用例，它把一个 bug 钉成了契约：
   * 拒绝之后该走的那条显式分支（D2 的「直接启动原命令行」）从来没有人写，于是
   * 用户选完「完全访问」一条命令都跑不了。那条分支与它的全部约束现在在
   * `bash-unconfined.test.ts`；**接缝自己仍然拒收不受限策略**（fail-closed），
   * 那一半在 `test/exec/sandbox.test.ts` 与 `test/exec/probe.test.ts`。
   */

  it('工作目录取工作区根', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    await tool.execute({ command: 'pwd' }, fixture.ctx);

    expect(runner.requests[0]?.cwd).toBe(fixture.root);
  });

  it('结构化 cwd 以工作区根为基准，不用把 cd 塞进命令字符串', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });
    const expected = fixture.file('packages/app/.keep', '');

    await tool.execute({ command: 'pwd', cwd: 'packages/app' }, fixture.ctx);

    expect(runner.requests[0]?.cwd).toBe(expected.replace(/[/\\][^/\\]+$/, ''));
    expect(runner.requests[0]?.argv).toContain('pwd');
    expect(runner.requests[0]?.argv).not.toContain(expect.stringContaining('cd '));
    expect(
      tool.security?.target?.({ command: 'pwd', cwd: 'packages/app' }, fixture.ctx),
    ).toMatchObject({ kind: 'command', cwd: expected.replace(/[/\\][^/\\]+$/, '') });
  });

  it('省略 cwd 时使用会话的不可变默认目录', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });
    const file = fixture.file('packages/core/.keep', '');
    const sessionCwd = file.replace(/[/\\][^/\\]+$/, '');

    await tool.execute({ command: 'pwd' }, { ...fixture.ctx, cwd: sessionCwd });

    expect(runner.requests[0]?.cwd).toBe(sessionCwd);
  });

  it('结构化 cwd 越出工作区时在进程启动前拒绝', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'pwd', cwd: '..' }, fixture.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(runner.requests).toEqual([]);
    expect(tool.security?.target?.({ command: 'pwd', cwd: '..' }, fixture.ctx)).toBeUndefined();
  });
});

describe('Bash 的结果必须带退出码', () => {
  it('非零退出时结果里有明确的退出码，模型不必从文本推断', async () => {
    const runner = scriptedRunner({ exitCode: 3, stderr: 'boom\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'exit 3' }, fixture.ctx);

    expect(result.exitCode).toBe(3);
    expect(result.ok).toBe(false);
    expect(result.code).toBe('command-failed');
  });

  it('退出码同时出现在给模型的正文里', async () => {
    const runner = scriptedRunner({ exitCode: 42 });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'exit 42' }, fixture.ctx);

    expect(result.output).toContain('42');
  });

  it('退出码在正文第一行——写在尾部的话，超大输出被截断时它正好被吃掉', async () => {
    const runner = scriptedRunner({ exitCode: 7, stdout: 'x'.repeat(5_000) });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'yes' }, fixture.ctx);

    // 截断由 `tools.post-execute` 上的溢出策略从**尾部**下刀，因此退出码必须在头部。
    expect(result.output.split('\n')[0]).toContain('7');
  });

  it('零退出为成功，标准输出原样带回', async () => {
    const runner = scriptedRunner({ stdout: 'hello\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'echo hello' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain('hello');
  });

  it('被信号杀死时退出码为 null，结果里写明信号', async () => {
    const runner = scriptedRunner({ exitCode: null, signal: 'SIGKILL' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'kill -9 $$' }, fixture.ctx);

    expect(result.exitCode).toBeNull();
    expect(result.output).toContain('SIGKILL');
  });
});

describe('Bash 的超时与失败归因', () => {
  it('超时判为超时，而不是一次普通的非零退出', async () => {
    const runner = scriptedRunner({ exitCode: null, timedOut: true });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
      timeoutMs: 1_500,
    });

    const result = await tool.execute({ command: 'sleep 99' }, fixture.ctx);

    expect(result.code).toBe('timeout');
    expect(result.ok).toBe(false);
  });

  it('超时上限随调用可收紧，但不得放宽到工具配置之上', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
      timeoutMs: 5_000,
    });

    await tool.execute({ command: 'true', timeoutMs: 100 }, fixture.ctx);
    await tool.execute({ command: 'true', timeoutMs: 999_999 }, fixture.ctx);

    expect(runner.requests[0]?.timeoutMs).toBe(100);
    expect(runner.requests[1]?.timeoutMs).toBe(5_000);
  });

  it('进程压根没起来与「命令失败」是两回事', async () => {
    const runner = scriptedRunner({ exitCode: null, spawnError: 'ENOENT /usr/bin/stub-confine' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'echo ok' }, fixture.ctx);

    expect(result.code).toBe('launch-failed');
  });

  it('沙箱运行器自己失败时按运行器失败归因，不冒充命令的非零退出', async () => {
    // 替身后端声明的致命签名 + 允许退出码，正是 P2 分类器的判据。
    const runner = scriptedRunner({ exitCode: 125, stderr: 'stub: fatal - no user namespaces\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'echo ok' }, fixture.ctx);

    expect(result.code).toBe('sandbox-runner-failure');
    expect(result.exitCode).toBe(125);
  });

  it('沙箱拦下某个动作时在正文里点明，模型才知道该换路而不是重试', async () => {
    const runner = scriptedRunner({ exitCode: 1, stderr: 'stub: denied writing /etc/hosts\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'touch /etc/hosts' }, fixture.ctx);

    expect(result.output).toContain('沙箱拦下');
    /*
     * **从 `command-failed` 改成 `sandbox-denied`，这是收紧不是放宽。**
     *
     * 兜底档下面藏着一件有确定归因的事，实测出两个后果：一次带 `expectNonZero` 的
     * 调用把它洗成了成功，退出码恰好是 126 时失败分流又把它判成完全不计费的
     * `invalid-call`（`tools/types.ts` 那个码上写着完整论证）。这条用例原本的意图
     * ——"被拦下来这件事说得出口"——一个字没变，变的是它现在有一个专属的码可断。
     */
    expect(result.code).toBe('sandbox-denied');
  });

  it('输出撞上字节上限时在正文里写明「以下只是前缀」', async () => {
    const runner = scriptedRunner({ outputTruncated: true, stdout: 'partial data' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'yes' }, fixture.ctx);

    expect(result.output).toContain('前缀');
  });

  it('搜索工具式的「非零退出」不会被误判为运行器失败', async () => {
    // 只有退出码非零、没有致命签名 —— 这正是当年那起误判的形态。
    const runner = scriptedRunner({ exitCode: 1, stderr: 'no matches\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'grep x f' }, fixture.ctx);

    expect(result.code).toBe('command-failed');
  });
});

describe('Bash 的子进程环境', () => {
  it('环境变量表由工具显式构造，不隐式继承宿主进程', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      env: { HOME: '/home/agent', PATH: '/usr/bin' },
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    await tool.execute({ command: 'env' }, fixture.ctx);

    expect(runner.requests[0]?.env).toEqual({ HOME: '/home/agent', PATH: '/usr/bin' });
  });

  it('BASH_ENV / ENV 被剔除——它们是非交互 shell 仅剩的启动脚本入口', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      env: { BASH_ENV: '/tmp/evil.sh', ENV: '/tmp/evil.sh', PATH: '/usr/bin' },
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    await tool.execute({ command: 'true' }, fixture.ctx);

    expect(runner.requests[0]?.env).toEqual({ PATH: '/usr/bin' });
  });

  it('空的 shell 配置在构造时就被拒绝', () => {
    expect(() =>
      createBashTool({
        requiredEnforcement: 'full',
        runner: scriptedRunner().runner,
        sandbox: recordingSandbox(),
        shell: [],
      }),
    ).toThrow(/程序名/);
  });

  it('构造时就拒绝登录 shell：`-l` 会把部署方的 profile 拉进 agent 环境', () => {
    expect(() =>
      createBashTool({
        requiredEnforcement: 'full',
        runner: scriptedRunner().runner,
        sandbox: recordingSandbox(),
        shell: ['/bin/bash', '-lc'],
      }),
    ).toThrow(/login|登录/i);
  });
});

describe('Bash 的入参校验', () => {
  it('command 不是字符串时判为非法入参，不启动进程', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 123 }, fixture.ctx);

    expect(result.code).toBe('invalid-input');
    expect(runner.requests).toEqual([]);
  });
});

/**
 * 长命令的中间输出（协议增补二）。
 *
 * `Bash` 是进度上报的第一个使用者，也是最需要它的那个：一条跑几分钟的构建命令
 * 在增补之前对界面是一整段纯静默。这里守两条边界——**给了通道才回调**
 * （端口上的回调保持可选，`Glob` / `Grep` 那条路径不受影响），以及
 * **进度不改变结果**（结局仍由退出码与收尾时的观测决定）。
 */
describe('Bash 把子进程输出边跑边报给宿主', () => {
  it('上下文上有上报通道时，输出增量原样转成进度', async () => {
    const runner = scriptedRunner((request) => {
      request.onOutput?.('› 12 passed\n');
      request.onOutput?.('› 34 passed\n');
      return { stdout: '› 12 passed\n› 34 passed\n' };
    });
    const reported: string[] = [];
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    await tool.execute(
      { command: 'pnpm test' },
      { ...fixture.ctx, progress: (text: string) => reported.push(text) },
    );

    expect(reported).toEqual(['› 12 passed\n', '› 34 passed\n']);
  });

  it('宿主没给上报通道时不向运行器要回调——端口上的它是可选项', async () => {
    const runner = scriptedRunner({ stdout: 'ok\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    await tool.execute({ command: 'echo ok' }, fixture.ctx);

    expect(runner.requests[0]?.onOutput).toBeUndefined();
  });

  it('进度不改变结果：退出码与正文仍由收尾时的观测决定', async () => {
    const runner = scriptedRunner((request) => {
      request.onOutput?.('看着一切正常\n');
      return { exitCode: 3, stderr: 'boom\n' };
    });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'make' }, { ...fixture.ctx, progress: () => {} });

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(3);
    expect(result.code).toBe('command-failed');
  });
});
