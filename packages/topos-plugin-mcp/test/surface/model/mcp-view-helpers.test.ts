import { describe, expect, it } from 'vitest';

import { type McpServerRow } from '@/surface/model/mcp-types.js';
import {
  linesOf,
  messageOf,
  secretPatchOf,
  secretPatchesOf,
  secretSummary,
  toolLoadingOf,
} from '@/surface/model/mcp-view-helpers.js';

describe('MCP 视图数据转换', () => {
  it('逐行整理启动参数并汇总两种传输已配置的凭据名称', () => {
    const stdio: McpServerRow = {
      id: 'local',
      name: '本地服务',
      enabled: false,
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'node',
      env: {
        TOKEN: { configured: true, source: 'stored' },
        API_KEY: { configured: true, source: 'environment', name: 'MCP_API_KEY' },
      },
    };
    const http: McpServerRow = {
      id: 'remote',
      name: '远端服务',
      enabled: false,
      toolApproval: 'ask',
      transport: 'streamable-http',
      url: { configured: true },
      bearer: { configured: true, source: 'stored' },
      headers: { Authorization: { configured: true, source: 'stored' } },
    };

    expect(linesOf(' first\r\n\n second ')).toEqual(['first', 'second']);
    expect(secretSummary(stdio)).toBe('TOKEN、API_KEY');
    expect(secretSummary(http)).toBe('Bearer、Authorization');
    expect(secretSummary({ ...stdio, env: undefined })).toBe('无');
  });

  it('把环境变量引用、受限字面量与删除请求转换为三态补丁', () => {
    expect(secretPatchesOf('TOKEN=${MCP_TOKEN}\nHEADER=stored-value\nREMOVE=')).toEqual({
      TOKEN: { operation: 'replace', value: { source: 'env', name: 'MCP_TOKEN' } },
      HEADER: { operation: 'replace', value: { source: 'literal', value: 'stored-value' } },
      REMOVE: { operation: 'delete' },
    });
    expect(secretPatchOf('', false)).toEqual({ operation: 'preserve' });
    expect(secretPatchOf('ignored', true)).toEqual({ operation: 'delete' });
    expect(secretPatchOf('${TOKEN}', false)).toEqual({
      operation: 'replace',
      value: { source: 'env', name: 'TOKEN' },
    });
  });

  it('拒绝缺少字段名的秘密行，并统一提取异常原因', () => {
    expect(() => secretPatchesOf('missing-separator')).toThrow();
    expect(messageOf(new Error('failed'))).toBe('failed');
    expect(messageOf(503)).toBe('503');
  });
});

describe('工具加载的有效值', () => {
  it('缺席按按需加载读，写过的值原样返回', () => {
    expect(toolLoadingOf({ toolLoading: undefined })).toBe('deferred');
    expect(toolLoadingOf({ toolLoading: 'eager' })).toBe('eager');
    expect(toolLoadingOf({ toolLoading: 'deferred' })).toBe('deferred');
  });
});
