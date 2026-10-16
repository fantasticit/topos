/**
 * **文档渲染在桌面宿主上真的到了模型面前**（`topos-office-render` tasks 4.2 / 5.1 / 5.5 / 5.6）。
 *
 * 用真实发行目录里的 `@topos/plugin-document-render`，宿主注入一个**真的**渲染器
 * （`createDocumentRenderer`：缓存、页图落点都是产线那一份），只把两样主机事实换成替身——
 * 探测结果与 LibreOffice / PDFium 两步。断言三件事：
 *
 *  1. 渲染器可用 → `render_document` 在模型请求的工具表上；不可用 → 不在，提示词也不提；
 *  2. 工具用的就是宿主那一个实例（预览也用它，见 `@topos/host` 的 wire 用例）；
 *  3. **`Read` 读得到工具返回的页图路径**——页图在数据根的缓存目录，不在工作区；将来
 *     `Read` 收紧时整条链会静默断掉，这一条就是为那一天留的。
 */
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import {
  createDocumentRenderer,
  documentRenderCacheRoot,
  encodePng,
  type DocumentRenderer,
} from '@topos/document-render';

import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const PDF = new TextEncoder().encode('%PDF-1.4 fixture');
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-document-render']));
});

afterAll(async () => {
  await plugins?.dispose();
});

interface Counted extends DocumentRenderer {
  renderCalls: number;
}

/** 真渲染器 + 两样替身：探测结果（可用与否）、PDF→PNG 那一步（一张 4×3 的白图）。 */
function rendererFactory(available: boolean, made: Counted[]) {
  return (context: { readonly home: string }): DocumentRenderer => {
    const real = createDocumentRenderer({
      cacheRoot: documentRenderCacheRoot(context.home),
      locate: async () =>
        available
          ? { kind: 'found', executable: '/lo/soffice', source: 'standard' }
          : { kind: 'not-found' },
      createConverter: () => ({
        version: async () => 'LibreOffice 24.8.4.2 fixture',
        toPdf: async () => PDF,
      }),
      rasterizer: {
        countPages: async () => 2,
        rasterize: async (_pdf, request) => ({
          totalPages: 2,
          pages: (request.pages ?? [1, 2]).map((page) => ({
            page,
            width: 4,
            height: 3,
            png: encodePng({ width: 4, height: 3, pixels: new Uint8Array(4 * 3 * 4).fill(255) }),
          })),
        }),
      },
    });
    const counted: Counted = {
      ...real,
      renderCalls: 0,
      render: async (request) => {
        counted.renderCalls += 1;
        return real.render(request);
      },
    };
    made.push(counted);
    return counted;
  };
}

interface ToolResultPart {
  readonly kind: string;
  readonly callId: string;
  readonly output: string;
  readonly isError: boolean;
}

/** 某次请求里某个调用的工具结果（只看 `tool_result`，不扫整份提示词）。 */
function toolResultOf(
  request: TransportRequest | undefined,
  callId: string,
): ToolResultPart | undefined {
  for (const message of request?.messages ?? []) {
    const content = (message as { content?: unknown }).content;
    for (const part of Array.isArray(content) ? (content as ToolResultPart[]) : []) {
      if (part.kind === 'tool_result' && part.callId === callId) {
        return part;
      }
    }
  }
  return undefined;
}

/** `render_document` 回执里第 1 页的页图路径。 */
function pagePathIn(request: TransportRequest | undefined): string {
  return /(\/\S+?page-1\.png)/u.exec(toolResultOf(request, 'render-1')?.output ?? '')?.[1] ?? '';
}

/** 第一轮调 `render_document`，第二轮拿回执里的页图路径去 `Read`，第三轮收尾。 */
function scriptedTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  function* call(id: string, name: string, input: unknown): Generator<ModelStreamChunk> {
    yield { type: 'tool_call_start', callId: id, name };
    yield { type: 'tool_call_input_delta', callId: id, partialJson: JSON.stringify(input) };
    yield { type: 'tool_call_end', callId: id };
    yield { type: 'stop', reason: 'tool_use' };
  }
  return {
    id: 'document-render-script',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const index = requests.length;
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(index)}` };
      const tools = (request.tools ?? []).map((tool) => tool.name);
      if (index === 0 && tools.includes('render_document')) {
        yield* call('render-1', 'render_document', { path: 'deck.pdf', pages: '1' });
      } else if (index === 1) {
        const page = pagePathIn(request) || 'missing';
        yield* call('read-1', 'Read', { path: page });
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function runOnce(available: boolean) {
  const transport = scriptedTransport();
  const made: Counted[] = [];
  let cacheRoot = '';
  let pageSize: number | undefined;
  let documentRender: unknown;
  await withHost(
    async (host: ToposHost) => {
      cacheRoot = documentRenderCacheRoot(host.process.home);
      documentRender = host.documentRender;
      await provisionModel(host);
      await openWorkspace(host);
      await writeFile(path.join((await host.workspaceOf('w1')).scope.root, 'deck.pdf'), PDF);
      await host.createSession('s-render', 'w1');
      await host.submit('s-render', '核对一下第一页', 'read-only');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
      const page = pagePathIn(transport.requests[1]);
      pageSize = page === '' ? undefined : (await stat(page)).size;
    },
    {
      transport,
      pluginCatalog: plugins.host.catalog,
      pluginContributions: plugins.host.registry,
      documentRender: rendererFactory(available, made),
    },
  );
  return { transport, made, cacheRoot, pageSize, documentRender };
}

describe('render_document 在桌面宿主上', () => {
  it('渲染器可用 → 工具在模型手上，用的就是宿主那一个实例，只读运行也能用', async () => {
    const { transport, made, documentRender } = await runOnce(true);
    const names = (transport.requests[0]?.tools ?? []).map((tool) => tool.name);

    expect(names).toContain('render_document');
    expect(made).toHaveLength(1);
    expect(documentRender).toBe(made[0]);
    expect(made[0]?.renderCalls).toBe(1);
  });

  it('Read 读得到工具返回的页图路径（页图在数据根的缓存目录，不在工作区）', async () => {
    const { transport, cacheRoot, pageSize } = await runOnce(true);
    const page = pagePathIn(transport.requests[1]);
    const readBack = toolResultOf(transport.requests[2], 'read-1');

    expect(path.relative(cacheRoot, page).startsWith('..')).toBe(false);
    // 「读得到」= `Read` 过了路径闸并真的取到了字节：要么成功（多模态那一刀落地之后），
    // 要么按二进制如实报出它取到的字节数——被闸拦下的回执里不会有这个数。
    expect(pageSize).toBeGreaterThan(0);
    expect(
      readBack?.isError === false || readBack?.output.includes(String(pageSize)) === true,
    ).toBe(true);
  });

  it('渲染器不可用 → 工具不在表上，提示词里一个字都不提', async () => {
    const { transport } = await runOnce(false);
    const first = transport.requests[0];

    expect((first?.tools ?? []).map((tool) => tool.name)).not.toContain('render_document');
    expect(JSON.stringify(first?.messages ?? [])).not.toContain('render_document');
  });
});
