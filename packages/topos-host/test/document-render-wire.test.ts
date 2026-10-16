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
}

function fakeRenderer(status: DocumentRenderStatus): FakeRenderer {
  const converted: string[] = [];
  const renderer: FakeRenderer = {
    converted,
    statusCalls: 0,
    status: async () => {
      renderer.statusCalls += 1;
      return status;
    },
    refresh: () => undefined,
    supports: () => true,
    toPdf: async (input) => {
      if (!status.available) {
        throw new Error(status.message);
      }
      converted.push(input.name);
      return new TextEncoder().encode('%PDF-1.4 fake');
    },
    render: async () => ({ totalPages: 0, pages: [] }),
  };
  return renderer;
}

async function withDaemon(
  options: Parameters<typeof startDaemon>[0],
  run: (daemon: Awaited<ReturnType<typeof startDaemon>>) => Promise<void>,
): Promise<void> {
  const home = await tempHome();
  const daemon = await startDaemon({ target: { home, userId: 'local' }, ...options });
  try {
    await run(daemon);
  } finally {
    await daemon.stop();
    try {
      await waitForAuditCleanup();
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }
}

async function previewDocx(host: Awaited<ReturnType<typeof startDaemon>>['host']) {
  const stored = await host.process.blobs.put(new TextEncoder().encode('office'));
  return host.process.preview.preview({
    kind: 'document',
    mediaType: DOCX,
    name: 'report.docx',
    bytes: stored.bytes,
    digest: 'e'.repeat(64),
    locator: stored.locator,
  });
}

describe('桌面组合根的文档渲染器', () => {
  it('产线路径不注入任何东西也具体化一个渲染器，并注册 Office 预览提供方', async () => {
    await withDaemon({}, async (daemon) => {
      expect(daemon.host.documentRender).not.toBeUndefined();
      expect(daemon.host.process.preview.providers).toContain('libreoffice-pdf@1');
    });
  });

  it('Office 预览的转换走的就是宿主持有的那一个渲染器实例', async () => {
    // 工厂每调一次造一个新实例：若组合根为预览另造一个，这里数得出来。
    const made: FakeRenderer[] = [];
    const factory = () => {
      const one = fakeRenderer({ available: true, version: '24.8', executable: '/lo' });
      made.push(one);
      return one;
    };
    await withDaemon({ documentRender: factory }, async (daemon) => {
      const outcome = await previewDocx(daemon.host);

      expect(made).toHaveLength(1);
      expect(daemon.host.documentRender).toBe(made[0]);
      expect(made[0]?.converted).toEqual(['report.docx']);
      expect(outcome.preview?.resource?.mediaType).toBe('application/pdf');
    });
  });

  it('渲染器不可用时预览如实降级为 provider-failed，原因是渲染器那句话', async () => {
    const renderer = fakeRenderer(UNAVAILABLE);
    await withDaemon({ documentRender: () => renderer }, async (daemon) => {
      const outcome = await previewDocx(daemon.host);

      expect(outcome.degraded).toBe('provider-failed');
      expect(outcome.failure).toBe(UNAVAILABLE.available ? '' : UNAVAILABLE.message);
    });
  });
});

describe('「插件」页上申请了文档渲染的插件', () => {
  const ASKER = '@fixture/document-render-asker';
  const BYSTANDER = '@fixture/bystander';
  const catalog = syntheticPluginCatalog([
    syntheticPluginManifest({ id: ASKER, key: 'asker' }),
    syntheticPluginManifest({ id: BYSTANDER, key: 'bystander' }),
  ]);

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
