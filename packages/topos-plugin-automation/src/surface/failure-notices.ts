import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';

import { AUTOMATION_FAILURE_NOTICES_SURFACE } from '../browser.js';

const POLL_MS = 15_000;

interface Notice {
  readonly taskId: string;
  readonly name: string;
  readonly reason: string;
  readonly at: number;
}

function noticesOf(value: unknown): readonly Notice[] {
  const list = (value as { notices?: unknown } | null)?.notices;
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter(
    (one): one is Notice =>
      typeof one?.taskId === 'string' &&
      typeof one.name === 'string' &&
      typeof one.reason === 'string' &&
      typeof one.at === 'number',
  );
}

/** 系统通知的标题与正文（T189 / T190）。原因缺席时只说任务名。 */
export function failureNoticeContent(notice: Notice): { title: string; body: string } {
  const head = notice.reason === '' ? notice.name : `${notice.name}：${notice.reason}`;
  return { title: '定时任务执行失败', body: `${head}。点击查看运行记录。` };
}

/**
 * 投递一轮：每条待发通知经平台通知原语送出。送达或用户关了通知都算处理完（关了就不该
 * 在重新打开时补发一串旧的）；送不出（未授权等）留到下一轮。
 */
export async function deliverFailureNotices(
  client: Pick<PluginSurfaceClient, 'call' | 'callControl'>,
): Promise<number> {
  const notices = noticesOf(await client.callControl('automation.failure-notices.list', {}));
  let handled = 0;
  for (const notice of notices) {
    const result = (await client.call('notification.deliver', failureNoticeContent(notice))) as {
      status?: string;
    } | null;
    if (result?.status !== 'delivered' && result?.status !== 'disabled') {
      continue;
    }
    await client.callControl('automation.failure-notices.ack', {
      taskId: notice.taskId,
      at: notice.at,
    });
    handled += 1;
  }
  return handled;
}

/** 常驻在应用反馈槽里，不渲染界面；轮询失败运行并发系统通知。 */
export async function mountAutomationFailureNoticesSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
) {
  const client =
    providedClient ?? (await connectPluginSurface(AUTOMATION_FAILURE_NOTICES_SURFACE.id));
  element.hidden = true;
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    try {
      await deliverFailureNotices(client);
    } catch {
      // 后台服务暂不可用时下一轮再试；这里没有可给用户看的界面。
    } finally {
      if (active) {
        timer = setTimeout(() => void tick(), POLL_MS);
      }
    }
  };
  void tick();
  return () => {
    active = false;
    clearTimeout(timer);
    if (providedClient === undefined) {
      client.close();
    }
  };
}
