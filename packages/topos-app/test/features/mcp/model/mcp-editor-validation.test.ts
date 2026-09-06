import { describe, expect, it } from 'vitest';

import { validateMcpEditor } from '@/features/mcp/model/mcp-editor-validation.js';

const base = {
  id: 'server-id',
  name: '服务器',
  transport: 'stdio' as const,
  command: 'mcp-server',
  cwd: '',
  url: '',
  allowInsecureHttp: false,
  secrets: [],
  connectTimeoutMs: '',
  callTimeoutMs: '',
};

describe('MCP 编辑器校验', () => {
  it('为 stdio 必填项和相对工作目录返回字段级错误', () => {
    expect(
      Object.keys(
        validateMcpEditor({ ...base, id: 'Bad ID', name: '', command: '', cwd: './relative' }),
      ),
    ).toEqual(['id', 'name', 'command', 'cwd']);
  });

  it('拒绝非 HTTP 协议和未经确认的非本机明文 HTTP', () => {
    expect(
      validateMcpEditor({
        ...base,
        transport: 'streamable-http',
        url: 'ftp://127.0.0.1/mcp',
      }),
    ).toEqual({ url: '连接地址只能使用 HTTP 或 HTTPS。' });
    expect(
      validateMcpEditor({
        ...base,
        transport: 'streamable-http',
        url: 'http://10.0.0.8/mcp',
      }),
    ).toEqual({ url: '非本机明文 HTTP 需要先启用对应的风险确认。' });
  });

  it('允许环回明文 HTTP 和明确确认的非本机明文 HTTP', () => {
    expect(
      validateMcpEditor({
        ...base,
        transport: 'streamable-http',
        url: 'http://127.0.0.1:3000/mcp',
      }),
    ).toEqual({});
    expect(
      validateMcpEditor({
        ...base,
        transport: 'streamable-http',
        url: 'http://10.0.0.8/mcp',
        allowInsecureHttp: true,
      }),
    ).toEqual({});
  });

  it('与运行时一致地接受下划线，并允许导入的既有服务器只修改显示名', () => {
    expect(validateMcpEditor({ ...base, id: 'github_tools' })).toEqual({});
    expect(
      validateMcpEditor({
        ...base,
        id: 'github_tools',
        name: 'GitHub 企业工具',
        existing: { transport: 'stdio' as const },
      }),
    ).toEqual({});
  });

  it('超时只接受正整数毫秒值', () => {
    expect(
      Object.keys(
        validateMcpEditor({
          ...base,
          connectTimeoutMs: '0',
          callTimeoutMs: 'not-a-number',
        }),
      ),
    ).toEqual(['connectTimeoutMs', 'callTimeoutMs']);
  });
});
