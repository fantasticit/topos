import { expect, it } from 'vitest';
import { businessArgs, authorizedMethods } from '@/connectors/lark-cli/commands.js';
const method = {
  name: 'drive files list',
  description: '读取清单',
  inputSchema: { type: 'object' as const, properties: { params: { type: 'object' } } },
  _meta: { access_tokens: ['user'], scopes: ['drive:read'], required_scopes: [], risk: 'read' },
};
it('只发现当前用户已授权的业务方法', () => {
  expect(authorizedMethods([method], ['drive:read'])).toEqual([method]);
  expect(authorizedMethods([method], [])).toEqual([]);
  expect(authorizedMethods([{ ...method, name: 'config init' }], ['drive:read'])).toEqual([]);
});
it('业务参数采用固定 argv 和 JSON，不能执行控制命令或读取本地文件', () => {
  expect(businessArgs(method, { params: { folder_token: '$(touch /tmp/not-executed)' } })).toEqual([
    'drive',
    'files',
    'list',
    '--as',
    'user',
    '--format',
    'json',
    '--params',
    '{"folder_token":"$(touch /tmp/not-executed)"}',
  ]);
  expect(() => businessArgs(method, { file: '/etc/passwd' })).toThrow();
  expect(() => businessArgs(method, { params: '@/etc/passwd' })).toThrow();
  expect(() => businessArgs({ ...method, name: 'auth login' }, {})).toThrow();
});
