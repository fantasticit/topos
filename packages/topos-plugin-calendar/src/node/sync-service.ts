import type { CalendarProvider, CalendarSyncStatus } from '../sync-types.js';
import { userDataDocKey } from '@topos/plugin-node-api';
import { calendarStore, type CalendarDocuments } from './store.js';
import {
  accessToken,
  pollDevice,
  startDevice,
  type DeviceAuthorization,
  type OutlookCredential,
} from './outlook/auth.js';
import { outlookAccount, outlookEvents, type FetchPort } from './outlook/graph.js';
import { qqCredential, type MailCursor, type MailReader } from './mail/qq.js';
import { invitations, type Invitation } from './mail/invitations.js';

export interface CalendarSyncPorts {
  docs: CalendarDocuments;
  userId: string;
  enabled(): Promise<boolean>;
  fetch: FetchPort;
  readMail: MailReader;
  readSecret(id: string): Promise<Record<string, string> | undefined>;
  writeSecret(id: string, value: Record<string, string> | undefined): Promise<void>;
}
interface Saved {
  account: string;
  lastSync: number | null;
  cursor?: MailCursor;
  invitations?: Invitation[];
}
interface Running {
  abort: AbortController;
  promise: Promise<unknown>;
}
const INTERVAL = 300000;
const DAY = 86400000;
export function createCalendarSync(ports: CalendarSyncPorts) {
  return new CalendarSyncService(ports);
}
class CalendarSyncService {
  private store: ReturnType<typeof calendarStore>;
  private active = new Map<CalendarProvider, Running>();
  private errors = new Map<CalendarProvider, string>();
  private stopped = false;
  private device: DeviceAuthorization | undefined;
  private authPollAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private nextAttempt = new Map<CalendarProvider, number>();
  constructor(private ports: CalendarSyncPorts) {
    this.store = calendarStore(ports.docs, ports.userId);
  }
  key = (provider: CalendarProvider) =>
    userDataDocKey(this.ports.userId, 'calendar', `${provider}-sync.json`);
  secretKey = (provider: CalendarProvider) => `calendar-${provider}`;
  read = async (provider: CalendarProvider): Promise<Saved | undefined> => {
    const raw = await this.ports.docs.read(this.key(provider));
    return raw ? (JSON.parse(raw) as Saved) : undefined;
  };
  check = async (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (this.stopped || !(await this.ports.enabled())) {
      throw new Error('日历同步已停止。');
    }
    signal.throwIfAborted();
  };
  exclusive = async <T>(
    provider: CalendarProvider,
    action: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (this.active.has(provider)) {
      throw new Error('正在处理当前连接，请稍后重试。');
    }
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(180000)]);
    const promise = Promise.resolve().then(async () => {
      await this.check(signal);
      return action(signal);
    });
    this.active.set(provider, { abort, promise });
    try {
      return await promise;
    } finally {
      this.active.delete(provider);
    }
  };
  status = async (provider: CalendarProvider): Promise<CalendarSyncStatus> => {
    const saved = await this.read(provider);
    return {
      provider,
      connected: Boolean(await this.ports.readSecret(this.secretKey(provider))),
      busy: this.active.has(provider),
      lastSync: saved?.lastSync ?? null,
      error: this.errors.get(provider) ?? '',
      ...(provider === 'outlook' && this.device
        ? { userCode: this.device.userCode, expiresAt: this.device.expiresAt }
        : {}),
    };
  };
  synchronize = async (provider: CalendarProvider) =>
    this.exclusive(provider, async (signal) => {
      const credential = await this.ports.readSecret(this.secretKey(provider));
      if (!credential) {
        throw new Error('请先连接邮箱。');
      }
      const saved = await this.read(provider);
      if (!saved) {
        throw new Error('连接信息不完整，请重新连接。');
      }
      const now = Date.now();
      const from = now - 90 * DAY;
      const to = now + 365 * DAY;
      try {
        if (provider === 'outlook') {
          const token = await accessToken(
            this.ports.fetch,
            credential as unknown as OutlookCredential,
            signal,
          );
          await this.check(signal);
          await this.ports.writeSecret(this.secretKey(provider), { ...token.credential });
          await this.check(signal);
          const meetings = await outlookEvents(this.ports.fetch, token.token, from, to, signal);
          await this.check(signal);
          await this.store.importMeetings(provider, saved.account, meetings, from, to, () =>
            this.check(signal),
          );
        } else {
          const batch = await this.ports.readMail(qqCredential(credential), saved.cursor, signal);
          const result = await invitations(saved.invitations ?? [], batch.calendars, from, to);
          await this.check(signal);
          await this.store.importMeetings(provider, saved.account, result.meetings, from, to, () =>
            this.check(signal),
          );
          saved.cursor = batch.cursor;
          saved.invitations = result.records;
        }
        await this.check(signal);
        await this.ports.docs.write(
          this.key(provider),
          JSON.stringify({ ...saved, lastSync: now }),
        );
        this.errors.delete(provider);
      } catch {
        this.errors.set(provider, '同步未完成。请检查网络和授权后重试；已有会议已保留。');
        throw new Error(this.errors.get(provider));
      }
    });
  disconnect = async (provider: CalendarProvider) => {
    if (provider === 'outlook') {
      this.device = undefined;
    }
    const running = this.active.get(provider);
    running?.abort.abort();
    await running?.promise.catch(() => undefined);
    await this.exclusive(provider, async () => {
      await this.ports.writeSecret(this.secretKey(provider), undefined);
    });
    this.errors.delete(provider);
  };
  connect = async (provider: CalendarProvider, input: Record<string, unknown>) => {
    if (await this.ports.readSecret(this.secretKey(provider))) {
      throw new Error('请先断开当前账号，再连接其他账号。');
    }
    await this.exclusive(provider, async (signal) => {
      if (provider === 'outlook') {
        this.device = await startDevice(this.ports.fetch, input, signal, Date.now());
        await this.check(signal);
        this.authPollAt = Date.now() + this.device.interval;
      } else {
        const credential = qqCredential(input);
        // 先验证收件权限，再保存凭据；测试结果留给首轮同步使用。
        const batch = await this.ports.readMail(credential, undefined, signal);
        const previous = await this.read(provider);
        const result = await invitations(
          previous?.account === credential.email ? (previous.invitations ?? []) : [],
          batch.calendars,
          Date.now() - 90 * DAY,
          Date.now() + 365 * DAY,
        );
        await this.check(signal);
        const saved: Saved = { account: credential.email, lastSync: null };
        await this.ports.docs.write(this.key(provider), JSON.stringify(saved));
        await this.check(signal);
        await this.ports.writeSecret(this.secretKey(provider), { ...credential });
        await this.check(signal);
        await this.store.importMeetings(
          provider,
          saved.account,
          result.meetings,
          Date.now() - 90 * DAY,
          Date.now() + 365 * DAY,
          () => this.check(signal),
        );
        await this.check(signal);
        await this.ports.docs.write(
          this.key(provider),
          JSON.stringify({
            ...saved,
            cursor: batch.cursor,
            invitations: result.records,
            lastSync: Date.now(),
          }),
        );
      }
    });
    this.errors.delete(provider);
  };
  authorize = async () => {
    const current = this.device;
    if (!current || this.active.has('outlook') || Date.now() < this.authPollAt) {
      return;
    }
    if (Date.now() >= current.expiresAt) {
      this.device = undefined;
      this.errors.set('outlook', '授权已过期，请重新连接。');
      return;
    }
    await this.exclusive('outlook', async (signal) => {
      const credential = await pollDevice(this.ports.fetch, current, signal);
      this.authPollAt = Date.now() + current.interval;
      await this.check(signal);
      if (this.device !== current || !credential) {
        return;
      }
      const token = await accessToken(this.ports.fetch, credential, signal);
      const account = await outlookAccount(this.ports.fetch, token.token, signal);
      await this.check(signal);
      await this.ports.docs.write(this.key('outlook'), JSON.stringify({ account, lastSync: null }));
      await this.check(signal);
      await this.ports.writeSecret(this.secretKey('outlook'), { ...token.credential });
      this.device = undefined;
    }).catch(() => {
      this.device = undefined;
      this.errors.set('outlook', '授权失败，请检查应用配置后重新连接。');
    });
  };
  tick = async () => {
    if (this.stopped) {
      return;
    }
    try {
      if (await this.ports.enabled()) {
        void this.authorize();
        for (const provider of ['outlook', 'qq'] as const) {
          if (
            !this.active.has(provider) &&
            (await this.ports.readSecret(this.secretKey(provider)))
          ) {
            const saved = await this.read(provider);
            if (
              Date.now() >= (this.nextAttempt.get(provider) ?? 0) &&
              (!saved?.lastSync || Date.now() - saved.lastSync >= INTERVAL)
            ) {
              this.nextAttempt.set(provider, Date.now() + INTERVAL);
              void this.synchronize(provider).catch(() => undefined);
            }
          }
        }
      } else {
        this.device = undefined;
        for (const running of this.active.values()) {
          running.abort.abort();
        }
      }
    } catch {
      /* 状态与错误由下一次页面查询展示，不输出凭据或远端响应。 */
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
    this.device = undefined;
    clearTimeout(this.timer);
    for (const running of this.active.values()) {
      running.abort.abort();
    }
  };
}
