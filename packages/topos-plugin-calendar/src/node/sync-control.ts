import type { BackgroundLifecycleParticipant } from '@topos/plugin-node-api';
import { CALENDAR_CAPABILITY_ID } from '../browser.js';
import { requireCalendar, type CalendarHost } from './control.js';
import { createCalendarSync, type CalendarSyncPorts } from './sync-service.js';
const services = new WeakMap<object, ReturnType<typeof createCalendarSync>>();
export function startCalendarSync(
  owner: object,
  ports: CalendarSyncPorts,
): BackgroundLifecycleParticipant {
  const service = createCalendarSync(ports);
  services.get(owner)?.stop();
  services.set(owner, service);
  service.start();
  return service.lifecycle;
}
export function stopCalendarSync(owner: object) {
  services.get(owner)?.stop();
  services.delete(owner);
}
export const calendarSyncControl = {
  methods: [
    'calendar.sync.status',
    'calendar.sync.connect',
    'calendar.sync.disconnect',
    'calendar.sync.now',
  ],
  async handle(
    host: CalendarHost,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    await requireCalendar(() => host.platform.isCapabilityEnabled(CALENDAR_CAPABILITY_ID));
    const service = services.get(host.process);
    if (!service) {
      throw new Error('日历同步服务未启动，请重新启动应用。');
    }
    const provider = params.provider;
    if (provider !== 'outlook') {
      throw new Error('请选择邮箱类型。');
    }
    if (method === 'calendar.sync.connect') {
      await service.connect();
    }
    if (method === 'calendar.sync.disconnect') {
      await service.disconnect();
    }
    if (method === 'calendar.sync.now') {
      await service.synchronize();
    }
    return service.status();
  },
};
