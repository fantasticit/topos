/**
 * 插件工具的调用契约：**一次调用一个进程**。
 *
 * 为什么不是常驻进程加请求应答：`ProcessRunner` 这个端口**没有 stdin**（见
 * `tools/ports.ts` 的 `ProcessRunRequest`），而它是插件宿主唯一的起进程方式。
 * 硬要常驻就得先改端口，那会牵动沙箱与作业两条路径。一次调用一个进程（CGI 那种形态）
 * 与现有端口严丝合缝，代价是每次多一次进程启动——而一次插件调用本来就是几百毫秒起步的事。
 *
 * 契约三句话：
 *
 *  - 入参走**环境变量**不走 argv：argv 在 `ps` 里看得见。
 *  - 结果是 stdout 上**一行 JSON**；不以 `{` 开头的行按日志放过（与插件宿主的
 *    `handleLine` 同一条规矩——插件往 stdout 写点人话是常态）。
 *  - 进程炸了、超时了、没吐出结果行，都变成一次**工具失败**，不是抛异常：
 *    工具失败模型能改道，异常会把整轮带走。
 */
import { describe, expect, it } from 'vitest';

import { callPluginTool, TOOL_INPUT_ENV, TOOL_NAME_FLAG } from '@/plugin/tool-call';
import type { ProcessRunRequest, ProcessRunResult } from '@/tools/ports';

const PLUGIN = {
  manifest: {
    id: '@topos/plugin-demo',
    entry: 'index.mjs',
  },
  root: '/plugins/demo',
} as never;

function runnerOf(result: Partial<ProcessRunResult>) {
  const seen: ProcessRunRequest[] = [];
  return {
    seen,
    runner: {
      run: async (request: ProcessRunRequest): Promise<ProcessRunResult> => {
        seen.push(request);
        return {
          exitCode: 0,
          stdout: '',
          stderr: '',
          timedOut: false,
          outputTruncated: false,
          ...result,
        };
      },
    },
  };
}

const OPTIONS = { cwd: '/ws', env: { PATH: '/usr/bin' }, timeoutMs: 5_000 };

describe('调用插件工具', () => {
  it('工具名进 argv，入参进环境变量', async () => {
    const { runner, seen } = runnerOf({ stdout: '{"ok":true,"output":"好"}\n' });

    await callPluginTool({ plugin: PLUGIN, runner, ...OPTIONS }, 'demo_echo', { text: '喂' });

    expect(seen[0]?.argv).toContain(TOOL_NAME_FLAG);
    expect(seen[0]?.argv).toContain('demo_echo');
    expect(JSON.parse(seen[0]?.env[TOOL_INPUT_ENV] ?? '{}')).toEqual({ text: '喂' });
    // argv 在 `ps` 里看得见：入参一个字都不许进去。
    expect(seen[0]?.argv.join(' ')).not.toContain('喂');
  });

  it('取 stdout 上那一行 JSON 当结果', async () => {
    const { runner } = runnerOf({ stdout: '{"ok":true,"output":"一张报错截图"}\n' });

    const result = await callPluginTool({ plugin: PLUGIN, runner, ...OPTIONS }, 'x', {});

    expect([result.ok, result.output]).toEqual([true, '一张报错截图']);
  });

  it('插件自己的日志不影响结果——它往 stdout 写人话是常态', async () => {
    const { runner } = runnerOf({
      stdout: '正在下载模型…\n[warn] 慢\n{"ok":true,"output":"看完了"}\n',
    });

    const result = await callPluginTool({ plugin: PLUGIN, runner, ...OPTIONS }, 'x', {});

    expect(result.output).toBe('看完了');
  });

  it('插件报失败就是工具失败，正文带着它的理由', async () => {
    const { runner } = runnerOf({ stdout: '{"ok":false,"error":"没配端点"}\n' });

    const result = await callPluginTool({ plugin: PLUGIN, runner, ...OPTIONS }, 'x', {});

    expect(result.ok).toBe(false);
    expect(result.output).toContain('没配端点');
  });

  it('一行结果都没吐——算失败，且要说得出它退出码是几', async () => {
    const { runner } = runnerOf({ stdout: '什么都没说\n', exitCode: 3 });

    const result = await callPluginTool({ plugin: PLUGIN, runner, ...OPTIONS }, 'x', {});

    expect(result.ok).toBe(false);
    expect(result.output).toContain('3');
  });

  it('超时要与"跑失败"分得开', async () => {
    const { runner } = runnerOf({ stdout: '', timedOut: true, exitCode: null });

    const result = await callPluginTool({ plugin: PLUGIN, runner, ...OPTIONS }, 'x', {});

    expect(result.ok).toBe(false);
    expect(result.output).toContain('超时');
  });

  it('进程压根没起来——理由要原样带出去', async () => {
    const { runner } = runnerOf({ spawnError: 'ENOENT: node', exitCode: null });

    const result = await callPluginTool({ plugin: PLUGIN, runner, ...OPTIONS }, 'x', {});

    expect(result.ok).toBe(false);
    expect(result.output).toContain('ENOENT');
  });
});
