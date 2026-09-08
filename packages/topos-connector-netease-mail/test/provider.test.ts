import { expect, it, vi } from 'vitest';
import { activate, connector } from '@/index.js';
import { upsertMcpServer } from '@topos/plugin-mcp';

const readerEmail = ['reader', '163.com'].join('@');

it('注册网易邮箱提供方并把邮箱及授权码保存为秘密字段', () => {
  const addMcpConnector = vi.fn();
  activate({ addMcpConnector });
  expect(addMcpConnector).toHaveBeenCalledWith(connector);
  const draft = connector.createDraft!({
    email: readerEmail,
    authorizationCode: 'public-test-code',
  });
  const server = upsertMcpServer({ version: 1, servers: [] }, draft).servers[0]!;
  expect(server).toMatchObject({
    enabled: false,
    transport: 'stdio',
    command: 'topos-managed:netease-mail',
    env: {
      NETEASE_EMAIL: { source: 'literal', value: readerEmail },
      NETEASE_AUTHORIZATION_CODE: { source: 'literal', value: 'public-test-code' },
    },
  });
});

it('只接受受支持的网易个人邮箱后缀', () => {
  expect(() =>
    connector.createDraft!({
      email: ['reader', 'localhost'].join('@'),
      authorizationCode: 'code',
    }),
  ).toThrow('163.com、126.com 或 yeah.net');
});
