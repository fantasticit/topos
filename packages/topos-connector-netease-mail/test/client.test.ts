import { beforeEach, expect, it, vi } from 'vitest';
import { UNTRUSTED_MAIL_NOTE, mailEndpoints, openNeteaseMailClient } from '@/client.js';
import type { McpServerConfig } from '@topos/plugin-mcp';
import { ImapFlow } from 'imapflow';
import MailComposer from 'nodemailer/lib/mail-composer';
import SMTPConnection from 'nodemailer/lib/smtp-connection';

const imap = {
  connect: vi.fn(),
  list: vi.fn(),
  getMailboxLock: vi.fn(),
  search: vi.fn(),
  fetch: vi.fn(),
  fetchOne: vi.fn(),
  logout: vi.fn(),
  close: vi.fn(),
};
const smtp = {
  connect: vi.fn(),
  login: vi.fn(),
  send: vi.fn(),
  close: vi.fn(),
  on: vi.fn(),
};
const message = {
  messageId: vi.fn(() => 'message-1'),
  createReadStream: vi.fn(() => Buffer.from('message')),
};
vi.mock('imapflow', () => ({ ImapFlow: vi.fn(() => imap) }));
vi.mock('nodemailer/lib/smtp-connection', () => ({ default: vi.fn(() => smtp) }));
vi.mock('nodemailer/lib/mail-composer', () => ({
  default: vi.fn(() => ({ compile: () => message })),
}));
vi.mock('mailparser', () => ({
  simpleParser: vi.fn(async () => ({
    subject: '主题',
    text: '正文',
    from: { text: ['sender', '163.com'].join('@') },
    to: { text: ['reader', '163.com'].join('@') },
    date: new Date('2026-09-08T00:00:00Z'),
    attachments: [],
  })),
}));

const email = (local: string, domain: string): string => [local, domain].join('@');
const readerEmail = email('reader', '163.com');
const senderEmail = email('sender', '163.com');
const targetEmail = email('target', '126.com');

const server: McpServerConfig = {
  id: 'managed-netease-mail',
  name: '网易邮箱',
  enabled: true,
  toolApproval: 'ask',
  transport: 'stdio',
  command: 'topos-managed:netease-mail',
  connectTimeoutMs: 30_000,
  callTimeoutMs: 120_000,
  env: {
    NETEASE_EMAIL: { source: 'literal', value: readerEmail },
    NETEASE_AUTHORIZATION_CODE: { source: 'literal', value: 'public-test-code' },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  imap.connect.mockResolvedValue(undefined);
  imap.logout.mockResolvedValue(undefined);
  smtp.connect.mockImplementation((callback: (error?: Error) => void) => callback());
  smtp.login.mockImplementation((_credentials: unknown, callback: (error?: Error) => void) =>
    callback(),
  );
  smtp.send.mockImplementation(
    (
      _envelope: unknown,
      _source: unknown,
      callback: (error: Error | null, info: unknown) => void,
    ) => callback(null, { accepted: [targetEmail], rejected: [] }),
  );
});

it('把连接和调用期限传给两条邮件传输', async () => {
  const client = await openNeteaseMailClient(server, { workspaceRoot: '/tmp/workspace' });
  expect(vi.mocked(ImapFlow)).toHaveBeenCalledWith(
    expect.objectContaining({
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: 120_000,
    }),
  );
  expect(vi.mocked(SMTPConnection)).toHaveBeenCalledWith(
    expect.objectContaining({
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: 120_000,
    }),
  );
  await client.close();
});

