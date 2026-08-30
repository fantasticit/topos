import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { themesRoot } from '@topos/plugin-app-theme';
import { ToposHost } from '@/host.js';
import { createHostPluginRuntime } from '@/plugin-runtime.js';
import { hostControlFacts } from '@/plugin-adapter.js';
import { kernelPluginRuntimeRegistrarOf } from '@/kernel-plugins.js';
import type { AgentEnvelope } from '@/types.js';

async function changeUntilNoticed(
  noticed: Promise<unknown>,
  make: (seq: number) => void,
  /*
   * 两轮之间隔多久。**等的是真静默期的那一档时必须比它长**：合并的规则正是
   * "又来一下就重新计时"，探针比静默期密的话，它自己会把通知一直往后推——
   * 那是一个谁也等不到的死锁（真踩到过）。用注入定时器的那几条则相反，
   * 判据是"排上了"而不是"到点了"，越密越快。
   */
  tickMs = 25,
): Promise<void> {
  let done = false;
  const settle = (): void => {
    done = true;
  };
  void noticed.then(settle, settle);
  for (let seq = 1; !done; seq += 1) {
    make(seq);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, tickMs);
    });
  }
}

describe('宿主把主题目录的改动播给连着的客户端', () => {
  it('手动放进一个主题目录，客户端当场收到 configuration/desktop', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-skin-wire-'));
    const host = new ToposHost({ home, homedir: home });
    const contributions = await kernelPluginRuntimeRegistrarOf(host);
    const runtime = createHostPluginRuntime({
      process: host.process,
      adapters: { host: hostControlFacts(host) },
      registrar: {
        ...contributions,
        processLifecycles: contributions.processLifecycles.filter(
          (one) => one.pluginId === '@topos/plugin-app-theme',
        ),
      },
    });
    const installed = await runtime.installProcesses();
    try {
      const seen = new Promise<AgentEnvelope>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'configuration') {
            stop();
            resolve(envelope);
          }
        });
      });

      // 这一条走真的静默期（宿主没有注入定时器的口子），探针必须比它稀。
      await changeUntilNoticed(
        seen,
        (seq) => {
          fs.mkdirSync(path.join(themesRoot(home), `hand-made-${String(seq)}`), {
            recursive: true,
          });
        },
        400,
      );

      await expect(seen).resolves.toEqual({ type: 'configuration', namespace: 'desktop' });
    } finally {
      await installed.dispose();
      await host.disposeAsync();
      await rm(home, { recursive: true, force: true });
    }
  });
});
