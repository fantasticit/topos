import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarItems } from '@/surface/ui/CalendarItems.js';
import { calendarItems } from '@/surface/data/calendar-response.js';
import { calendarStore } from '@/node/store.js';
import { createLocalOutlookReader } from '@/node/outlook/local.js';
import { mountPluginSurface } from '@/surface/standalone.js';
import { localDay } from '@/surface/model/calendar.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

afterEach(cleanup);
const html =
  '<table><tr><th rowspan="2">主题</th><td>项目进度</td></tr><tr><td><a href="https://localhost/meeting">加入会议</a></td></tr></table>';
async function synchronize(notesHtml?: string) {
  const documents = new Map<string, string>();
  const store = calendarStore(
    {
      read: async (key) => documents.get(key) ?? null,
      write: async (key, value) => {
        documents.set(key, value);
      },
    },
    'owner',
    () => 1000,
  );
  const read = createLocalOutlookReader({
    platform: 'win32',
    cwd: '.',
    env: {},
    runner: {
      run: vi.fn(async () => ({
        exitCode: 0,
        stderr: '',
        timedOut: false,
        outputTruncated: false,
        stdout: JSON.stringify({
          account: 'local:store:folder',
          meetings: [
            {
              externalId: 'meeting',
              title: '会议',
              notes: '纯文本备注',
              notesHtml,
              startAt: 2000,
              endAt: 3000,
              allDay: false,
              cancelled: false,
              remindAt: null,
            },
          ],
        }),
      })),
    },
  });
  const snapshot = await read(0, 4000, new AbortController().signal);
  await store.importMeetings('outlook', snapshot.account, snapshot.meetings, 0, 4000);
  return { store, snapshot, items: calendarItems({ items: await store.list() }) };
}
it('同步正文贯穿存储和响应后渲染真实表格、合并单元格与链接', async () => {
  const { items } = await synchronize(html);
  render(
    <CalendarItems items={items} monthView disabled={false} onEdit={vi.fn()} onChange={vi.fn()} />,
  );
  expect(screen.getAllByRole('row')).toHaveLength(2);
  expect(screen.getByRole('columnheader').getAttribute('rowspan')).toBe('2');
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://localhost/meeting');
  expect(screen.getByRole('table')).toBeTruthy();
});
it('重新同步富文本更新原记录，来源改为纯文本时清除旧表格', async () => {
  const { store, snapshot, items } = await synchronize(html);
  expect(items[0]?.notesHtml).toBe(html);
  const events = snapshot.meetings.map((one) => ({ ...one, notesHtml: undefined }));
  await store.importMeetings('outlook', snapshot.account, events, 0, 4000);
  const next = await store.list();
  expect(next).toHaveLength(1);
  expect(next[0]?.id).toBe(items[0]?.id);
  expect(next[0]?.notesHtml).toBeUndefined();
  expect(next[0]?.revision).toBe(2);
});
it('外部正文保留表格但不能执行脚本、携带样式或加载外部资源', async () => {
  const { items } = await synchronize(
    `${
      html
    }<script>alert(1)</script><img src="https://localhost/tracker"><iframe src="https://localhost/frame"></iframe><p style="position:fixed" onclick="alert(1)">备注</p><a href="javascript:alert(1)">危险链接</a>`,
  );
  const { container } = render(
    <CalendarItems items={items} monthView disabled={false} onEdit={vi.fn()} onChange={vi.fn()} />,
  );
  const body = screen.getByRole('region');
  expect(body.querySelector('script, img, iframe, [style], [onclick]')).toBeNull();
  expect(body.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(container.querySelectorAll('table')).toHaveLength(1);
});

it('真实插件挂载入口将正文链接交给系统浏览器，失败后可重试', async () => {
  const { items } = await synchronize(html);
  const call = vi.fn(async (method: string) => {
    if (method === 'external.open') {
      throw new Error('unavailable');
    }
    return {};
  });
  const client = {
    call,
    callControl: async () => ({
      items: items.map((one) => ({ ...one, date: localDay(new Date()) })),
    }),
  } as unknown as PluginSurfaceClient;
  const element = document.createElement('div');
  document.body.append(element);
  let dispose: (() => void) | undefined;
  try {
    await act(async () => {
      dispose = await mountPluginSurface(element, client);
    });
    fireEvent.click(
      await screen.findByRole('button', { name: new RegExp(`^${localDay(new Date())}，`) }),
    );
    fireEvent.click(await screen.findByRole('link'));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('external.open', { url: 'https://localhost/meeting' }),
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('link'), { ctrlKey: true });
    await waitFor(() =>
      expect(call.mock.calls.filter(([method]) => method === 'external.open')).toHaveLength(2),
    );
    fireEvent(screen.getByRole('link'), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await waitFor(() =>
      expect(call.mock.calls.filter(([method]) => method === 'external.open')).toHaveLength(3),
    );
  } finally {
    act(() => dispose?.());
    element.remove();
  }
});
