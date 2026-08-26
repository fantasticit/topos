import { describe, expect, it } from 'vitest';

import { validateMcpEditor } from '@/mcp-editor-validation.js';

const base = {
  id: 'server-id',
  name: '服务器',
  transport: 'stdio' as const,
  command: 'mcp-server',
  cwd: '',
  url: '',
  allowInsecureHttp: false,
  secrets: [],
};

describe('MCP 编辑器校验', () => {
  it('为 stdio 必填项和相对工作目录返回字段级错误', () => {
    expect(
      validateMcpEditor({ ...base, id: 'Bad ID', name: '', command: '', cwd: './relative' }),
    ).toEqual({
      id: '服务器 ID 只能包含小写字母、数字和单个连字符。',
      name: '请输入用于识别此服务器的显示名。',
      command: '请输入要启动的命令。',
      cwd: '自定义工作目录必须使用绝对路径。',
    });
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
});
