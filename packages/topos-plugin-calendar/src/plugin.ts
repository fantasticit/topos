import {
  backgroundServiceContribution,
  controlContribution,
  toolExtensionContribution,
  type PluginControlContext,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { calendarCredentials } from './node/credentials.js';
import { calendarControl, type CalendarHost } from './node/control.js';
import { calendarToolExtension } from './node/extension.js';
import { calendarSyncControl, startCalendarSync, stopCalendarSync } from './node/sync-control.js';
import { createQqReader } from './node/mail/qq.js';
import { CALENDAR_SURFACE } from './browser.js';

function ownerOf(context: PluginControlContext): CalendarHost {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new Error('日历服务缺少用户数据上下文，请重新连接后台服务。');
  }
  return {
    process: context.runtime,
    userId: context.userId,
    platform: {
      isCapabilityEnabled: (id) => context.capabilities?.isEnabled(id) ?? Promise.resolve(true),
    },
  };
}

const controls = controlContribution(
  [...calendarControl.methods, ...calendarSyncControl.methods],
  async (context, method, params) => {
    context.signal?.throwIfAborted();
    const owner = ownerOf(context);
    return method.startsWith('calendar.sync.')
      ? calendarSyncControl.handle(owner, method, params)
      : calendarControl.handle(owner, method, params);
  },
);

const background = backgroundServiceContribution(async (context) => {
  const owner = ownerOf(context);
  const lifetime = new AbortController();
  const credentials = calendarCredentials(context.peers, lifetime.signal);
  startCalendarSync(owner.process, {
    docs: owner.process.docs,
    userId: owner.userId,
    enabled: async () => true,
    fetch: (url, init) => fetch(url, init),
    readMail: createQqReader(),
    readSecret: credentials.readSecret,
    writeSecret: credentials.writeSecret,
  });
  return {
    close: () => {
      lifetime.abort();
      stopCalendarSync(owner.process);
    },
  };
});

const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(calendarToolExtension());
    for (const id of ['calendar_list', 'calendar_save', 'calendar_remove']) {
      registrar.register('tool', id, tools);
    }
    for (const method of controls.methods) {
      registrar.register('control', method, controls);
    }
    registrar.register('surface', CALENDAR_SURFACE.id, {
      definition: CALENDAR_SURFACE,
      entry: 'dist/surface-app/embedded.js',
      export: 'mountPluginSurface',
    });
    registrar.register('surface', 'calendar-reminders', {
      definition: { ...CALENDAR_SURFACE, id: 'calendar-reminders', title: '事项提醒' },
      entry: 'dist/surface-app/embedded.js',
      export: 'mountCalendarRemindersSurface',
    });
    registrar.register('background-service', 'calendar-sync', background);
  },
};
export default plugin;