it.each(['imap', 'smtp'] as const)('在 %s 握手挂起时响应取消并关闭传输', async (phase) => {
  vi.useFakeTimers();
  try {
    if (phase === 'imap') {
      imap.connect.mockImplementationOnce(() => new Promise(() => undefined));
    } else {
      smtp.connect.mockImplementationOnce(() => undefined);
    }
    const controller = new AbortController();
    let rejected: unknown;
    void openNeteaseMailClient(server, {
      workspaceRoot: '/tmp/workspace',
      signal: controller.signal,
    }).catch((error: unknown) => {
      rejected = error;
    });
    await vi.waitFor(() => {
      expect((phase === 'imap' ? imap : smtp).connect).toHaveBeenCalled();
    });
    controller.abort(new Error('测试取消'));
    await vi.advanceTimersByTimeAsync(0);
    expect(rejected).toBeInstanceOf(Error);
    expect(imap.close).toHaveBeenCalledOnce();
    expect(smtp.close).toHaveBeenCalledTimes(phase === 'smtp' ? 1 : 0);
  } finally {
    vi.useRealTimers();
  }
});

it('在动作微任务开始前取消时不再发起握手', async () => {
  const controller = new AbortController();
  const opening = openNeteaseMailClient(server, {
    workspaceRoot: '/tmp/workspace',
    signal: controller.signal,
  });
  controller.abort(new Error('测试取消'));
  await expect(opening).rejects.toThrow('测试取消');
  expect(imap.connect).not.toHaveBeenCalled();
  expect(smtp.connect).not.toHaveBeenCalled();
});

it('按邮箱后缀选择加密的收发服务器', () => {
  expect(mailEndpoints(readerEmail)).toEqual({
    imapHost: 'imap.163.com',
    smtpHost: 'smtp.163.com',
  });
  expect(mailEndpoints(email('reader', '126.com')).imapHost).toBe('imap.126.com');
  expect(mailEndpoints(email('reader', 'yeah.net')).smtpHost).toBe('smtp.yeah.net');
  expect(() => mailEndpoints(email('reader', 'localhost'))).toThrow();
});

it('建立 IMAP 与 SMTP 连接后提供邮件工具', async () => {
  const client = await openNeteaseMailClient(server, { workspaceRoot: '/tmp/workspace' });
  expect(imap.connect).toHaveBeenCalledOnce();
  expect(smtp.connect).toHaveBeenCalledOnce();
  expect(smtp.login).toHaveBeenCalledOnce();
  expect((await client.listTools()).map((tool) => tool.name)).toEqual([
    'list_mailboxes',
    'search_emails',
    'read_email',
    'send_email',
  ]);
  const send = (await client.listTools()).find((tool) => tool.name === 'send_email');
  expect(send?.inputSchema.properties?.cc).toMatchObject({ minItems: 1, maxItems: 50 });
  await client.close();
  expect(imap.logout).toHaveBeenCalledOnce();
  expect(smtp.close).toHaveBeenCalledOnce();
});

it('读取邮件时返回解析后的正文，不返回附件内容', async () => {
  imap.getMailboxLock.mockResolvedValue({ release: vi.fn() });
  imap.fetchOne.mockResolvedValue({ source: Buffer.alloc(1024 * 1024), size: 1024 * 1024 });
  const client = await openNeteaseMailClient(server, { workspaceRoot: '/tmp/workspace' });
  const result = await client.callTool('read_email', { mailbox: 'INBOX', uid: 12 }, undefined);
  expect(result.content[0]).toMatchObject({ type: 'text' });
  expect(
    JSON.parse(String(result.content[0]?.type === 'text' && result.content[0].text)),
  ).toMatchObject({
    subject: '主题',
    text: '正文',
    truncated: false,
    attachments: [],
  });
});

it('调用超过配置期限时停止两条传输并返回超时', async () => {
  vi.useFakeTimers();
  try {
    const client = await openNeteaseMailClient(
      { ...server, callTimeoutMs: 25 },
      { workspaceRoot: '/tmp/workspace' },
    );
    imap.list.mockImplementationOnce(() => new Promise(() => undefined));
    let rejected: unknown;
    void client.callTool('list_mailboxes', {}, undefined).catch((error: unknown) => {
      rejected = error;
    });
    await vi.advanceTimersByTimeAsync(25);
    expect(rejected).toBeInstanceOf(Error);
    expect(imap.close).toHaveBeenCalledOnce();
    expect(smtp.close).toHaveBeenCalledOnce();
    await expect(client.callTool('list_mailboxes', {}, undefined)).rejects.toThrow('连接已关闭');
  } finally {
    vi.useRealTimers();
  }
});

