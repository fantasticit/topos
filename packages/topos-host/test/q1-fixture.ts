import type { Q1RpcResults } from '@test/q1-rpc-types.js';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openSessionLog } from '@topos/core';
import type { HostOptions } from '@/host-options.js';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
export async function q1Fixture(options: Partial<HostOptions> = {}) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-q1-'));
  const host = new ToposHost({ home, homedir: path.join(home, 'home'), ...options });
  await host.createWorkspace('one', '甲');
  await host.createSession('source', 'one');
  const workspace = await host.workspaceOf('one');
  const log = openSessionLog({ store: workspace.events, sessionId: 'source' });
  await log.append([
    { type: 'user.message', text: '先设计功能', inputId: 'input-1' },
    { type: 'assistant.message', text: '保留第一轮回答' },
    { type: 'user.message', text: '再实现能力', inputId: 'input-2' },
    { type: 'assistant.message', text: '第二轮回答' },
  ]);
  const ref = { workspaceId: 'one', sessionId: 'source' };
  const rpc = async <M extends keyof Q1RpcResults>(
    method: M,
    params: Record<string, unknown> = {},
  ): Promise<Q1RpcResults[M]> => {
    const result = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
    if ('error' in result) {
      throw Object.assign(new Error(String(result.error.message)), result.error);
    }
    return result.result as Q1RpcResults[M];
  };
  return {
    host,
    home,
    log,
    ref,
    rpc,
    dispose: async () => {
      await host.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}
