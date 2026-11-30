import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { ModelTransport } from '@topos/core';
import { dispatchControl, ToposHost } from '@topos/host';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import {
  activatePlugin,
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { installPluginCatalog } from '../../packages/topos-host/src/plugin-catalog-rpc.ts';
import { prepareSession, workspaceId, sessionId } from './host.ts';

type Companion = { id: string; name: string; revision: number; canonicalSessionId: string };
async function activateCapabilityPlugins() {
  const registry = createPluginContributionRegistry();
  const catalog: PluginRuntimeCatalogEntry[] = [];
  for (const name of ['work', 'subagent', 'team', 'companions']) {
    const root = new URL(`../../packages/topos-plugin-${name}/`, import.meta.url);
    const manifest = parseToposPluginManifest(
      await readFile(new URL('package.json', root), 'utf8'),
    );
    const entry = manifest.runtime.entry.replace(/^dist\//u, 'src/').replace(/\.js$/u, '.ts');
    const { default: plugin } = (await import(new URL(entry, root).href)) as {
      default: ToposPluginModule;
    };
    await activatePlugin({ ...plugin, manifest, generation: 1, contributionSink: registry });
    catalog.push({
      manifest,
      source: 'bundled',
      state: 'active',
      nativeCapabilities: [],
      packageRoot: root.pathname,
      digest: `sha256:${'1'.repeat(64)}`,
    });
  }
  return { registry, catalog };
}

export async function capabilityFixture(home: string) {
  const { registry, catalog } = await activateCapabilityPlugins();
  const requests: string[][] = [];
  const transport: ModelTransport = {
    id: 'capability-bdd',
    async *stream(request) {
      requests.push((request.tools ?? []).map((tool) => tool.name));
      yield { type: 'message_start', messageId: `m-${requests.length}` };
      yield { type: 'text_delta', text: '已核对' };
      yield { type: 'stop', reason: 'end_turn' };
    },
  };
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    transport,
    pluginContributions: registry,
    deferPluginBackgroundServices: true,
    // 无实际命令调用，沙箱接缝仅用于确定性的工具可用性探测。
    sandbox: {
      confine: (argv) => ({
        backend: 'fixture',
        argv,
        enforcement: 'full',
        denialSignatures: [],
        runnerFailureRules: [],
      }),
    },
  });
  installPluginCatalog(host, catalog);
  await prepareSession(host);
  const call = async (method: string, params: Record<string, unknown> = {}) => {
    const result = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 'capabilities',
      method: 'plugin.call',
      params: { pluginId: '@topos/plugin-companions', method, params: { workspaceId, ...params } },
    });
    assert.ok('result' in result, JSON.stringify(result));
    return result.result;
  };
  const sidebar = (await call('companions.sidebar')) as { items: { key: string }[] };
  const a = (await call('companions.get', { id: sidebar.items[0]!.key })) as Companion;
  const b = (await call('companions.create', {
    name: '另一个伙伴',
    requestId: 'second',
  })) as Companion;
  async function run(id: string) {
    const count = requests.length;
    let running = false;
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const completion = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const off = host.onEnvelope((event) => {
      if (event.type !== 'status' || event.sessionId !== id) {
        return;
      }
      if (event.phase === 'running') {
        running = true;
      }
      if (running && event.phase === 'idle') {
        resolve();
      }
      if (event.phase === 'error') {
        reject(new Error(JSON.stringify(event)));
      }
    });
    try {
      await host.submit(id, '核对工具', 'workspace-write');
      await completion;
      assert.equal(requests.length, count + 1);
      return requests.at(-1)!;
    } finally {
      off();
    }
  }
  return { host, a, b, call, run, ordinary: sessionId };
}
export type CapabilityFixture = Awaited<ReturnType<typeof capabilityFixture>>;
