import { expect, it } from 'vitest';
import { createLocalOutlookReader } from '@/node/outlook/local.js';

async function readBody(body: Record<string, unknown>) {
  const read = createLocalOutlookReader({
    cwd: '.',
    env: {},
    platform: 'win32',
    runner: {
      run: async () => ({
        exitCode: 0,
        stderr: '',
        timedOut: false,
        outputTruncated: false,
        stdout: JSON.stringify({
          account: 'local:store:folder',
          meetings: [
            {
              externalId: 'event',
              title: '主题',
              notes: '正文',
              startAt: 1000,
              endAt: 2000,
              allDay: false,
              cancelled: false,
              remindAt: null,
              ...body,
            },
          ],
        }),
      }),
    },
  });
  return (await read(0, 3000, new AbortController().signal)).meetings[0];
}
it('从 RTF 封装恢复 HTML 表格，不把传输用 RTF 留在记录中', async () => {
  const html = '<table><tr><td>meeting</td></tr></table>';
  const notesRtf = Buffer.from(`{\\rtf1\\ansi\\fromhtml1 {\\*\\htmltag1 ${html}}}`).toString(
    'base64',
  );
  const meeting = await readBody({ notesRtf });
  expect(meeting?.notesHtml).toBe(html);
  expect(meeting).not.toHaveProperty('notesRtf');
});
it('直接 HTML 优先，超限或非字符串内容整段降级而不截断标签', async () => {
  expect((await readBody({ notesHtml: '<table></table>' }))?.notesHtml).toBe('<table></table>');
  expect((await readBody({ notesHtml: 'x'.repeat(524289) }))?.notesHtml).toBeUndefined();
  expect((await readBody({ notesHtml: {} }))?.notesHtml).toBeUndefined();
});
it('普通 RTF 或损坏的富文本保持纯文本可用', async () => {
  const notesRtf = Buffer.from('{\\rtf1\\ansi plain}').toString('base64');
  expect(await readBody({ notesRtf })).toMatchObject({ notes: '正文' });
  expect((await readBody({ notesRtf }))?.notesHtml).toBeUndefined();
});
