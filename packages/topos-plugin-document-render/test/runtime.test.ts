import { describe, expect, it } from 'vitest';

import type { RunContext, ToolSuiteConfig } from '@topos/core';
import type { PluginRunContext } from '@topos/plugin-node-api';

import {
  DOCUMENT_RENDER_CONFIG_KEY,
  documentRenderRunContribution,
  documentRenderToolExtension,
} from '@/runtime.js';
import { RENDER_DOCUMENT_TOOL_NAME } from '@/tool.js';

import { fakeAccess } from './support/context.js';

const BASE: PluginRunContext = {
  workspace: {} as never,
  experts: {} as never,
  expertPackages: [],
  model: {},
  policy: {},
};

async function toolNamesFor(context: PluginRunContext): Promise<readonly string[]> {
  const materialized = await documentRenderRunContribution().materialize(context);
  const tools = documentRenderToolExtension()({
    run: { signal: new AbortController().signal } as unknown as RunContext,
    config: { extensions: materialized.extensions ?? {} } as unknown as ToolSuiteConfig,
    knownToolNames: () => [],
  } as never);
  return tools.map((tool) => tool.name);
}

describe('运行贡献', () => {
  it('申请文档渲染平台资源', () => {
    expect(documentRenderRunContribution().platformNeeds).toEqual({ documentRender: true });
  });

  it('平台资源可用 → 装上 render_document，口袋里放的是交来的同一个实例', async () => {
    const access = fakeAccess();
    const materialized = await documentRenderRunContribution().materialize({
      ...BASE,
      documentRender: access,
    });

    expect(
      (materialized.extensions?.[DOCUMENT_RENDER_CONFIG_KEY] as { access?: unknown }).access,
    ).toBe(access);
    expect(await toolNamesFor({ ...BASE, documentRender: access })).toEqual([
      RENDER_DOCUMENT_TOOL_NAME,
    ]);
  });

  it('组合根没给平台资源 → 空工具表', async () => {
    expect(await toolNamesFor(BASE)).toEqual([]);
  });

  it('平台资源不可用（如尚未安装 LibreOffice）→ 空工具表', async () => {
    const access = fakeAccess({ status: { available: false, message: '尚未找到' } });
    expect(await toolNamesFor({ ...BASE, documentRender: access })).toEqual([]);
  });
});
