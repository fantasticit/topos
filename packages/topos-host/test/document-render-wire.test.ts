/**
 * **文档渲染器在桌面组合根上的接线**（`topos-office-render` tasks 5.1–5.3）。
 *
 * 从前的 `office-preview-wire.test.ts` 是「手传一个假转换器进 `startDaemon`」——测的是用例
 * 自己传进去的东西，产线上那一行从来没人传。这里改为注入**渲染器工厂**（探测结果由假渲染器
 * 的 `status()` 给出），并断言三件事：
 *
 *  1. 产线路径（不注入）真的具体化了一个渲染器并注册了 Office 预览提供方；
 *  2. Office 预览的转换走的就是 `host.documentRender` 这一个实例；
 *  3. 「插件」页那一行的 `needsConfig` 由同一个实例的状态给出，只落在申请了它的插件上。
 */
import { rm } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import type { DocumentRenderer, DocumentRenderStatus } from '@topos/document-render';
import { runContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import { writeDisabledCapabilities } from '@/capability-state.js';
import type { ToposHost } from '@/host.js';
import { startDaemon } from '@/main.js';

import { waitForAuditCleanup } from '@/../test/setup-audit-cleanup.js';
import { tempHome, withHost } from '@/../test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@/../test/synthetic-plugin.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const UNAVAILABLE: DocumentRenderStatus = {
  available: false,
  reason: 'not-installed',
  message: '尚未找到 LibreOffice。',
};

interface FakeRenderer extends DocumentRenderer {
  readonly converted: string[];
  statusCalls: number;
  /** 转换在这道闸上等着，直到用例放行。 */
  release(): void;
}

function fakeRenderer(status: DocumentRenderStatus, holdConversion = false): FakeRenderer {
  const converted: string[] = [];
  let open: () => void = () => undefined;
  const gate = holdConversion
    ? new Promise<void>((resolve) => {
        open = resolve;
      })
    : Promise.resolve();
  const renderer: FakeRenderer = {
    converted,
    statusCalls: 0,
    release: () => open(),
    status: async () => {
      renderer.statusCalls += 1;
      return status;
    },
    refresh: () => undefined,
    supports: () => true,
    peekPdf: async (input) =>
      converted.includes(input.name) ? new TextEncoder().encode('%PDF-1.4 fake') : undefined,
    toPdf: async (input) => {
      if (!status.available) {
        throw new Error(status.message);
      }
      await gate;
      converted.push(input.name);
      return new TextEncoder().encode('%PDF-1.4 fake');
    },
    render: async () => ({ totalPages: 0, pages: [] }),
  };
  return renderer;
}

const ASKER = '@fixture/document-render-asker';
const BYSTANDER = '@fixture/bystander';
const catalog = syntheticPluginCatalog([
  syntheticPluginManifest({ id: ASKER, key: 'asker' }),
  syntheticPluginManifest({ id: BYSTANDER, key: 'bystander' }),
]);

/** 一个声明了 `platformNeeds.documentRender` 的运行贡献（宿主只认这个通用声明）。 */
function registry() {
  const contributions = createPluginContributionRegistry();
  contributions.register(
    { id: ASKER, version: '0.0.1', generation: 1 },
    'run',
    'asker',
    runContribution({ platformNeeds: { documentRender: true }, materialize: () => ({}) }),
  );
  return contributions;
}

async function previewDocx(host: ToposHost, name = 'report') {
  const stored = await host.process.blobs.put(new TextEncoder().encode('office'));
  return host.process.preview.preview({
    kind: 'document',
    mediaType: DOCX,
    name,
    bytes: stored.bytes,
    digest: 'e'.repeat(64),
    locator: stored.locator,
  });
}

async function withRenderingHost(
  factory: () => DocumentRenderer,
  run: (host: ToposHost) => Promise<void>,
  seed?: (home: string) => Promise<void>,
): Promise<void> {
  await withHost(run, {
    pluginCatalog: catalog,
    pluginContributions: registry(),
    documentRender: factory,
    ...(seed === undefined ? {} : { seed }),
  });
}

