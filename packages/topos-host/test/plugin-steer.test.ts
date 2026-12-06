/**
 * **插话（U08）穿过插件按轮认领的一轮**：认领者交回了插话入口，`session.steer` 当场转交并按它的
 * 答复回 `accepted`；收下即在这一轮的帧序里发一条标了插话的用户那一句。认领者没交入口、或答不收、
 * 或这一轮已收场，一律 `accepted: false`——调用方据此改走排队。
 *
 * 夹具中性：示例认领插件只认领以「交给插件」开头的一句；断言落在答复、转交与帧上，不断言文案。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  sessionInputContribution,
  type PluginIdentity,
  type PluginSessionSteerInput,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { createPluginSessionControl } from '@/plugin-session-control.js';

import { provisionModel, withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const CLAIMER: PluginIdentity = { id: '@fixture/claimer', version: '0.0.1', generation: 1 };
const CATALOG = syntheticPluginCatalog([
  syntheticPluginManifest({ id: CLAIMER.id, key: 'claimer' }),
]);
const SESSION = { sessionId: 's1', workspaceId: 'w1' };

function fixture(steer?: (input: PluginSessionSteerInput) => Promise<boolean>) {
  const registry = createPluginContributionRegistry();
  registry.register(
    CLAIMER,
    'session-input',
    'main',
    sessionInputContribution({
      async claim(context) {
        if (!context.input.text.startsWith('交给插件')) {
          return { kind: 'unclaimed' };
        }
        return steer === undefined
          ? { kind: 'claimed', start: () => undefined }
          : { kind: 'claimed', start: () => undefined, steer };
      },
    }),
  );
  return registry;
}

async function rpc(host: ToposHost, method: string, params: Record<string, unknown>) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
  return response.result as Record<string, unknown>;
}

async function prepared(host: ToposHost) {
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await provisionModel(host);
  await host.createSession('s1', 'w1');
  const steers: { runId: string }[] = [];
  const statuses: { phase?: string; steerable?: boolean }[] = [];
  const emit = host.emitFrame.bind(host);
  vi.spyOn(host, 'emitFrame').mockImplementation((sessionId, frame) => {
    const event = frame.kind === 'event' ? (frame.event as { delivery?: string }) : undefined;
    if (event?.delivery === 'steer') {
      steers.push({ runId: frame.runId });
    }
    emit(sessionId, frame);
  });
  host.onEnvelope((envelope) => {
    const body = envelope as { type?: string; phase?: string; steerable?: boolean };
    if (body.type === 'status') {
      statuses.push(body);
    }
  });
  await rpc(host, 'session.submit', {
    sessionId: 's1',
    text: '交给插件：改文档',
    sandboxMode: 'read-only',
  });
  return { steers, statuses };
}

const steerOnce = (host: ToposHost, text: string) =>
  rpc(host, 'session.steer', { sessionId: 's1', text });

describe('插件按轮认领的一轮收插话', () => {
  it('认领者收下：答 accepted、转交原文、帧在这一轮里；收场后不再收', async () => {
    const delivered: PluginSessionSteerInput[] = [];
    const registry = fixture(async (input) => {
      delivered.push(input);
      return true;
    });
    await withHost(
      async (host) => {
        const { steers, statuses } = await prepared(host);
        expect(statuses.find((one) => one.phase === 'running')?.steerable).toBe(true);

        expect(await steerOnce(host, '只改 docs 目录')).toEqual({ accepted: true });
        expect(delivered.map((one) => one.text)).toEqual(['只改 docs 目录']);
        expect(steers).toHaveLength(1);
        expect(steers[0]!.runId).not.toMatch(/^user-/);

        createPluginSessionControl(host, CLAIMER).setPhase(SESSION, 'idle');
        expect(await steerOnce(host, '晚了')).toEqual({ accepted: false });
        expect(delivered).toHaveLength(1);
      },
      { driver: async () => undefined, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('认领者答不收：accepted false，不发帧', async () => {
    const registry = fixture(async () => false);
    await withHost(
      async (host) => {
        const { steers } = await prepared(host);
        expect(await steerOnce(host, '换个方向')).toEqual({ accepted: false });
        expect(steers).toEqual([]);
      },
      { driver: async () => undefined, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('认领者没交插话入口：状态不带 steerable，插话一律不收', async () => {
    const registry = fixture();
    await withHost(
      async (host) => {
        const { statuses } = await prepared(host);
        expect(statuses.find((one) => one.phase === 'running')).not.toHaveProperty('steerable');
        expect(await steerOnce(host, '换个方向')).toEqual({ accepted: false });
      },
      { driver: async () => undefined, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });
});
