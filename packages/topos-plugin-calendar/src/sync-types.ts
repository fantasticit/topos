export type CalendarProvider = 'outlook';
export interface CalendarSyncStatus {
  provider: CalendarProvider;
  connected: boolean;
  busy: boolean;
  lastSync: number | null;
  error: string;
}
