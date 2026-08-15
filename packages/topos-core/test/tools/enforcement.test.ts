/**
 * tasks 5.10：**消费者必须核对沙箱报告的执行完整性。**
 *
 * P2 的接缝只能**报告**事实（`enforcement: 'full' | 'partial'`），它没有任何机制
 * 阻止调用方无视 `partial` 照跑不误。在第一个消费者出现之前，这条 requirement
 * 完全停留在纸面上——README 里写着「MUST NOT 把 partial 当 full」，而代码里
 * 没有一行会因为违反它而变红。
 *
 * 因此本节的断言形态是固定的：**运行器一次都没有被调用**。
 * 「返回了一个错误」证明不了核对发生在启动之前；只有「进程没起来」能。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SANDBOX_ENFORCEMENTS } from '@/exec/sandbox';
import { createBashTool } from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('enforcement');
});

afterEach(() => {
  fixture.cleanup();
});

describe('执行完整性必须被消费者核对', () => {
  it('后端报告 partial 而调用方要求绝对边界时，该次执行被拒绝且进程从未启动', async () => {
    const sandbox = recordingSandbox({ enforcement: 'partial' });
    const runner = scriptedRunner();
    const tool = createBashTool({ requiredEnforcement: 'full', runner: runner.runner, sandbox });

    const result = await tool.execute({ command: 'rm -rf /' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('enforcement-insufficient');
    // 核对必须发生在启动之前：这一条是本节全部的意义所在。
    expect(runner.requests).toEqual([]);
    // 包装照常发生过——被拒绝的是「拿着这份包装去启动」，不是包装本身。
    expect(sandbox.calls).toHaveLength(1);
  });

  it('拒绝理由里带上后端 id 与实际完整性，运维不必去猜是哪个后端降的级', async () => {
    const sandbox = recordingSandbox({ enforcement: 'partial' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: scriptedRunner().runner,
      sandbox,
    });

    const result = await tool.execute({ command: 'true' }, fixture.ctx);

    expect(result.output).toContain('stub');
    expect(result.output).toContain('partial');
  });

  it('调用方只要求 partial 时，同一个后端照常执行——报告的是事实，不是禁令', async () => {
    const sandbox = recordingSandbox({ enforcement: 'partial' });
    const runner = scriptedRunner({ stdout: 'ran\n' });
    const tool = createBashTool({ requiredEnforcement: 'partial', runner: runner.runner, sandbox });

    const result = await tool.execute({ command: 'true' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(runner.requests).toHaveLength(1);
  });

  it('后端报告 full 时要求 full 照常执行', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox({ enforcement: 'full' }),
    });

    const result = await tool.execute({ command: 'true' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(runner.requests).toHaveLength(1);
  });

  it('完整性要求没有缺省值：不声明就构造不出这个工具', () => {
    // 缺省成 'partial' 等于替部署方选了「接受降级」，缺省成 'full' 会让 Windows
    // 上任何一条命令都跑不了——两个缺省都是库替部署方做的安全决定，因此不给缺省。
    expect(() =>
      createBashTool({
        requiredEnforcement: 'strict' as never,
        runner: scriptedRunner().runner,
        sandbox: recordingSandbox(),
      }),
    ).toThrow(/enforcement/i);
  });

  it('完整性词汇表只有两档，工具的核对覆盖全表', () => {
    expect([...SANDBOX_ENFORCEMENTS]).toEqual(['full', 'partial']);
  });
});
