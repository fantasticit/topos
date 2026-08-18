/**
 * 插件进程**要穿沙箱**，而拦不住的那部分要在审计时如实说出来。
 *
 * 此前工具调用这条路直连 runner，于是清单里的 `capabilities` 跑起来没有任何区别——
 * `[]` 与 `['workspace-write','network']` 一模一样。用户点「启用」是一次授权，
 * 而授权的对象是一份**不生效的声明**，那比没有声明更糟。
 *
 * 两件事分开：
 *
 *  - **文件效果拦得住**（沙箱接缝是真的，macOS 走 seatbelt）：按清单推出的策略裹 argv。
 *    沙箱不可用就**不跑**（fail-closed，与命令工具同一条规矩）。
 *  - **出网拦不住**：`confineEgress` 全仓只有接口没有实现。既然拦不住，就不能假装
 *    拦得住——审计要在用户点头之前说明这一条，否则他的同意建立在一个假前提上。
 */
import { describe, expect, it } from 'vitest';

import { enforcementOf, pluginToolsOf } from '@/plugin-tools.js';

const MANIFEST = {
  id: '@me/demo',
  entry: 'index.mjs',
  capabilities: [],
  tools: [{ name: 'demo_x', description: 'x', inputSchema: { type: 'object', properties: {} } }],
} as never;

const PLUGIN = {
  id: '@me/demo',
  root: '/plugins/demo',
  enabled: true,
  bundled: false,
  manifest: MANIFEST,
};

function runnerSpy() {
  const seen: { argv: readonly string[] }[] = [];
  return {
    seen,
    runner: {
      run: async (request: { argv: readonly string[] }) => {
        seen.push({ argv: request.argv });
        return {
          exitCode: 0,
          stdout: '{"ok":true,"output":"好"}\n',
          stderr: '',
          timedOut: false,
          outputTruncated: false,
        };
      },
    },
  };
}

/** 一个把 argv 裹上标记的假沙箱：判据是"裹没裹"，不是某个后端的具体写法。 */
const FAKE_SANDBOX = {
  confine: (argv: readonly string[], policy: { mode: string }) => ({
    argv: ['/sandbox', `--mode=${policy.mode}`, '--', ...argv],
  }),
};

describe('插件进程的限制', () => {
  it('argv 经沙箱裹过才交给 runner', async () => {
    const spy = runnerSpy();
    const [tool] = pluginToolsOf([PLUGIN], {
      runner: spy.runner as never,
      cwd: '/ws',
      env: {},
      sandbox: FAKE_SANDBOX as never,
    });

    await tool!.execute({}, {} as never);

    expect(spy.seen[0]?.argv[0]).toBe('/sandbox');
  });

  it('模式按清单推出来：没声明写工作区就是只读', async () => {
    const spy = runnerSpy();
    const [tool] = pluginToolsOf([PLUGIN], {
      runner: spy.runner as never,
      cwd: '/ws',
      env: {},
      sandbox: FAKE_SANDBOX as never,
    });

    await tool!.execute({}, {} as never);

    expect(spy.seen[0]?.argv).toContain('--mode=read-only');
  });

  it('声明了写工作区，模式跟着变', async () => {
    const spy = runnerSpy();
    const writable = {
      ...PLUGIN,
      manifest: { ...(MANIFEST as object), capabilities: ['workspace-write'] } as never,
    };
    const [tool] = pluginToolsOf([writable], {
      runner: spy.runner as never,
      cwd: '/ws',
      env: {},
      sandbox: FAKE_SANDBOX as never,
    });

    await tool!.execute({}, {} as never);

    expect(spy.seen[0]?.argv).toContain('--mode=workspace-write');
  });

  it('压根没给沙箱接缝也不跑——两条不可用的路都要 fail-closed', async () => {
    /*
     * 与下一条分开：那条是"接缝在、但 confine 抛了"，这条是"接缝根本没接上"。
     * 两个分支各有各的守卫，合成一条用例的话，删掉其中一个照样绿（实测：变异存活）。
     */
    const spy = runnerSpy();
    const [tool] = pluginToolsOf([PLUGIN], { runner: spy.runner as never, cwd: '/ws', env: {} });

    const result = await tool!.execute({}, {} as never);

    expect(result.ok).toBe(false);
    // 判据要分得出是**哪一种**不可用：合成一句"沙箱不行"的话，两道守卫互相顶替。
    expect(result.output).toContain('没有接上');
    expect(spy.seen).toEqual([]);
  });

  it('沙箱不可用就不跑——fail-closed，且说得出是为什么', async () => {
    const spy = runnerSpy();
    const [tool] = pluginToolsOf([PLUGIN], {
      runner: spy.runner as never,
      cwd: '/ws',
      env: {},
      sandbox: {
        confine: () => {
          throw new Error('SANDBOX_UNAVAILABLE');
        },
      } as never,
    });

    const result = await tool!.execute({}, {} as never);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('起不来');
    expect(spy.seen).toEqual([]);
  });
});

