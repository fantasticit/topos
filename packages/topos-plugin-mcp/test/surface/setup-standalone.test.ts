import { describe, expect, it } from 'vitest';

import { setupContextOf } from '@/surface/setup-standalone.js';

const currentRequest = {
  pendingId: 'setup',
  request: {
    type: 'input',
    prompt: '连接服务',
    configuration: {
      pluginId: '@topos/plugin-mcp',
      surfaceId: 'setup-request',
      payload: {
        service: {
          serverId: 'research',
          name: '资料检索',
          toolPatterns: ['mcp__research__search*'],
        },
      },
    },
    choices: [
      { id: 'ready', label: '继续' },
      { id: 'skip', label: '跳过' },
    ],
  },
};

describe('MCP 设置请求表面', () => {
  it('只接收指向本插件设置表面的结构化请求', () => {
    expect(setupContextOf(currentRequest)).toMatchObject({
      pendingId: 'setup',
      service: {
        serverId: 'research',
        name: '资料检索',
        toolPatterns: ['mcp__research__search*'],
      },
    });
    expect(
      setupContextOf({
        ...currentRequest,
        request: {
          ...currentRequest.request,
          configuration: {
            ...currentRequest.request.configuration,
            pluginId: '@topos/plugin-skill',
          },
        },
      }),
    ).toBeNull();
  });

  it('拒绝缺失工具模式或待处理标识的请求', () => {
    expect(setupContextOf({ ...currentRequest, pendingId: undefined })).toBeNull();
    expect(
      setupContextOf({
        ...currentRequest,
        request: {
          ...currentRequest.request,
          configuration: {
            ...currentRequest.request.configuration,
            payload: { service: { serverId: 'research', name: '资料检索' } },
          },
        },
      }),
    ).toBeNull();
  });
});
