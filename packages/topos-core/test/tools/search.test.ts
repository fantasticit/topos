/**
 * tasks 5.6：`Glob` / `Grep` 走**独立的子进程接缝**，其正常非零退出不得被判为沙箱故障。
 *
 * 这不是假想的风险：P2 记录过一起真实事故——某启动器在旧 ABI 上每次执行前都打印
 * 一行良性提示，把该前缀与任意非零退出码合取判为启动失败后，搜索工具「无匹配」的
 * 退出码 1 就被误报成了沙箱不可用。**根治办法是搜索根本不穿过沙箱化的 shell。**
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createNodeProcessRunner } from '@/node/process-runner';
import { createBashTool, createGlobTool, createGrepTool } from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('search');
});

afterEach(() => {
  fixture.cleanup();
});

describe('查找工具不经沙箱化 shell', () => {
  it('无匹配（退出码 1）是正常结果，不是沙箱故障', async () => {
    const runner = scriptedRunner({ exitCode: 1, stdout: '' });
    const grep = createGrepTool({ runner: runner.runner });

    const result = await grep.execute({ pattern: 'nothing' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.code).toBeUndefined();
    expect(result.output).toContain('无匹配');
  });

  it('同一次运行里 Bash 用了沙箱、Grep 一次都没碰它', async () => {
    const sandbox = recordingSandbox();
    const bash = createBashTool({
      requiredEnforcement: 'full',
      runner: scriptedRunner().runner,
      sandbox,
    });
    const grep = createGrepTool({ runner: scriptedRunner({ exitCode: 1 }).runner });
    const glob = createGlobTool({ runner: scriptedRunner().runner });

    await grep.execute({ pattern: 'x' }, fixture.ctx);
    await glob.execute({ pattern: '*.ts' }, fixture.ctx);
    expect(sandbox.calls).toEqual([]);

    await bash.execute({ command: 'true' }, fixture.ctx);
    expect(sandbox.calls).toHaveLength(1);
  });

  it('真正的查找失败（退出码 ≥ 2）才判为失败', async () => {
    const runner = scriptedRunner({ exitCode: 2, stderr: 'grep: bad pattern\n' });
    const grep = createGrepTool({ runner: runner.runner });

    const result = await grep.execute({ pattern: '[' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('search-failed');
  });

  it('查找进程起不来时如实报告，不冒充「无匹配」', async () => {
    const runner = scriptedRunner({ exitCode: null, spawnError: 'ENOENT' });
    const grep = createGrepTool({ runner: runner.runner });

    const result = await grep.execute({ pattern: 'x' }, fixture.ctx);

    expect(result.code).toBe('search-failed');
  });

  it('查找根越界被拒绝，且没有启动任何进程', async () => {
    const runner = scriptedRunner();
    const grep = createGrepTool({ runner: runner.runner });

    const result = await grep.execute({ pattern: 'x', path: '../..' }, fixture.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(runner.requests).toEqual([]);
  });

  it('缺 pattern 判为非法入参', async () => {
    const glob = createGlobTool({ runner: scriptedRunner().runner });

    const result = await glob.execute({}, fixture.ctx);

    expect(result.code).toBe('invalid-input');
  });
});

describe('查找工具跑在真进程上', () => {
  const runner = createNodeProcessRunner();

  it('Grep 找得到匹配行', async () => {
    fixture.file('src/a.ts', 'const marker = 1;\n');
    fixture.file('src/b.ts', 'const other = 2;\n');
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: 'marker' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('marker');
    expect(result.output).toContain('a.ts');
    expect(result.output).not.toContain('other');
  });

  it('真实的「无匹配」以非零退出结束，工具仍返回正常结果', async () => {
    fixture.file('src/a.ts', 'const marker = 1;\n');
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: 'zzz-absent-token' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('无匹配');
  });

  it('Glob 按模式列出文件', async () => {
    fixture.file('src/a.ts', '');
    fixture.file('src/b.md', '');
    fs.mkdirSync(path.join(fixture.root, 'empty'), { recursive: true });
    const glob = createGlobTool({ runner });

    const result = await glob.execute({ pattern: '*.ts' }, fixture.ctx);

    expect(result.output).toContain('a.ts');
    expect(result.output).not.toContain('b.md');
  });

  it('Glob 无命中时返回「无匹配」而不是空字符串', async () => {
    fixture.file('src/a.ts', '');
    const glob = createGlobTool({ runner });

    const result = await glob.execute({ pattern: '*.rs' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('无匹配');
  });

  it('查找范围可收窄到工作区内的子目录', async () => {
    fixture.file('src/a.ts', 'marker\n');
    fixture.file('docs/a.ts', 'marker\n');
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: 'marker', path: 'docs' }, fixture.ctx);

    expect(result.output).toContain('docs');
    expect(result.output).not.toContain('src');
  });
});
