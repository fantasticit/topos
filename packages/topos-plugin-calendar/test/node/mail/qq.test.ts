import { Readable } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { createQqReader } from '@/node/mail/qq.js';
const mock = vi.hoisted(() => ({
  connect: vi.fn(),
  close: vi.fn(),
  lock: vi.fn(),
  search: vi.fn(),
  fetch: vi.fn(),
  download: vi.fn(),
}));
vi.mock('imapflow', () => ({
  ImapFlow: class {
    mailbox = { uidValidity: 2n };
    connect = mock.connect;
    close = mock.close;
    getMailboxLock = mock.lock;
    search = mock.search;
    fetchOne = mock.fetch;
    download = mock.download;
  },
}));
it('UIDVALIDITY 重置后重扫，只读下载会议部分并忽略大型普通附件', async () => {
  mock.lock.mockResolvedValue({ release: vi.fn() });
  mock.search.mockResolvedValue([4, 2]);
  mock.fetch.mockResolvedValue({
    bodyStructure: {
      type: 'multipart/mixed',
      childNodes: [
        {
          part: '1',
          type: 'application/octet-stream',
          size: 100000000,
          dispositionParameters: { filename: 'report.zip' },
        },
        { part: '2', type: 'text/calendar', size: 5 },
      ],
    },
  });
  mock.download.mockImplementation(async () => ({
    content: Readable.from([Buffer.from('calendar')]),
  }));
  const result = await createQqReader()(
    { email: 'calendar@mail.test', authorizationCode: 'abcdefghijklmnop' },
    { validity: '1', uid: 10 },
    new AbortController().signal,
  );
  expect(mock.lock).toHaveBeenCalledWith('INBOX', { readOnly: true });
  expect(mock.search).toHaveBeenCalledWith({ since: expect.any(Date) }, { uid: true });
  expect(mock.download).toHaveBeenCalledTimes(2);
  expect(mock.download).toHaveBeenNthCalledWith(1, '2', '2', { uid: true, maxBytes: 262145 });
  expect(result).toEqual({
    cursor: { validity: '2', uid: 4 },
    calendars: ['calendar', 'calendar'],
  });
  expect(mock.close).toHaveBeenCalledTimes(1);
});
