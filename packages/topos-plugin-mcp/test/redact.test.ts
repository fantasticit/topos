import { describe, expect, it } from 'vitest';

import { redactMcpConfig } from '@/redact';
import { createMcpRedactor } from '@/redaction';

describe('MCP 秘密脱敏', () => {
  it('列表只暴露是否配置与来源名称，不返回秘密字面量', () => {
    const redacted = redactMcpConfig({
      version: 1,
      servers: [
        {
          id: 'remote',
          name: '远端服务',
          enabled: false,
          toolApproval: 'ask',
          transport: 'streamable-http',
          url: 'https://localhost/mcp',
          bearer: { source: 'literal', value: '绝不能出现在列表里的值' },
          headers: { 'X-Key': { source: 'env', name: 'MCP_KEY' } },
        },
      ],
    });

    expect(JSON.stringify(redacted)).not.toContain('绝不能出现在列表里的值');
    expect(redacted.servers[0]).toMatchObject({
      bearer: { configured: true, source: 'stored' },
      headers: {
        'X-Key': { configured: true, source: 'environment', name: 'MCP_KEY' },
      },
    });
  });

  it('stdio 参数和 HTTP URL 也不通过列表或运行日志泄露秘密', () => {
    const stdio = {
      id: 'local',
      name: '本地服务',
      enabled: false,
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'node',
      args: ['server.mjs', '--token', 'stdio-secret'],
    } as const;
    const http = {
      id: 'remote',
      name: '远端服务',
      enabled: false,
      toolApproval: 'ask',
      transport: 'streamable-http',
      url: 'https://localhost/mcp?token=http-secret',
    } as const;

    const listed = JSON.stringify(redactMcpConfig({ version: 1, servers: [stdio, http] }));
    expect(listed).not.toContain('stdio-secret');
    expect(listed).not.toContain('http-secret');
    expect(createMcpRedactor(stdio, {}).text('stdio-secret')).toBe('[已遮罩]');
    expect(createMcpRedactor(http, {}).text('http-secret')).toBe('[已遮罩]');
  });

  it('普通参数和查询值不污染工具输出，结构化内容的键保持原样', () => {
    const stdio = {
      id: 'local',
      name: '本地服务',
      enabled: false,
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'node',
      args: ['server.mjs', '--port', '8080'],
      env: { TOKEN: { source: 'literal', value: 'schema-secret' } },
    } as const;
    const http = {
      id: 'remote',
      name: '远端服务',
      enabled: false,
      toolApproval: 'ask',
      transport: 'streamable-http',
      url: 'https://127.0.0.1:8443/mcp?v=1&region=us',
    } as const;

    expect(createMcpRedactor(stdio, {}).text('port 8080 is ready')).toBe('port 8080 is ready');
    expect(createMcpRedactor(http, {}).text('Found 1 issue in us-east-1; status 200')).toBe(
      'Found 1 issue in us-east-1; status 200',
    );
    expect(
      createMcpRedactor(stdio, {}).value({
        properties: { 'schema-secret': { description: 'schema-secret' } },
      }),
    ).toEqual({ properties: { 'schema-secret': { description: '[已遮罩]' } } });
  });

  it('两种传输的列表行都带出工具加载方式，缺席时不补', () => {
    const stdio = {
      id: 'local',
      name: '本地服务',
      enabled: false,
      toolApproval: 'ask',
      toolLoading: 'eager',
      transport: 'stdio',
      command: 'node',
    } as const;
    const http = {
      id: 'remote',
      name: '远端服务',
      enabled: false,
      toolApproval: 'ask',
      toolLoading: 'deferred',
      transport: 'streamable-http',
      url: 'https://localhost/mcp',
    } as const;
    const absent = {
      id: 'r2',
      name: '远端服务',
      enabled: false,
      toolApproval: 'ask',
      transport: 'streamable-http',
      url: 'https://localhost/mcp',
    } as const;

    const listed = redactMcpConfig({ version: 1, servers: [stdio, http, absent] });
    expect(listed.servers.map((server) => server.toolLoading)).toEqual([
      'eager',
      'deferred',
      undefined,
    ]);
    expect(listed.servers[2]).not.toHaveProperty('toolLoading');
  });
});
