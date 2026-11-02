import type { ProcessRunner } from '@topos/core';
import type { Meeting } from '../import-events.js';
import { localOutlookScript } from './local-script.js';
import { richBody } from './rich-body.js';

export interface LocalCalendarSnapshot {
  account: string;
  meetings: Meeting[];
}
export type LocalCalendarReader = (
  from: number,
  to: number,
  signal: AbortSignal,
) => Promise<LocalCalendarSnapshot>;
export const LOCAL_OUTLOOK_ERROR =
  '未能读取本机日历。请确认已安装 Windows 经典版 Outlook、已配置账号，并在 Outlook 中处理可能出现的访问提示后重试。';
interface ReaderOptions {
  runner: ProcessRunner;
  cwd: string;
  platform?: string;
  env?: Record<string, string>;
}
function outlookEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of [
    'SystemRoot',
    'WINDIR',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'TEMP',
    'TMP',
    'PATH',
  ]) {
    const value = process.env[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return env;
}
function meeting(value: unknown): Meeting {
  const one = value as (Meeting & { notesRtf?: unknown }) | null;
  if (
    !one ||
    typeof one.externalId !== 'string' ||
    !one.externalId ||
    typeof one.title !== 'string' ||
    typeof one.notes !== 'string' ||
    !Number.isSafeInteger(one.startAt) ||
    !Number.isSafeInteger(one.endAt) ||
    one.endAt < one.startAt ||
    typeof one.allDay !== 'boolean' ||
    typeof one.cancelled !== 'boolean' ||
    (one.remindAt !== null && !Number.isSafeInteger(one.remindAt))
  ) {
    throw new Error(LOCAL_OUTLOOK_ERROR);
  }
  const fields = { ...one };
  delete fields.notesRtf;
  const notesHtml = richBody(one);
  delete fields.notesHtml;
  return {
    ...fields,
    ...(notesHtml ? { notesHtml } : {}),
    title: one.title.slice(0, 500) || '未命名会议',
    notes: one.notes.slice(0, 10000),
  };
}
export function createLocalOutlookReader(options: ReaderOptions): LocalCalendarReader {
  return async (from, to, signal) => {
    signal.throwIfAborted();
    if ((options.platform ?? process.platform) !== 'win32') {
      throw new Error(
        '本地日历同步仅支持 Windows 经典版 Outlook。请在安装并配置该客户端的 Windows 电脑上连接。',
      );
    }
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from >= to) {
      throw new Error('日历同步日期范围无效。');
    }
    const encoded = Buffer.from(localOutlookScript(from, to), 'utf16le').toString('base64');
    const result = await options.runner.run({
      argv: [
        'powershell.exe',
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-WindowStyle',
        'Hidden',
        '-EncodedCommand',
        encoded,
      ],
      cwd: options.cwd,
      env: options.env ?? outlookEnvironment(),
      timeoutMs: 120000,
      maxOutputBytes: 16 * 1024 * 1024,
      signal,
    });
    signal.throwIfAborted();
    if (result.exitCode !== 0 || result.timedOut || result.outputTruncated || result.spawnError) {
      throw new Error(LOCAL_OUTLOOK_ERROR);
    }
    let data: LocalCalendarSnapshot;
    try {
      data = JSON.parse(result.stdout.replace(/^\uFEFF/, '')) as LocalCalendarSnapshot;
    } catch {
      throw new Error(LOCAL_OUTLOOK_ERROR);
    }
    if (
      !data ||
      typeof data.account !== 'string' ||
      !data.account.startsWith('local:') ||
      !Array.isArray(data.meetings) ||
      data.meetings.length > 10000
    ) {
      throw new Error(LOCAL_OUTLOOK_ERROR);
    }
    const meetings = data.meetings.map(meeting);
    if (new Set(meetings.map((one) => one.externalId)).size !== meetings.length) {
      throw new Error(LOCAL_OUTLOOK_ERROR);
    }
    return {
      account: data.account,
      meetings: meetings.filter((one) => one.endAt >= from && one.startAt < to),
    };
  };
}
