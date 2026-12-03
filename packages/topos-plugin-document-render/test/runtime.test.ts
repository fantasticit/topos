import { describe, expect, it, vi } from 'vitest';

import type { ProcessContext, RunContext, ToolSuiteConfig } from '@topos/core';
import type { PluginRunContext } from '@topos/plugin-node-api';

import { createRendererSource } from '@/renderer-source.js';
import {
  DOCUMENT_RENDER_CONFIG_KEY,
  documentRenderRunContribution,
  documentRenderToolExtension,
} from '@/runtime.js';
import { RENDER_DOCUMENT_TOOL_NAME } from '@/tool.js';

import { fakeRenderer, makeWorkspace, type FakeRenderer } from './support/context.js';

function contextOn(process: ProcessContext): PluginRunContext {
  return {
    workspace: { process } as never,
    experts: {} as never,
    expertPackages: [],
    model: {},
    policy: {},
  };
}

async function toolNamesFor(
  contribution: ReturnType<typeof documentRenderRunContribution>,
  context: PluginRunContext,
): Promise<readonly string[]> {
  const materialized = await contribution.materialize(context);
  const tools = documentRenderToolExtension()({
    run: { signal: new AbortController().signal } as unknown as RunContext,
    config: { extensions: materialized.extensions ?? {} } as unknown as ToolSuiteConfig,
    knownToolNames: () => [],
  } as never);
  return tools.map((tool) => tool.name);
}

describe('运行贡献', () => {
  it('不向平台申请任何专用资源：渲染器由插件从进程上下文自建', () => {
    const contribution = documentRenderRunContribution(createRendererSource(() => fakeRenderer()));
    expect(contribution.platformNeeds).toBeUndefined();
  });

  it('渲染器可用 → 装上 render_document，口袋里放的是本进程上下文的那一个实例', async () => {
    const renderer = fakeRenderer();
    const process = {} as ProcessContext;
    const contribution = documentRenderRunContribution(createRendererSource(() => renderer));
    const materialized = await contribution.materialize(contextOn(process));

    expect(
      (materialized.extensions?.[DOCUMENT_RENDER_CONFIG_KEY] as { access?: unknown }).access,
    ).toBe(renderer);
    expect(await toolNamesFor(contribution, contextOn(process))).toEqual([
      RENDER_DOCUMENT_TOOL_NAME,
    ]);
  });

  it('渲染器不可用（如尚未安装 LibreOffice）→ 空工具表', async () => {
    const contribution = documentRenderRunContribution(
      createRendererSource(() =>
        fakeRenderer({
          status: { available: false, reason: 'not-installed', message: '尚未找到。' },
        }),
      ),
    );
    expect(await toolNamesFor(contribution, contextOn({} as ProcessContext))).toEqual([]);
  });

  it('同一进程上下文跨多轮只造一个渲染器；另一个进程上下文另造一个', async () => {
    const made: FakeRenderer[] = [];
    const factory = vi.fn((_process: ProcessContext) => {
      const one = fakeRenderer();
      made.push(one);
      return one;
    });
    const contribution = documentRenderRunContribution(createRendererSource(factory));
    const first = {} as ProcessContext;
    await contribution.materialize(contextOn(first));
    await contribution.materialize(contextOn(first));
    await contribution.materialize(contextOn({} as ProcessContext));

    expect(factory).toHaveBeenCalledTimes(2);
    expect(factory.mock.calls[0]?.[0]).toBe(first);
  });

  it('口袋里没有渲染器（缺键、不是对象、没有 access）→ 一件工具都不装', () => {
    for (const pocket of [undefined, 'renderer', { access: null }]) {
      const tools = documentRenderToolExtension()({
        run: { signal: new AbortController().signal } as unknown as RunContext,
        config: {
          extensions: pocket === undefined ? {} : { [DOCUMENT_RENDER_CONFIG_KEY]: pocket },
        } as unknown as ToolSuiteConfig,
        knownToolNames: () => [],
      } as never);
      expect(tools).toEqual([]);
    }
  });

  it('使用实际授权的图片读取工具作为下一步', async () => {
    const workspace = makeWorkspace();
    try {
      workspace.put('a.pdf', new TextEncoder().encode('%PDF-1.4 fixture'));
      const [tool] = documentRenderToolExtension()({
        run: { signal: new AbortController().signal } as unknown as RunContext,
        config: {
          extensions: { [DOCUMENT_RENDER_CONFIG_KEY]: { access: fakeRenderer() } },
        } as unknown as ToolSuiteConfig,
        knownToolNames: () => [],
      } as never);
      const result = await tool!.execute(
        { path: 'a.pdf' },
        {
          ...workspace.context,
          availableTools: [{ name: 'read_visual_file', referencedInputModalities: ['image'] }],
        },
      );

      expect(result.output).toContain('read_visual_file');
    } finally {
      workspace.cleanup();
    }
  });
});