it('发送过程中取消会关闭承载该邮件的 SMTP 套接字', async () => {
  smtp.send.mockImplementationOnce(() => undefined);
  const controller = new AbortController();
  const client = await openNeteaseMailClient(server, { workspaceRoot: '/tmp/workspace' });
  const sending = client.callTool(
    'send_email',
    { to: [targetEmail], subject: '主题', text: '正文' },
    controller.signal,
  );
  await Promise.resolve();
  controller.abort(new Error('停止发送'));
  await expect(sending).rejects.toThrow('停止发送');
  expect(smtp.send).toHaveBeenCalledOnce();
  expect(smtp.close).toHaveBeenCalledTimes(2);
  expect(imap.close).toHaveBeenCalledOnce();
});

it('搜索邮件时使用只读文件夹锁并返回最新摘要', async () => {
  const release = vi.fn();
  imap.getMailboxLock.mockResolvedValue({ release });
  imap.search.mockResolvedValue([2, 5]);
  imap.fetch.mockReturnValue(
    (async function* () {
      yield {
        uid: 5,
        envelope: { subject: '最新邮件', from: [{ address: senderEmail }] },
        flags: new Set(),
        internalDate: new Date('2026-09-08T00:00:00Z'),
      };
      yield { uid: 2, envelope: { subject: '较早邮件' }, flags: new Set(['\\Seen']) };
    })(),
  );
  const client = await openNeteaseMailClient(server, { workspaceRoot: '/tmp/workspace' });
  const result = await client.callTool(
    'search_emails',
    { mailbox: 'INBOX', from: senderEmail, unseen: true, limit: 2 },
    undefined,
  );
  const content = JSON.parse(String(result.content[0]?.type === 'text' && result.content[0].text));
  expect(content.map((message: { uid: number }) => message.uid)).toEqual([5, 2]);
  expect(imap.search).toHaveBeenCalledWith({ from: senderEmail, seen: false }, { uid: true });
  expect(release).toHaveBeenCalledOnce();
});

it('发送邮件保留服务端回执并拒绝未知工具', async () => {
  const client = await openNeteaseMailClient(server, { workspaceRoot: '/tmp/workspace' });
  const result = await client.callTool(
    'send_email',
    { to: [targetEmail], subject: '主题', text: '正文' },
    undefined,
  );
  expect(JSON.parse(String(result.content[0]?.type === 'text' && result.content[0].text))).toEqual({
    messageId: 'message-1',
    accepted: [targetEmail],
    rejected: [],
  });
  expect(vi.mocked(MailComposer)).toHaveBeenCalledWith(
    expect.objectContaining({
      from: readerEmail,
      to: [targetEmail],
      subject: '主题',
      text: '正文',
    }),
  );
  expect(smtp.send).toHaveBeenCalledOnce();
  await expect(client.callTool('delete_email', {}, undefined)).rejects.toThrow('未知邮件工具');
});

/**
 * 防注入那句话只有工具描述这一个落点：MCP 的 `instructions` 不进模型请求（只进界面视图），
 * 写在那里等于没写。两件会把邮件正文带回给模型的工具共用同一句，不各写一遍。
 */
it('读信与搜信的工具描述里都带着同一句不可信内容说明，不再放在 instructions 里', async () => {
  const client = await openNeteaseMailClient(server, { workspaceRoot: '/tmp/workspace' });
  const tools = await client.listTools();
  const reading = tools.filter((tool) => ['read_email', 'search_emails'].includes(tool.name));

  expect(reading).toHaveLength(2);
  expect(reading.every((tool) => tool.description?.includes(UNTRUSTED_MAIL_NOTE))).toBe(true);
  expect(client.instructions).toBeUndefined();
  await client.close();
});
