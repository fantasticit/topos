/**
 * **非零退出不等于失败。**
 *
 * ## 它修的是哪一次事故
 *
 * 一次长任务被失败预算掐断，压垮它的最后一次失败是「质量检查脚本报告 footer 溢出」
 * ——**脚本成功地完成了它的工作**，以非零退出码报告"我发现了一个问题"。这是 linter、
 * 测试运行器、`grep`（无匹配返回 1）的标准行为，而 agent 因为"发现了问题"被扣了一次
 * 失败预算。同类攒够十二次，运行终止。
 *
 * ## 为什么只能是一句声明，而不是自动判据
 *
 * 同一句 `python x.py` 可能是脚本崩了，也可能是它在报告检查结果——退出码一模一样。
 * "哪一种"只有发起调用的那一方知道，没有可靠的自动判据。已知口子因此是**靠模型记得用**，
 * 唯一的抓手是工具描述里点名典型场景，下面有一条机检钉着那几个场景不会被顺手删掉。
 *
 * ## 这组用例真正的牙齿在后半段
 *
 * 前两条只证明这一格接上了。**后面那几条才是重点**：声明它换不到任何一条被拦下的路。
 * 启动失败、超时、只读拒绝、以及**可写运行里的沙箱拒绝**各自都排在它之前返回，
 * 一个布尔洗不掉其中任何一个——否则模型就拿到了一把绕开沙箱刹车的钥匙。
 *
 * 最后那一条是独立评审逼出来的：`deniedByReadOnly` 是合取，可写运行里的拒绝此前
 * 直落兜底的 `command-failed`，被这个声明整个吞掉（实测 `{ok:true}`）。原来的四条
 * 用例全绿——它们只覆盖了合取成立的那一半。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBashTool } from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('expect-non-zero');
});

afterEach(() => {
  fixture.cleanup();
});

function toolWith(result: Parameters<typeof scriptedRunner>[0]) {
  return createBashTool({
    requiredEnforcement: 'full',
    runner: scriptedRunner(result).runner,
    sandbox: recordingSandbox(),
  });
}

describe('声明非零退出是预期内的', () => {
  it('声明之后不再记作失败，而退出码与两路输出照常如实返回', async () => {
    const tool = toolWith({ exitCode: 1, stdout: 'footer 溢出 1 处\n' });

    const result = await tool.execute(
      { command: 'lint --check', expectNonZero: true },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(result.code).toBeUndefined();
    // 「不记作失败」不等于「假装它是 0」：判断结果的依据必须原样留给模型。
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('footer 溢出 1 处');
  });

  it('不声明时照旧是 command-failed——这一格默认关着', async () => {
    const tool = toolWith({ exitCode: 1, stdout: 'footer 溢出 1 处\n' });

    const result = await tool.execute({ command: 'lint --check' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('command-failed');
  });

  it('退出码为 0 时声明与否没有任何区别', async () => {
    const tool = toolWith({ exitCode: 0, stdout: '没发现问题\n' });

    const declared = await tool.execute({ command: 'lint', expectNonZero: true }, fixture.ctx);
    const plain = await tool.execute({ command: 'lint' }, fixture.ctx);

    expect(declared.ok).toBe(true);
    expect(plain.ok).toBe(true);
    expect(declared.code).toBeUndefined();
    expect(plain.code).toBeUndefined();
  });

  it('只有布尔真才算声明：字符串、数字一概不算', async () => {
    const tool = toolWith({ exitCode: 1 });

    for (const declared of ['true', 1, {}, null]) {
      const result = await tool.execute({ command: 'lint', expectNonZero: declared }, fixture.ctx);

      expect(result.code).toBe('command-failed');
    }
  });
});

describe('声明换不到任何一条被拦下的路', () => {
  /*
   * **这一条是整组用例的重点。**
   *
   * 只读拒绝排在这一格之前返回。反过来的话，模型只要在写文件的命令上带一个
   * `expectNonZero`，一次被沙箱拦下的写入就会被读成"正常结果"——只读那道刹车
   * （`shell-read-only.test.ts`）当场失效，而它是靠实测事故换来的。
   */
  it('只读运行里被沙箱拦下时仍是 read-only-mode', async () => {
    const tool = toolWith({ exitCode: 1, stderr: 'stub: denied\n' });

    const result = await tool.execute(
      { command: 'echo x > drafts/report.md', expectNonZero: true },
      { ...fixture.ctx, policy: { ...fixture.ctx.policy, mode: 'read-only' } },
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-only-mode');
  });

  /*
   * **这一条是独立评审逼出来的，而它当初真的漏了。**
   *
   * `deniedByReadOnly` 是**合取**：沙箱报 `denied` **且** 这次运行不许写。于是可写
   * 运行里的拒绝（出网被拦、受限系统调用、越界写入）压根不走 `read-only-mode` 那一格
   * ——它此前直落兜底的 `command-failed`，被这个声明整个吞掉，实测回的是 `{ok:true}`。
   *
   * 上面那条只读用例覆盖不到它：它测的是合取成立的那一半。两条都要有。
   */
  it('可写运行里被沙箱拦下时仍是 sandbox-denied，声明吞不掉它', async () => {
    const tool = toolWith({ exitCode: 1, stderr: 'stub: denied\n' });

    const result = await tool.execute(
      { command: 'curl http://127.0.0.1:1/', expectNonZero: true },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('sandbox-denied');
  });

  it('超时仍是 timeout——它自己有一份更宽的预算，不该被洗成成功', async () => {
    const tool = toolWith({ exitCode: null, timedOut: true });

    const result = await tool.execute({ command: 'sleep 999', expectNonZero: true }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('timeout');
  });

  it('进程压根没起来时仍是 launch-failed——它属于「从未执行」，一次就该终止运行', async () => {
    const tool = toolWith({ exitCode: null, spawnError: 'ENOENT' });

    const result = await tool.execute({ command: 'nope', expectNonZero: true }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('launch-failed');
  });
});

describe('机检：这一格靠模型记得用，描述不点名等于没有', () => {
  it('入参说明点名了 linter、测试运行器与 grep 三类典型场景', () => {
    const tool = toolWith({ exitCode: 0 });
    const hint = (
      tool.inputSchema.properties['expectNonZero'] as { readonly description: string } | undefined
    )?.description;

    expect(hint).toBeDefined();
    for (const scene of ['linter', '测试运行器', 'grep']) {
      expect(hint).toContain(scene);
    }
    // 还要说清"拿不准就别声明"：这一格用错的代价是把真故障读成正常结果。
    expect(hint).toContain('拿不准');
  });
});
