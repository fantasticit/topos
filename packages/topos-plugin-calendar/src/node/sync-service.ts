import type { CalendarSyncStatus } from '../sync-types.js';
import { createBackgroundLifecycle, userDataDocKey } from '@topos/plugin-node-api';
import { calendarStore, type CalendarDocuments } from './store.js';
import type { LocalCalendarReader } from './outlook/local.js';

export interface CalendarSyncPorts {
  docs: CalendarDocuments;
  userId: string;
  enabled(): Promise<boolean>;
  readCalendar: LocalCalendarReader;
}
interface Saved {
  account: string;
  connected: boolean;
  lastSync: number | null;
}
const INTERVAL = 300000;
const DAY = 86400000;
export function createCalendarSync(ports: CalendarSyncPorts) {
  return new CalendarSyncService(ports);
}
class CalendarSyncService {
  private store: ReturnType<typeof calendarStore>;
  private active: { abort: AbortController; promise: Promise<void> } | undefined;
  readonly lifecycle = createBackgroundLifecycle();
  private error = '';
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private nextAttempt = 0;
  constructor(private ports: CalendarSyncPorts) {
    this.store = calendarStore(ports.docs, ports.userId);
  }
  key = () => userDataDocKey(this.ports.userId, 'calendar', 'outlook-local-sync.json');
  read = async (): Promise<Saved | undefined> => {
    const raw = await this.ports.docs.read(this.key());
    return raw ? (JSON.parse(raw) as Saved) : undefined;
  };
  check = async (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (this.stopped || !(await this.ports.enabled())) {
      throw new Error('日历同步已停止。');
    }
    signal.throwIfAborted();
  };
  exclusive = (action: (signal: AbortSignal) => Promise<void>) =>
    this.lifecycle.run(() => this.runExclusive(action));

  private async runExclusive(action: (signal: AbortSignal) => Promise<void>) {
    if (this.active) {
      throw new Error('正在处理当前连接，请稍后重试。');
    }
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(180000)]);
    const promise = Promise.resolve().then(async () => {
      await this.check(signal);
      await action(signal);
    });
    this.active = { abort, promise };
    try {
      await promise;
    } finally {
      this.active = undefined;
    }
  }
  status = async (): Promise<CalendarSyncStatus> => {
    const saved = await this.read();
    return {
      provider: 'outlook',
      connected: saved?.connected === true,
      busy: Boolean(this.active),
      lastSync: saved?.lastSync ?? null,
      error: this.error,
    };
  };
  synchronize = async (connecting = false) =>
    this.exclusive(async (signal) => {
      try {
        const saved = await this.read();
        if (!connecting && !saved?.connected) {
          throw new Error('请先连接经典版 Outlook。');
        }
        if (connecting && saved?.connected) {
          throw new Error('请先断开当前连接。');
        }
        const now = Date.now();
        const from = now - 90 * DAY;
        const to = now + 365 * DAY;
        const snapshot = await this.ports.readCalendar(from, to, signal);
        await this.check(signal);
        if (!connecting && saved?.account !== snapshot.account) {
          throw new Error('Outlook 默认日历已更换。请断开连接后重新连接，以同步当前日历。');
        }
        await this.store.importMeetings(
          'outlook',
          snapshot.account,
          snapshot.meetings,
          from,
          to,
          () => this.check(signal),
        );
        await this.check(signal);
        await this.ports.docs.write(
          this.key(),
          JSON.stringify({ account: snapshot.account, connected: true, lastSync: now }),
        );
        this.error = '';
      } catch (error) {
        this.error =
          error instanceof Error ? error.message : '日历同步未完成，请检查经典版 Outlook 后重试。';
        throw error;
      }
    });
  connect = () => this.synchronize(true);
  disconnect = () =>
    this.lifecycle.run(async () => {
      const running = this.active;
      running?.abort.abort();
      await running?.promise.catch(() => undefined);
      await this.runExclusive(async () => {
        const saved = await this.read();
        await this.ports.docs.write(this.key(), JSON.stringify({ ...saved, connected: false }));
      });
      this.error = '';
    });
  tick = async () => {
    if (this.stopped) {
      return;
    }
    try {
      if (await this.ports.enabled()) {
        const saved = await this.read();
        if (
          !this.active &&
          !this.lifecycle.frozen &&
          saved?.connected &&
          Date.now() >= this.nextAttempt &&
          (saved.lastSync === null || Date.now() - saved.lastSync >= INTERVAL)
        ) {
          this.nextAttempt = Date.now() + INTERVAL;
          void this.synchronize().catch(() => undefined);
        }
      } else {
        this.active?.abort.abort();
      }
    } catch {
      this.error = '无法读取本地同步状态，请重新连接经典版 Outlook。';
    }
    if (!this.stopped) {
      this.timer = setTimeout(() => void this.tick(), 5000);
      this.timer.unref?.();
    }
  };
  start = () => {
    if (!this.timer && !this.stopped) {
      this.timer = setTimeout(() => void this.tick(), 0);
      this.timer.unref?.();
    }
  };
  stop = () => {
    this.stopped = true;
    clearTimeout(this.timer);
    this.active?.abort.abort();
  };
}
