import { expect, it } from 'vitest';
import { q1Fixture } from '@test/q1-fixture.js';
import { serveHttp, type HttpFaceRequest } from '@/http-face.js';
it('现有桌面通知读取入口应用任务静音，全局快照和审批事实不被改写', async () => {
  const f = await q1Fixture();
  try {
    await f.rpc('task.organize.patch', {
      ...f.ref,
      expectedRevision: 0,
      patch: { notificationsMuted: true },
    });
    let body = '';
    let status = 0;
    await serveHttp({
      host: f.host,
      url: new URL('http://127.0.0.1/desktop-status?sessionId=source'),
      request: { method: 'GET' },
      response: {
        writeHead(value: number) {
          status = value;
        },
        end(value: string) {
          body = value;
        },
      },
    } as unknown as HttpFaceRequest);
    expect(status).toBe(200);
    expect(JSON.parse(body).clientNotifications).toBe(false);
    expect(JSON.parse(body).sessions).toHaveLength(1);
    expect((await f.rpc('task.organize.get', f.ref)).notificationsMuted).toBe(true);
  } finally {
    await f.dispose();
  }
});