describe('审计要说清哪些拦得住', () => {
  it('文件效果拦得住，出网拦不住——两件事分开说', () => {
    const facts = enforcementOf(FAKE_SANDBOX as never, '/ws');

    expect(facts.files).toBe('enforced');
    // `confineEgress` 全仓只有接口没有实现：拦不住就不许说拦得住。
    expect(facts.network).toBe('unenforceable');
  });

  it('本机没有沙箱后端时，文件效果那一档也要说实话', () => {
    expect(enforcementOf(undefined, '/ws').files).toBe('unavailable');
  });
});

/**
 * 本机没有沙箱后端时**照跑，但要留痕**（用户裁决 2026-08-18：Windows 先放开）。
 *
 * 放开的边界要划清楚，否则"放开"就变成了"永远不限制"：
 *
 *  - **只放开「这台机器没有后端」这一种**（`SANDBOX_UNAVAILABLE`）。参数非法一类是
 *    我们自己的 bug，照跑等于拿一个写错的策略去换"不设策略"，那是把 bug 升级成漏洞。
 *  - **每次都要报一声**。审计卡片在启用那一刻说过"本机拦不住"，但那是一次性的；
 *    真正跑起来的每一次都留一条，否则 macOS 上哪天 seatbelt 坏了会静默降级成不受限。
 */
describe('沙箱不可用时放开', () => {
  const unavailable = {
    confine: () => {
      const error = new Error('本主机上没有可用的沙箱后端') as Error & { code: string };
      error.code = 'SANDBOX_UNAVAILABLE';
      throw error;
    },
  } as never;

  it('照跑，且 argv 是没裹过的原样', async () => {
    const spy = runnerSpy();
    const [tool] = pluginToolsOf([PLUGIN], {
      runner: spy.runner as never,
      cwd: '/ws',
      env: {},
      sandbox: unavailable,
    });

    const result = await tool!.execute({}, {} as never);

    expect(result.ok).toBe(true);
    expect(spy.seen[0]?.argv[0]).toBe('/plugins/demo/index.mjs');
  });

  it('每一次都报一声，带着插件标识', async () => {
    const seen: string[] = [];
    const spy = runnerSpy();
    const [tool] = pluginToolsOf([PLUGIN], {
      runner: spy.runner as never,
      cwd: '/ws',
      env: {},
      sandbox: unavailable,
      onUnconfined: (id: string) => seen.push(id),
    } as never);

    await tool!.execute({}, {} as never);

    expect(seen).toEqual(['@me/demo']);
  });

  it('参数非法一类仍然不跑——那是我们自己的 bug，不是机器的限制', async () => {
    const spy = runnerSpy();
    const [tool] = pluginToolsOf([PLUGIN], {
      runner: spy.runner as never,
      cwd: '/ws',
      env: {},
      sandbox: {
        confine: () => {
          const error = new Error('命令行数组为空') as Error & { code: string };
          error.code = 'INVALID_ARGV';
          throw error;
        },
      } as never,
    });

    const result = await tool!.execute({}, {} as never);

    expect(result.ok).toBe(false);
    expect(spy.seen).toEqual([]);
  });
});

/**
 * 「本机拦不拦得住」要**真探一次**，不能只看接缝在不在。
 *
 * Windows 上接缝是在的（`selectSandbox` 总给得出一个），只是 `confine` 到调用那一刻
 * 才抛"没有可用后端"。只看在不在的话，审计卡片会告诉用户"文件效果拦得住"——
 * 而那是假的，他据此点的头也就白点了。
 */
describe('探一次才知道拦不拦得住', () => {
  it('能裹就是拦得住', () => {
    expect(enforcementOf(FAKE_SANDBOX as never, '/ws').files).toBe('enforced');
  });

  it('裹不了就是拦不住——哪怕接缝在', () => {
    const seam = {
      confine: () => {
        const error = new Error('没有可用后端') as Error & { code: string };
        error.code = 'SANDBOX_UNAVAILABLE';
        throw error;
      },
    } as never;

    expect(enforcementOf(seam, '/ws').files).toBe('unavailable');
  });

  it('接缝根本没有也是拦不住', () => {
    expect(enforcementOf(undefined, '/ws').files).toBe('unavailable');
  });

  it('出网恒为拦不住——有后端之前不许说别的', () => {
    expect(enforcementOf(FAKE_SANDBOX as never, '/ws').network).toBe('unenforceable');
  });
});
