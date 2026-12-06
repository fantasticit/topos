/**
 * 工具桥与传输无关的那一半：平台工具结局 → MCP 工具结果、工具集摘要、桥接工具查找表与
 * 两款程序各自的命名判据。
 */
import { describe, expect, it } from 'vitest';

import type { PluginSessionToolOutcome } from '@topos/plugin-node-api';

import type { ProviderToolDescriptor } from '@/ports.js';
import {
  bridgedClaudeTool,
  bridgedToolsOf,
  claudeBridgedName,
  mcpToolResult,
  TOOL_BRIDGE_SERVER,
  toolSetDigest,
} from '@/providers/tool-bridge.js';

function outcome(
  status: PluginSessionToolOutcome['status'],
  output: string,
): PluginSessionToolOutcome {
  return { status, result: { ok: status === 'ok', output } };
}

const PAGE: ProviderToolDescriptor = {
  name: 'page_open',
  description: '打开一个页面',
  inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  kind: 'fetch',
  presentation: { title: '打开页面', tone: 'blue', icon: 'globe' },
};

const NOTE: ProviderToolDescriptor = {
  name: 'note_add',
  description: '记一条笔记',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
};

describe('平台工具结局翻成 MCP 工具结果', () => {
  it('成功：正文原样、不是错误', () => {
    expect(mcpToolResult(outcome('ok', '页面已打开'))).toEqual({
      content: [{ type: 'text', text: '页面已打开' }],
      isError: false,
    });
  });

  it.each(['error', 'rejected'] as const)('%s：标成错误，正文是平台给的那一句', (status) => {
    const platformText = `平台说明-${status}`;
    expect(mcpToolResult(outcome(status, platformText))).toEqual({
      content: [{ type: 'text', text: platformText }],
      isError: true,
    });
  });

  it('结局随附的图翻成 MCP 图像内容，排在正文之后；没有图时只有正文', () => {
    const shot = { mediaType: 'image/jpeg', base64: 'AAEC' };
    expect(mcpToolResult({ ...outcome('ok', '截图完成'), images: [shot] })).toEqual({
      content: [
        { type: 'text', text: '截图完成' },
        { type: 'image', data: 'AAEC', mimeType: 'image/jpeg' },
      ],
      isError: false,
    });
    expect(mcpToolResult({ ...outcome('ok', '截图完成'), images: [] }).content).toHaveLength(1);
  });

  it('cancelled：同样标成错误、正文原样，另外记下端口结局是取消', () => {
    expect(mcpToolResult(outcome('cancelled', '平台说明-cancelled'))).toEqual({
      content: [{ type: 'text', text: '平台说明-cancelled' }],
      isError: true,
      cancelled: true,
    });
  });
});

describe('工具集摘要', () => {
  it('与工具的先后、Schema 里键的先后无关', () => {
    const reordered: ProviderToolDescriptor = {
      ...PAGE,
      inputSchema: { required: ['url'], properties: { url: { type: 'string' } }, type: 'object' },
    };
    expect(toolSetDigest([NOTE, reordered])).toBe(toolSetDigest([PAGE, NOTE]));
  });

  it('多一件工具、改了名字或改了入参 Schema，摘要都变', () => {
    const base = toolSetDigest([PAGE, NOTE]);
    expect(toolSetDigest([PAGE])).not.toBe(base);
    expect(toolSetDigest([PAGE, { ...NOTE, name: 'note_append' }])).not.toBe(base);
    expect(
      toolSetDigest([
        PAGE,
        { ...NOTE, inputSchema: { type: 'object', properties: { text: { type: 'number' } } } },
      ]),
    ).not.toBe(base);
  });

  it('说明与展示信息不进摘要', () => {
    expect(
      toolSetDigest([{ ...PAGE, description: '换一句说明', presentation: undefined }, NOTE]),
    ).toBe(toolSetDigest([PAGE, NOTE]));
  });
});

describe('桥接工具的命名与查找表', () => {
  it('Claude 的全名与工具名互相换得回来；别的服务与残缺的名字不算', () => {
    const full = claudeBridgedName('page_open');
    expect(full).toBe(`mcp__${TOOL_BRIDGE_SERVER}__page_open`);
    expect(bridgedClaudeTool(full)).toBe('page_open');
    expect(bridgedClaudeTool('mcp__other_server__page_open')).toBeUndefined();
    expect(bridgedClaudeTool(`mcp__${TOOL_BRIDGE_SERVER}__`)).toBeUndefined();
    expect(bridgedClaudeTool('Bash')).toBeUndefined();
  });

  it('查找表按工具名取回端口给的那一份', () => {
    const tools = bridgedToolsOf([PAGE, NOTE]);
    expect(tools.get('page_open')).toBe(PAGE);
    expect(tools.get('note_add')).toBe(NOTE);
    expect(tools.get('missing')).toBeUndefined();
  });
});
