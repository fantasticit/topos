import { createRoot } from 'react-dom/client';
import { CalendarItems } from '../../../../packages/topos-plugin-calendar/src/surface/ui/CalendarItems.js';
import { CalendarAppearance } from '../../../../packages/topos-plugin-calendar/src/surface/appearance.js';
import type { CalendarItem } from '../../../../packages/topos-plugin-calendar/src/types.js';

document.documentElement.dataset.scheme = location.hash === '#dark' ? 'dark' : 'light';
const source = await fetch('./design.html').then((response) => response.text());
const notesHtml = new DOMParser()
  .parseFromString(source, 'text/html')
  .querySelector('.body')!.innerHTML;
const now = Date.now();
const item: CalendarItem = {
  id: 'preview',
  revision: 1,
  title: '项目进度会议',
  date: '2026-11-02',
  notes: '会议正文',
  notesHtml,
  priority: 'normal',
  status: 'open',
  workspaceId: null,
  source: {
    provider: 'outlook',
    account: 'local:preview',
    externalId: 'preview',
    startAt: now,
    endAt: now + 3600000,
    allDay: false,
    cancelled: false,
  },
  dueAt: now + 3600000,
  remindAt: null,
  completedAt: null,
  createdAt: now,
  updatedAt: now,
  acknowledgedAt: null,
  notifiedAt: null,
};
createRoot(document.getElementById('root')!).render(
  <CalendarAppearance initialTheme={{}}>
    <CalendarItems
      items={[item]}
      monthView
      disabled={false}
      onEdit={() => undefined}
      onChange={async () => undefined}
    />
  </CalendarAppearance>,
);
