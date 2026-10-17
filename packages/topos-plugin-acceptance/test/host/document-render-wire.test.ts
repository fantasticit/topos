/**
 * **文档渲染在桌面宿主上真的到了模型面前**（`topos-office-render` tasks 4.2 / 5.1 / 5.5 / 5.6，
 * 「平台侧重做」之后）。
 *
 * 真实发行目录里的 `@topos/plugin-document-render`，**渲染器由插件自己从进程上下文造**——宿主
 * 一个字都不知道它。替身只在主机事实那一层（见 `fixtures/document-render-host.ts`）：一个只会答
 * 版本号的假 `soffice`、一份手写 PDF。断言：
 *
 *  1. 可用 → `render_document` 在模型请求的工具表上，真 PDFium 渲染出页图；不可用 → 不在，提示词也不提；
 *  2. **`Read` 读得到工具返回的页图路径**——页图在数据根的缓存目录，不在工作区；
 *  3. 不可用时「插件」页卡片有 `needsConfig`（就绪自报经平台通用口子并进来），可用时没有。
 */
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { documentRenderCacheRoot } from '@topos/document-render';

import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import {
  configureSofficePath,
  DOCUMENT_RENDER_PLUGIN,
  minimalPdf,
  needsConfigOf,
  writeFakeSoffice,
} from '../fixtures/document-render-host.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const PDF = minimalPdf([
  [200, 100],
  [200, 100],
]);
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set([DOCUMENT_RENDER_PLUGIN]));
});

afterAll(async () => {
  await plugins?.dispose();
});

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
  let cacheRoot = '';
  let pageSize: number | undefined;
  let needsConfig: string | undefined;
  await withHost(
    async (host: ToposHost) => {
      cacheRoot = documentRenderCacheRoot(host.process.home);
      await configureSofficePath(
        host.process.docs,
        available
          ? await writeFakeSoffice(host.process.home)
          : path.join(host.process.home, 'absent', 'soffice'),
      );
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
      // 运行装配已经问过那一个渲染器：此刻状态已有定论，卡片读到的不是「来不及答」。
      needsConfig = await needsConfigOf(host);
      const page = pagePathIn(transport.requests[1]);
      pageSize = page === '' ? undefined : (await stat(page)).size;
    },
    {
      transport,
      pluginCatalog: plugins.host.catalog,
      pluginContributions: plugins.host.registry,
    },
  );
  return { transport, cacheRoot, pageSize, needsConfig };
}

describe('render_document 在桌面宿主上', () => {
  it('可用 → 工具在模型手上，只读运行也能用；卡片上没有 needsConfig', async () => {
    const { transport, needsConfig } = await runOnce(true);
    const names = (transport.requests[0]?.tools ?? []).map((tool) => tool.name);

    expect(names).toContain('render_document');
    expect(toolResultOf(transport.requests[1], 'render-1')?.isError).toBe(false);
    expect(needsConfig).toBeUndefined();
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

  it('不可用 → 工具不在表上、提示词一个字都不提；卡片上有 needsConfig', async () => {
    const { transport, needsConfig } = await runOnce(false);
    const first = transport.requests[0];

    expect((first?.tools ?? []).map((tool) => tool.name)).not.toContain('render_document');
    expect(JSON.stringify(first?.messages ?? [])).not.toContain('render_document');
    expect(needsConfig).toBeDefined();
  });
});
