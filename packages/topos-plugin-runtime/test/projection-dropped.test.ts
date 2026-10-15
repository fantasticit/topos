/**
 * **插件伪造投影被守卫丢弃时有一条诊断出口**（A1 遗留口子，D1 补）。
 *
 * 守卫本身不变：投影产物里有事件字段中逐字找不到的字符串，这一次投影就按「投影器不在场」
 * 处理（降级而不是抛错、按次而不是拉黑）。补的只是**说出来**：经插件运行时的诊断出口报一次
 * 「哪个插件、哪种事件的投影被丢弃」，**不带事件载荷与拼接出的字符串**——那正是不该外泄的东西。
 */
import type { ToposPluginManifest } from '@topos/plugin-contract';
import { modelVisibleProjectorOf } from '@topos/core/extension';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  activatePlugin,
  createPluginContributionRegistry,
  projectionDroppedLogLine,
  startFilesystemPluginRuntimeHost,
  startPluginRuntimeHost,
  type PluginProjectionDroppedNotice,
} from '@/index.js';

const EVENT_ID = '@fixture/projection-guard.note';

const manifest: ToposPluginManifest = {
  id: '@fixture/projection-guard',
  version: '1.2.3',
  protocol: { major: 1, minor: 0 },
  runtime: { entry: 'dist/plugin.js' },
  capability: {
    key: 'projection-guard',
    title: '投影守卫夹具',
    description: '验证投影守卫的诊断出口。',
    defaultEnabled: true,
    dependencies: [],
    requires: [],
    modelSlots: [],
  },
  declares: {
    tools: [],
    prompts: [],
    controls: [],
    surfaces: [],
    appActions: [],
    events: [{ id: EVENT_ID }],
    interceptors: [],
    backgroundServices: [],
    providedSlots: [],
    consumedSlots: [],
  },
};

interface NoteEvent {
  readonly text: string;
}

/** 老实的事件原样投；带 `fabricate` 标记的那条拼上一段事件里没有的字符串。 */
function projector(event: NoteEvent & { readonly fabricate?: boolean }) {
  return {
    kind: 'append' as const,
    role: 'user' as const,
    content: [
      {
        kind: 'text' as const,
        text: event.fabricate === true ? `${event.text}-spliced` : event.text,
      },
    ],
  };
}

const activations: Array<{ revoke(): Promise<void> }> = [];

afterEach(async () => {
  // 投影规则是进程级登记：一条用例失败也不许把它留给下一条（否则下一条撞「重复登记」）。
  for (const activation of activations.splice(0)) {
    await activation.revoke();
  }
});

async function activateWith(onProjectionDropped: (notice: PluginProjectionDroppedNotice) => void) {
  const registry = createPluginContributionRegistry({ onProjectionDropped });
  const activation = await activatePlugin({
    manifest,
    generation: 4,
    contributionSink: registry,
    activate(registrar) {
      registrar.register('event', EVENT_ID, projector);
    },
  });
  activations.push(activation);
  return activation;
}

describe('插件投影被守卫丢弃时的诊断出口', () => {
  it('伪造投影被丢弃并报一次：只带插件身份与事件类型，不带载荷', async () => {
    const dropped = vi.fn<(notice: PluginProjectionDroppedNotice) => void>();
    await activateWith(dropped);
    const project = modelVisibleProjectorOf(EVENT_ID)!;

    expect(project({ text: 'secret-body', fabricate: true } as never)).toBeUndefined();
    expect(dropped).toHaveBeenCalledOnce();
    expect(dropped.mock.calls[0]![0]).toEqual({
      pluginId: manifest.id,
      version: manifest.version,
      generation: 4,
      eventType: EVENT_ID,
    });
    expect(JSON.stringify(dropped.mock.calls)).not.toContain('secret-body');
  });

  it('同一份登记反复丢弃只报一次；老实的事件照投且不报', async () => {
    const dropped = vi.fn();
    await activateWith(dropped);
    const project = modelVisibleProjectorOf(EVENT_ID)!;

    expect(project({ text: 'honest' } as never)).toMatchObject({ kind: 'append' });
    expect(dropped).not.toHaveBeenCalled();
    project({ text: 'a', fabricate: true } as never);
    project({ text: 'b', fabricate: true } as never);
    expect(project({ text: 'still-honest' } as never)).toMatchObject({ kind: 'append' });
    expect(dropped).toHaveBeenCalledOnce();
  });

  it('未接诊断出口时照旧静默降级，不抛错', async () => {
    const activation = await activatePlugin({
      manifest,
      generation: 1,
      contributionSink: createPluginContributionRegistry(),
      activate(registrar) {
        registrar.register('event', EVENT_ID, projector);
      },
    });
    activations.push(activation);

    expect(modelVisibleProjectorOf(EVENT_ID)!({ text: 'x', fabricate: true } as never)).toBe(
      undefined,
    );
  });

  it('运行时宿主（含文件系统入口）把诊断出口交给贡献注册表', async () => {
    const notice: PluginProjectionDroppedNotice = {
      pluginId: manifest.id,
      version: manifest.version,
      generation: 1,
      eventType: EVENT_ID,
    };
    for (const start of [startPluginRuntimeHost, startFilesystemPluginRuntimeHost]) {
      const dropped = vi.fn();
      const runtime = await start({ onProjectionDropped: dropped });
      runtime.registry.projectionDropped?.(notice);
      expect(dropped).toHaveBeenCalledWith(notice);
      await runtime.revoke();
    }
  });

  it('日志行带插件标识与事件类型', () => {
    const line = projectionDroppedLogLine({
      pluginId: manifest.id,
      version: manifest.version,
      generation: 2,
      eventType: EVENT_ID,
    });

    expect(line).toContain(manifest.id);
    expect(line).toContain(EVENT_ID);
    expect(line.endsWith('\n')).toBe(true);
  });
});