describe('桌面组合根的文档渲染器', () => {
  it('产线路径不注入任何东西也具体化一个渲染器，并注册 Office 预览提供方', async () => {
    const home = await tempHome();
    const daemon = await startDaemon({ target: { home, userId: 'local' } });
    try {
      expect(daemon.host.documentRender).not.toBeUndefined();
      expect(daemon.host.process.preview.providers).toContain('libreoffice-pdf@1');
    } finally {
      await daemon.stop();
      try {
        await waitForAuditCleanup();
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    }
  });

  it('预览不等转换（发布时取的就是这一份）：先答生成中、后台转，转好后命中宿主那一个实例', async () => {
    // 工厂每调一次造一个新实例：若组合根为预览另造一个，这里数得出来。
    const made: FakeRenderer[] = [];
    const factory = () => {
      const one = fakeRenderer({ available: true, version: '24.8', executable: '/lo' }, true);
      made.push(one);
      return one;
    };
    await withRenderingHost(factory, async (host) => {
      // 转换被闸住：预览照样立刻返回（降级），不等它。
      const first = await previewDocx(host);
      expect(first.degraded).toBe('provider-failed');
      expect(made).toHaveLength(1);
      expect(host.documentRender).toBe(made[0]);

      made[0]?.release();
      // 名字里没有扩展名：按媒体类型补上 .docx 再交给渲染器。
      await expect.poll(() => made[0]?.converted).toEqual(['report.docx']);
      const second = await previewDocx(host);
      expect(second.preview?.resource?.mediaType).toBe('application/pdf');
    });
  });

  it('「文档渲染」插件停用时，预览路径上不起转换', async () => {
    const renderer = fakeRenderer({ available: true, version: '24.8', executable: '/lo' });
    await withRenderingHost(
      () => renderer,
      async (host) => {
        await writeDisabledCapabilities(host.process.docs, new Set(['asker']));
        const outcome = await previewDocx(host);

        expect(outcome.degraded).toBe('provider-failed');
        expect(renderer.statusCalls).toBe(0);
        expect(renderer.converted).toEqual([]);
      },
    );
  });

  it('渲染器不可用时预览如实降级为 provider-failed，原因是渲染器那句话', async () => {
    const renderer = fakeRenderer(UNAVAILABLE);
    await withRenderingHost(
      () => renderer,
      async (host) => {
        const outcome = await previewDocx(host);

        expect(outcome.degraded).toBe('provider-failed');
        expect(outcome.failure).toBe(UNAVAILABLE.available ? '' : UNAVAILABLE.message);
      },
    );
  });
});

describe('「插件」页上申请了文档渲染的插件', () => {
  async function needsConfigByPlugin(renderer: DocumentRenderer | undefined) {
    return withHost(
      async (host) => {
        const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'plugin.list' });
        if (!('result' in reply)) {
          throw new Error('plugin.list 没有回结果');
        }
        const rows = reply.result as readonly {
          readonly id: string;
          readonly enablement: { readonly needsConfig?: string };
        }[];
        return Object.fromEntries(rows.map((row) => [row.id, row.enablement.needsConfig]));
      },
      {
        pluginCatalog: catalog,
        pluginContributions: registry(),
        ...(renderer === undefined ? {} : { documentRender: () => renderer }),
      },
    );
  }

  it('不可用 → 申请者那一行带上渲染器给的原因，旁人不受影响', async () => {
    const rows = await needsConfigByPlugin(fakeRenderer(UNAVAILABLE));

    expect(rows[ASKER]).toBe(UNAVAILABLE.available ? '' : UNAVAILABLE.message);
    expect(rows[BYSTANDER]).toBeUndefined();
  });

  it('可用 → 没有 needsConfig（缺省态不摆标记）', async () => {
    const rows = await needsConfigByPlugin(
      fakeRenderer({ available: true, version: '24.8', executable: '/lo' }),
    );

    expect(rows[ASKER]).toBeUndefined();
  });

  it('宿主根本没有渲染器 → 申请者那一行仍说明功能不会出现', async () => {
    const rows = await needsConfigByPlugin(undefined);

    expect(typeof rows[ASKER]).toBe('string');
    expect(rows[BYSTANDER]).toBeUndefined();
  });
});
