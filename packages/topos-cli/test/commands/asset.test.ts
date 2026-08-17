/**
 * `topos expert list|show` 与 `topos workflow list|show`。
 *
 * 这批用例真正要钉的只有两条，它们都是**产品缺陷的形状**，不是接口的形状：
 *
 *  1. **专家清单必须是叠好的那一份**（包自带 → 用户级 `<home>/experts` → 工作区级）。
 *     只扫工作区目录不会报错，它只会让命令行比模型少看见一大批——桌面宿主刚犯过
 *     这个错。因此下面每一条专家用例都同时断言「工作区里那份在」与「包自带那份也在」。
 *  2. **流程清单必须包含解析不了的那一份**。`workflows.list()` 会整份校验并过滤掉
 *     坏模板，对模型是对的（选中一个坏的只会在 `workflow_start` 才炸），对命令行
 *     正好相反：用户得看得见那份坏的才改得动它。诊断另走 stderr，名字仍在 stdout。
 *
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

/** 工作区目录下的一个位置。布局与 `skill.test.ts` 用的是同一条约定。 */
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

/** 一份能过校验的流程模板。 */
function goodWorkflow(description: string): string {
  return [
    '---',
    `description: ${description}`,
    '---',
    '',
    '## 第一步 [必经]',
    '',
    '照着做。',
    '',
  ].join('\n');
}

/**
 * 一份**解析不了**的流程模板：frontmatter 有个拼错的键。
 *
 * 拼错的键正是「未知键必报错」要防的东西，也正是用户最需要被告知的那种错——
 * 肉眼极难发现，而后果是这个流程模型永远选不中。
 */
function brokenWorkflow(): string {
  return ['---', 'description: 会坏的那份', 'whenToUsee: 拼错了的键', '---', '', '## 一步'].join(
    '\n',
  );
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

describe('topos workflow list', () => {
  it('列出工作区里的流程', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'workflows', 'review', 'WORKFLOW.md'), goodWorkflow('走查'));

    const { code, out } = await cli(temp, ['workflow', 'list']);

    expect(code).toBe(EXIT_CODES.OK);
    expect(out).toContain('review');
  });

  it('**坏模板也要列出来**：看不见就没法去改它', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'workflows', 'broken', 'WORKFLOW.md'), brokenWorkflow());
    writeFileAt(inWorkspace(temp, 'workflows', 'review', 'WORKFLOW.md'), goodWorkflow('走查'));

    const { code, out } = await cli(temp, ['workflow', 'list']);

    expect(code).toBe(EXIT_CODES.OK);
    expect(out).toContain('broken');
    expect(out).toContain('review');
  });

  it('坏在哪儿要说出来：诊断带上流程名与解析器的原话', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'workflows', 'broken', 'WORKFLOW.md'), brokenWorkflow());

    const { err } = await cli(temp, ['workflow', 'list']);

    expect(err).toContain('broken');
    // 解析器的原话里有那个拼错的键——这是人唯一能据以自救的信息。
    expect(err).toContain('whenToUsee');
  });

  it('好模板不产生诊断', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'workflows', 'review', 'WORKFLOW.md'), goodWorkflow('走查'));

    const { err } = await cli(temp, ['workflow', 'list']);

    expect(err).toBe('');
  });

  it('没有 WORKFLOW.md 的目录不算流程', async () => {
    const temp = home();
    fs.mkdirSync(inWorkspace(temp, 'workflows', 'just-a-dir'), { recursive: true });

    const { out } = await cli(temp, ['workflow', 'list']);

    expect(out).not.toContain('just-a-dir');
  });
});

describe('topos workflow show', () => {
  it('打印模板正文', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'workflows', 'review', 'WORKFLOW.md'), goodWorkflow('走查'));

    const { code, out } = await cli(temp, ['workflow', 'show', 'review']);

    expect(code).toBe(EXIT_CODES.OK);
    expect(out).toContain('## 第一步 [必经]');
  });

  it('**坏模板照样读得出来**——用户要拿到正文才改得动它', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'workflows', 'broken', 'WORKFLOW.md'), brokenWorkflow());

    const { code, out } = await cli(temp, ['workflow', 'show', 'broken']);

    expect(code).toBe(EXIT_CODES.OK);
    expect(out).toContain('whenToUsee');
  });

  it('没有这个名字时是参数错误，且列出可选项', async () => {
    const temp = home();
    writeFileAt(inWorkspace(temp, 'workflows', 'review', 'WORKFLOW.md'), goodWorkflow('走查'));

    const { code, err } = await cli(temp, ['workflow', 'show', '拼错了']);

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(err).toContain('review');
  });

  it('名字里带路径分隔符一律拒绝——那是从"按名取"到"按路径读"的口子', async () => {
    const temp = home();
    // 落点**恰好是那条相对路径真的会走到的地方**：`<ws>/workflows/../../secret/WORKFLOW.md`
    // 即 `<home>/users/local/workspaces/secret/WORKFLOW.md`。不摆在这里的话，这条用例
    // 在拿掉名字校验之后照样绿——它测的就成了"文件名碰巧对不上"。
    writeFileAt(
      path.join(temp.home, 'users', 'local', 'workspaces', 'secret', 'WORKFLOW.md'),
      goodWorkflow('越界读到的东西 LEAKMARK'),
    );

    const { code, out } = await cli(temp, ['workflow', 'show', '../../secret']);

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(out).not.toContain('LEAKMARK');
  });
});

describe('子命令拼错时说得出有哪些', () => {
  it('expert 只有 list / show', async () => {
    const temp = home();

    const { code, err } = await cli(temp, ['expert', 'add', 'x']);

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(err).toContain('show');
  });

  it('workflow 只有 list / show', async () => {
    const temp = home();

    const { code, err } = await cli(temp, ['workflow', 'remove', 'x']);

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(err).toContain('show');
  });

  it('show 不给名字是参数错误，不是列出全部', async () => {
    const temp = home();

    const { code } = await cli(temp, ['expert', 'show']);

    expect(code).toBe(EXIT_CODES.USAGE);
  });
});
