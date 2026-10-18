/**
 * **用户选了「只读」，模型就一个字节都写不出去。**
 *
 * 这条此前是一句假话：`policy.mode` 在整个工具面只有一个消费者（`tools/bash.ts` 的
 * `assertConfinedPolicy`），也就是说沙箱模式**只约束 `Bash`**。`Write` / `Edit` 的
 * 判定链只问两件事——路径在不在工作区边界内、这次运行有没有读过这个文件——**一个字
 * 不问模式**。实测形态：
 *
 * ```
 * policy = { mode: 'read-only', workspaceRoot: <tmp>/ws }
 * Write  → {"ok":true,"output":"已写入 …/ws/x.txt（8 字符）。"}   盘上 = "只读模式写进去的"
 * Edit   → {"ok":true,"output":"已替换 1 处，文件：…/ws/y.txt。"}  盘上 = "被改了\n"
 * ```
 *
 * 影响面不止派生运行：宿主把用户在 composer 里选的那一档原样写进策略
 * （`run-driver.ts` 的 `deploymentMode` / `approvedMode`），所以**普通会话选了只读，
 * 模型照样能写文件**。
 *
 * 本文件是那条闸的回归网。它分两半，两半同等重要：
 *
 *  - 上半：只读档下四条写入路径（工作区 `Write` / `Edit`、`scope: 'runtime'`、
 *    错误形态）全部被拒；
 *  - 下半：**缺省档 `workspace-write` 一字不变**。绝大多数会话在用它，加闸之后它
 *    必须照旧写得进工作区——否则这次修的是一个洞，砸的是所有人。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { SandboxMode } from '@/exec/sandbox';
import {
  createEditTool,
  createReadTool,
  createWriteTool,
  type RuntimeWriteAccess,
  type ToolContext,
} from '@/tools';

import { makeFixture, type Fixture } from './support';

let fixture: Fixture;
let home: string;
let scratch: string;
let access: RuntimeWriteAccess;

/** 同一份夹具，只换沙箱模式——被测的差异只有这一个字段。 */
function withMode(mode: SandboxMode): ToolContext {
  return { ...fixture.ctx, policy: { ...fixture.ctx.policy, mode } };
}

beforeEach(() => {
  fixture = makeFixture('mode-gate');
  home = path.join(fixture.base, 'home');
  scratch = path.join(home, 'desktop', 'scratch-a');
  fs.mkdirSync(scratch, { recursive: true });
  access = { agentHome: home, roots: [scratch] };
});

afterEach(() => {
  fixture.cleanup();
});

