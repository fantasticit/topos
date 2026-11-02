export interface CalendarItem {
  source?: CalendarSource;
  id: string;
  revision: number;
  title: string;
  date: string;
  notes: string;
  notesHtml?: string | undefined;
  priority: 'high' | 'normal' | 'low';
  status: 'open' | 'done';
  workspaceId: string | null;
  dueAt: number | null;
  remindAt: number | null;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
  acknowledgedAt: number | null;
  notifiedAt: number | null;
}

export interface CalendarSource {
  provider: 'outlook' | 'qq';
  account: string;
  externalId: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  cancelled: boolean;
}
