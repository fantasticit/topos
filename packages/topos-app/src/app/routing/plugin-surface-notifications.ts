import { createContext } from 'react';
import type { SurfacePlatformRequest } from '@topos/plugin-contract';
import { deliverNotification } from '@/platform/desktop/notify.js';
import { requestDesktopNotificationPermission } from '@/platform/desktop/desktop-system.js';

/** 组合层提供实时开关；未装配的独立界面不发送系统通知。 */
export const ClientNotificationsContext = createContext(false);

type NotificationRequest = Extract<
  SurfacePlatformRequest,
  {
    readonly capability: 'notification.deliver' | 'notification.requestPermission';
  }
>;

export function isNotificationRequest(
  request: SurfacePlatformRequest,
): request is NotificationRequest {
  return (
    request.capability === 'notification.deliver' ||
    request.capability === 'notification.requestPermission'
  );
}

export async function performNotificationRequest(enabled: boolean, request: NotificationRequest) {
  if (!enabled) {
    return { status: 'disabled' };
  }
  if (request.capability === 'notification.requestPermission') {
    return { status: await requestDesktopNotificationPermission(window) };
  }
  const delivered = await deliverNotification(window, request.input);
  return { status: delivered ? 'delivered' : 'unavailable' };
}
