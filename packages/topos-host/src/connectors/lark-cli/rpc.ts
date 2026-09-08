import { readDisabledCapabilities } from '../../capability-state.js';
import { capabilityEnabledSet } from '../../host-capabilities.js';
import { clearLarkProfile } from './cleanup.js';
import { larkProfile } from './client.js';
import { join } from 'node:path';
import {
  readMcpConfig,
  updateMcpConfig,
  upsertMcpServer,
  setMcpServerEnabled,
  stableJson,
} from '@topos/plugin-mcp';
import type { ToposHost } from '../../host.js';
import { managedControl } from '../managed-control.js';
import {
  closeManagedSessions,
  managedGeneration,
  assertManagedGeneration,
} from '../managed-session.js';
import { LarkSetup } from './setup.js';

const disposed = new WeakSet<ToposHost>();
const setups = new WeakMap<ToposHost, LarkSetup>();
export async function handleLarkSetup(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const current = setups.get(host);
  if (method === 'mcp.feishu-status') {
    return current?.status() ?? null;
  }
  if (method === 'mcp.feishu-cancel') {
    await current?.cancel(String(params.id));
    return current?.status() ?? null;
  }
  if (method !== 'mcp.feishu-connect') {
    throw new Error('未知的飞书连接操作。');
  }
  return managedControl(host, () => startSetup(host));
}

async function startSetup(host: ToposHost) {
  await assertLarkEnabled(host);
  const current = setups.get(host);
  if (current?.status()) {
    await current.cancel(current.status()!.id);
  }
  const root = join(host.process.home, 'users', host.userId, 'integrations');
  const generation = managedGeneration(root, 'managed-feishu-cli');
  const original = (await readMcpConfig(host.process.docs)).servers.find(
    (one) => one.id === 'managed-feishu-cli',
  );
  const setup = new LarkSetup(root, (draft, signal, commit) =>
    managedControl(host.process.docs, async () => {
      signal.throwIfAborted();
      await assertLarkEnabled(host);
      if (disposed.has(host)) {
        throw new Error('应用已关闭。');
      }
      assertManagedGeneration(root, draft.id, generation);
      await closeManagedSessions(root, draft.id);
      await updateMcpConfig(host.process.docs, (config) => {
        signal.throwIfAborted();
        const saved = config.servers.find((one) => one.id === draft.id);
        if (stableJson(saved ?? null) !== stableJson(original ?? null)) {
          throw new Error('连接器配置已变化，请重新连接。');
        }
        commit();
        return setMcpServerEnabled(upsertMcpServer(config, draft), draft.id, true);
      });
      if (original?.transport === 'stdio' && original.command === 'topos-managed:feishu-cli') {
        await clearLarkProfile(root, larkProfile(original)).catch(() => undefined);
      }
    }),
  );
  if (disposed.has(host)) {
    throw new Error('应用已关闭。');
  }
  setups.set(host, setup);
  return setup.start();
}

export function stopLarkSetup(host: ToposHost): void {
  disposed.add(host);
  setups.get(host)?.stop();
}
export async function cancelLarkSetup(host: ToposHost): Promise<void> {
  const setup = setups.get(host);
  const state = setup?.status();
  if (state) {
    await setup?.cancel(state.id);
  }
}

async function assertLarkEnabled(host: ToposHost): Promise<void> {
  const enabled = capabilityEnabledSet({
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
  if (!enabled.has('mcp')) {
    throw new Error('MCP 能力已停用，请启用后重新连接飞书。');
  }
}