describe('只读档：模型一个字节都写不出去', () => {
  it('工作区内的新建也拒——read-only 的字面语义就是「什么都不许写」', async () => {
    const result = await createWriteTool().execute(
      { path: 'x.txt', contents: '只读模式写进去的' },
      withMode('read-only'),
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-only-mode');
    expect(fixture.exists('x.txt')).toBe(false);
  });

  it('已经读过的文件照样改不动——「读过没有」与「允不允许写」是两件事', async () => {
    const file = fixture.file('y.txt', '原样\n');
    const ctx = withMode('read-only');
    ctx.ledger.markRead(file);

    const result = await createEditTool().execute(
      { path: file, oldText: '原样', newText: '被改了' },
      ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-only-mode');
    expect(fixture.disk('y.txt')).toBe('原样\n');
  });

  it('scope=runtime 那条路同样被拒：开放目录也是盘上的文件', async () => {
    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: 'dusk/item.json', scope: 'runtime', contents: '{"id":"dusk"}\n' },
      withMode('read-only'),
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-only-mode');
    expect(fs.existsSync(path.join(scratch, 'dusk', 'item.json'))).toBe(false);
  });

  /*
   * **拒绝理由要说得出「这次运行是只读的」。**
   *
   * 断言正文在本仓不是表现层断言：`output` 是工具与模型之间的契约那一半
   * （`tools/types.ts` 第 2 条：`code` 给循环与宿主，`output` 给模型），
   * 先例是 `runtime-write.test.ts` 那条「拒绝时要说清『这是运行时必需的』」。
   * 少了它，模型读到的是一句泛化的失败，于是换个路径、换个 scope 反复重试，
   * 把轮次预算烧在一条注定走不通的路上。
   */
  it('拒绝理由说得出这是只读运行，模型才不会换个写法反复重试', async () => {
    const result = await createWriteTool().execute(
      { path: 'x.txt', contents: '内容' },
      withMode('read-only'),
    );

    expect(result.output).toContain('只读');
  });

  /*
   * **模式闸排在所有路径判定之前**，这条顺序是有区分力的。
   *
   * 把闸挪到边界之后的话，一条越界的只读写入会先撞 `path-outside-workspace`——
   * 于是模型收到的是"换个路径就成"，而事实是换什么路径都不成。更糟的是
   * 那条错误顺带告诉了它「这个路径在工作区外」，等于用错误消息做了一次目录探测，
   * 而这次运行本该连写的资格都没有。
   */
  it('越界路径也先答「只读」，不先答「越界」——顺序不是随手排的', async () => {
    const outside = path.join(fixture.base, 'outside.txt');

    const result = await createWriteTool().execute(
      { path: outside, contents: '越界' },
      withMode('read-only'),
    );

    expect(result.code).toBe('read-only-mode');
    expect(fs.existsSync(outside)).toBe(false);
  });

  it('读这一侧一点没受影响——闸装在写工具上，不装在共用的边界判定里', async () => {
    const file = fixture.file('z.txt', '读得到\n');

    const result = await createReadTool().execute({ path: file }, withMode('read-only'));

    expect(result.ok).toBe(true);
    expect(result.output).toContain('读得到');
  });
});

describe('可写档一字不变：绝大多数会话在用缺省档', () => {
  it('workspace-write 照旧写得进工作区', async () => {
    const result = await createWriteTool().execute(
      { path: 'x.txt', contents: '照旧写得进' },
      withMode('workspace-write'),
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('x.txt')).toBe('照旧写得进');
  });

  it('workspace-write 照旧改得动读过的文件', async () => {
    const file = fixture.file('y.txt', '原样\n');
    const ctx = withMode('workspace-write');
    ctx.ledger.markRead(file);

    const result = await createEditTool().execute(
      { path: file, oldText: '原样', newText: '改过了' },
      ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('y.txt')).toBe('改过了\n');
  });

  it('workspace-write 下开放目录照旧写得进——用户改条目是要保住的能力', async () => {
    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: 'dusk/item.json', scope: 'runtime', contents: '{"id":"dusk"}\n' },
      withMode('workspace-write'),
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(scratch, 'dusk', 'item.json'), 'utf8')).toBe(
      '{"id":"dusk"}\n',
    );
  });

  it('danger-full-access 模式闸放行', async () => {
    const result = await createWriteTool().execute(
      { path: 'x.txt', contents: '全权限' },
      withMode('danger-full-access'),
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('x.txt')).toBe('全权限');
  });

  /*
   * **模式闸只回答「允不允许写」，边界回答「写哪儿」——但两者的答案来自同一个模式。**
   *
   * 这条此前断的是相反的事（「`danger-full-access` 也不解开工作区边界」），而那正是
   * 用户报的 bug 被写成用例的样子：他在界面上选了「完全访问」，`Write` 与 `Read`
   * 照样以 `path-outside-workspace` 收场，**那一档选了等于没选**。
   * 档位就是边界，工具面不该有第二套（完整形态见 `boundary-follows-mode.test.ts`）。
   */
  it('danger-full-access 连边界一起解开：那一档的语义就是不设边界', async () => {
    const outside = path.join(fixture.base, 'outside.txt');

    const result = await createWriteTool().execute(
      { path: outside, contents: '越界' },
      withMode('danger-full-access'),
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(outside, 'utf8')).toBe('越界');
  });
});
