/**
 * `topos expert list|show`。
 *
 * 这批用例真正要钉的只有两条，它们都是**产品缺陷的形状**，不是接口的形状：
 *
 *  1. **专家清单必须是叠好的那一份**（包自带 → 用户级 `<home>/experts` → 工作区级）。
 *     只扫工作区目录不会报错，它只会让命令行比模型少看见一大批——桌面宿主刚犯过
 *     这个错。因此下面每一条专家用例都同时断言「工作区里那份在」与「包自带那份也在」。
 * 断言一律用 `toContain` / `not.toContain` 而不是「列表恰好等于某几项」：
 * 包自带五个专家，`toEqual([...])` 这类断言只是在断言资产目录当下的内容物。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { EXIT_CODES } from '@/exit-codes.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

interface CliResult {
  readonly code: number;
  /** 标准输出。**清单只走这一条**，脚本要 grep 得动。 */
  readonly out: string;
  /** 标准错误。诊断与「没有这个名字」走这条。 */
  readonly err: string;
}

async function cli(temp: TempHome, argv: readonly string[]): Promise<CliResult> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(
    argv,
    { out: (t) => out.push(t), err: (t) => err.push(t) },
    {
      env: temp.env(),
    },
  );
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** 工作区目录下的一个位置。布局与其它插件资产用例使用同一条约定。 */
function inWorkspace(temp: TempHome, ...segments: readonly string[]): string {
  return path.join(temp.home, 'users', 'local', 'workspaces', 'default', ...segments);
}

function writeFileAt(file: string, body: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, 'utf8');
}

/** 一份能过校验的专家配置。 */
function expertJson(name: string, description: string): string {
  return `${JSON.stringify({ name, description, tools: ['Read'], mode: 'read-only' }, null, 2)}\n`;
}

describe('topos expert list', () => {
  it('列的是叠好的那一份：包自带的专家在里面', async () => {
    const temp = home();

    const { code, out } = await cli(temp, ['expert', 'list']);

    expect(code).toBe(EXIT_CODES.OK);
    // 包自带五个专家（`packages/topos-core/assets/experts`）。只扫工作区目录时这里是空的。
    expect(out).toContain('researcher');
  });

  it('用户级 `<home>/experts` 里的那份也列得出来', async () => {
    const temp = home();
    writeFileAt(
      path.join(temp.home, 'experts', 'user-level.json'),
      expertJson('user-level', '用户级'),
    );

    const { out } = await cli(temp, ['expert', 'list']);

    expect(out).toContain('user-level');
    expect(out).toContain('researcher');
  });

  it('工作区里自己写的那份也在，且不会把包自带的挤掉', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'experts', 'ws-level.json'), expertJson('ws-level', '工作区级'));

    const { code, out } = await cli(temp, ['expert', 'list']);

    expect(code).toBe(EXIT_CODES.OK);
    expect(out).toContain('ws-level');
    expect(out).toContain('researcher');
  });

  it('不串工作区：另一个工作区里的专家不出现在这一个的清单里', async () => {
    const temp = home();
    writeFileAt(
      path.join(temp.home, 'users', 'local', 'workspaces', 'other', 'experts', 'other-only.json'),
      expertJson('other-only', '别人的'),
    );

    const { out } = await cli(temp, ['expert', 'list']);

    expect(out).not.toContain('other-only');
  });
});

describe('topos expert show', () => {
  it('打印的是专家配置正文本身', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'experts', 'ws-level.json'), expertJson('ws-level', '工作区级'));

    const { code, out } = await cli(temp, ['expert', 'show', 'ws-level']);

    expect(code).toBe(EXIT_CODES.OK);
    // 断的是"原样交出那份 JSON"，而不是某种排版。
    expect(JSON.parse(out)).toMatchObject({ name: 'ws-level', tools: ['Read'] });
  });

  it('包自带的专家同样看得见——否则命令行比模型少一大批', async () => {
    const temp = home();

    const { code, out } = await cli(temp, ['expert', 'show', 'researcher']);

    expect(code).toBe(EXIT_CODES.OK);
    expect(JSON.parse(out)).toMatchObject({ name: 'researcher' });
  });

  it('没有这个名字时是参数错误，且**列出可选项**', async () => {
    const temp = home();

    const { code, err } = await cli(temp, ['expert', 'show', '拼错了']);

    expect(code).toBe(EXIT_CODES.USAGE);
    // 拼错名字时可选项是唯一能自救的信息。少了它，用户只能一个个猜。
    expect(err).toContain('researcher');
  });
});

describe('子命令拼错时说得出有哪些', () => {
  it('expert 只有 list / show', async () => {
    const temp = home();

    const { code, err } = await cli(temp, ['expert', 'add', 'x']);

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(err).toContain('show');
  });

  it('show 不给名字是参数错误，不是列出全部', async () => {
    const temp = home();

    const { code } = await cli(temp, ['expert', 'show']);

    expect(code).toBe(EXIT_CODES.USAGE);
  });
});
