import { describe, expect, it, vi } from 'vitest';
import type { ProcessRunResult } from '@topos/core';
import { createExecutionRunner } from '@/native/execution-runner.js';
import { saveExecutionResources } from '@/native/resource-policy.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';

const result: ProcessRunResult = {
  exitCode: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  outputTruncated: false,
};
describe('真实命令资源执行', () => {
  it('排队取消不启动进程，提高并发后排队项立即获得执行权', async () => {
    await withPreferenceHost(async (host, home) => {
      await saveExecutionResources(host, 0, { maxConcurrentCommands: 1 });
      const releases: (() => void)[] = [];
      const runner = createExecutionRunner(
        {
          run: async () =>
            new Promise<ProcessRunResult>((resolve) => {
              releases.push(() => resolve(result));
            }),
        },
        () => host,
      );
      const request = { argv: ['local-command'], cwd: home, env: {}, timeoutMs: 2000 };
      const first = runner.run(request);
      await vi.waitFor(() => expect(releases).toHaveLength(1));
      const abort = new AbortController();
      const cancelled = runner.run({ ...request, signal: abort.signal });
      abort.abort();
      await expect(cancelled).rejects.toThrow();
      expect(releases).toHaveLength(1);
      const second = runner.run(request);
      await saveExecutionResources(host, 1, { maxConcurrentCommands: 2 });
      await vi.waitFor(() => expect(releases).toHaveLength(2));
      for (const release of releases) {
        release();
      }
      await Promise.all([first, second]);
    });
  });
  it('真实宿主执行接缝收到已保存的线程策略，并保留显式环境', async () => {
    await withPreferenceHost(async (host, home) => {
      const request = {
        argv: [
          process.execPath,
          '-e',
          'process.stdout.write(process.env.VITEST_MAX_THREADS || "none")',
        ],
        cwd: home,
        env: {},
        timeoutMs: 2000,
      };
      expect((await host.process.runner.run(request)).stdout).toBe('none');
      await saveExecutionResources(host, 0, { capToolchainThreads: true });
      expect(Number((await host.process.runner.run(request)).stdout)).toBeGreaterThan(0);
      expect(
        (await host.process.runner.run({ ...request, env: { VITEST_MAX_THREADS: '7' } })).stdout,
      ).toBe('7');
    });
  });
});
