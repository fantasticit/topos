import { CALENDAR_CAPABILITY_ID, CALENDAR_SURFACE } from '../browser.js';
import { createRoot } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { calendarSurface } from './entry.js';
import { CalendarReminders } from './ui/CalendarReminders.js';
import { calendarNavigation } from './model/navigation.js';
import { CalendarAppearance, calendarThemeOf } from './appearance.js';
import { CalendarLinks } from './ui/CalendarLinks.js';

const notifications = {
  async deliver(payload: { title: string; body: string }) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return false;
    }
    new Notification(payload.title, { body: payload.body });
    return true;
  },
  async requestPermission() {
    return (
      typeof Notification !== 'undefined' && (await Notification.requestPermission()) === 'granted'
    );
  },
};

export async function mountCalendarRemindersSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
) {
  const client = providedClient ?? (await connectPluginSurface('calendar-reminders'));
  const theme = await calendarThemeOf(client);
  const root = createRoot(element, surfaceRootOptions());
  const bridge = {
    call: (method: string, params?: Record<string, unknown>) => client.callControl(method, params),
  };
  const navigation = (await client.call('navigation.targets')) as {
    targets?: Record<string, string>;
  };
  root.render(
    <CalendarAppearance initialTheme={theme}>
      <CalendarReminders
        bridge={bridge}
        notifications={notifications}
        onOpen={(item) => {
          if (item !== undefined) {
            calendarNavigation.open(item.date);
          }
          const handle = navigation.targets?.[CALENDAR_SURFACE.id];
          if (handle !== undefined) {
            void client.call('navigation.open', { handle });
          }
        }}
      />
    </CalendarAppearance>,
  );
  return () => {
    root.unmount();
    if (providedClient === undefined) {
      client.close();
    }
  };
}

export async function mountPluginSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
) {
  const client = providedClient ?? (await connectPluginSurface(CALENDAR_SURFACE.id));
  const theme = await calendarThemeOf(client);
  const root = createRoot(element, surfaceRootOptions());
  try {
    const listed = (await client.call('workspace.list')) as {
      workspaces?: { id: string; name: string }[];
    };
    const bridge = {
      call: (method: string, params?: Record<string, unknown>) =>
        client.callControl(method, params),
    };
    const Page = calendarSurface.Component;
    root.render(
      <CalendarAppearance initialTheme={theme}>
        <CalendarLinks client={client}>
          <Page
            active
            context={{
              bridge,
              workspaces: listed.workspaces ?? [],
              workspaceId: '',
              models: [],
              assets: [],
              summons: [],
              capabilities: [{ id: CALENDAR_CAPABILITY_ID, enabled: true }],
              onWorkspace: () => undefined,
              onConfigureModel: () => undefined,
              onCompose: (text) => {
                void client.call('composer.insertText', { text });
              },
            }}
          />
        </CalendarLinks>
      </CalendarAppearance>,
    );
  } catch (error) {
    root.unmount();
    if (providedClient === undefined) {
      client.close();
    }
    throw error;
  }
  return () => {
    root.unmount();
    if (providedClient === undefined) {
      client.close();
    }
  };
}
