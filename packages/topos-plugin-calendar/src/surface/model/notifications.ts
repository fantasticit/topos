/** 系统通知由宿主注入，插件不认识桌面壳或浏览器权限实现。 */
export interface CalendarNotificationPort {
  deliver(payload: { title: string; body: string }): Promise<boolean | 'disabled'>;
  requestPermission(): Promise<boolean>;
}
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

export function calendarNotifications(
  client: Pick<PluginSurfaceClient, 'call'>,
): CalendarNotificationPort {
  return {
    async deliver(payload) {
      const result = (await client.call('notification.deliver', payload)) as { status: string };
      return result.status === 'disabled' ? 'disabled' : result.status === 'delivered';
    },
    async requestPermission() {
      const result = (await client.call('notification.requestPermission')) as { status: string };
      // 关闭开关无需授权；授权状态不可探测的平台由下一次真实投递判断。
      return result.status !== 'denied';
    },
  };
}
