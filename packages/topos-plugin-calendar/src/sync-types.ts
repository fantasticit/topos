export type CalendarProvider = 'outlook' | 'qq';
export interface CalendarSyncStatus {
  provider: CalendarProvider;
  connected: boolean;
  busy: boolean;
  lastSync: number | null;
  error: string;
  userCode?: string;
  expiresAt?: number;
}
