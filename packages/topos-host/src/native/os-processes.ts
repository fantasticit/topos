import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

export interface OsProcessSample {
  pid: number;
  ppid: number;
  startIdentity: string;
  rssBytes: number;
  cpuMs: number;
}
const exec = promisify(execFile);
function cpuMilliseconds(value: string): number {
  const [days, clock] = value.includes('-') ? value.split('-') : ['0', value];
  const parts = (clock ?? '').split(':').map(Number);
  return (Number(days) * 86400 + parts.reduce((sum, part) => sum * 60 + part, 0)) * 1000;
}
export function parseOsProcesses(text: string): OsProcessSample[] {
  return text.split('\n').flatMap((line) => {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 9) {
      return [];
    }
    const pid = Number(fields[0]),
      ppid = Number(fields[1]);
    const rssBytes = Number(fields[7]) * 1024;
    const cpuMs = cpuMilliseconds(fields[8] ?? '');
    if (
      !Number.isSafeInteger(pid) ||
      pid <= 0 ||
      !Number.isSafeInteger(ppid) ||
      !Number.isFinite(rssBytes) ||
      rssBytes < 0 ||
      !Number.isFinite(cpuMs) ||
      cpuMs < 0
    ) {
      return [];
    }
    return [{ pid, ppid, startIdentity: fields.slice(2, 7).join(' '), rssBytes, cpuMs }];
  });
}
/** 只读系统进程事实，固定程序与参数，不读取命令行或接受任意 PID。 */
export async function scanOsProcesses(): Promise<OsProcessSample[]> {
  if (process.platform === 'win32') {
    return scanWindowsProcesses();
  }
  const result = await exec('/bin/ps', ['-axo', 'pid=,ppid=,lstart=,rss=,time='], {
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    timeout: 2_000,
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
  });
  return parseOsProcesses(result.stdout);
}

async function scanWindowsProcesses(): Promise<OsProcessSample[]> {
  const root = process.env.SystemRoot;
  if (root === undefined || !path.win32.isAbsolute(root)) {
    throw new Error('无法定位系统进程采集程序。');
  }
  const executable = path.win32.join(
    root,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const script =
    '$ErrorActionPreference="Stop"; @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate,WorkingSetSize,KernelModeTime,UserModeTime) | ConvertTo-Json -Compress';
  const result = await exec(executable, ['-NoProfile', '-NonInteractive', '-Command', script], {
    maxBuffer: 4 * 1024 * 1024,
    timeout: 5_000,
    windowsHide: true,
  });
  const values: unknown = JSON.parse(result.stdout);
  if (!Array.isArray(values)) {
    throw new Error('系统进程采集返回了无效数据。');
  }
  return values.flatMap((value) => {
    const row = value as Record<string, unknown>;
    const pid = Number(row.ProcessId),
      ppid = Number(row.ParentProcessId);
    const rssBytes = Number(row.WorkingSetSize);
    const cpuMs = (Number(row.KernelModeTime) + Number(row.UserModeTime)) / 10_000;
    if (
      !Number.isSafeInteger(pid) ||
      pid <= 0 ||
      !Number.isSafeInteger(ppid) ||
      typeof row.CreationDate !== 'string' ||
      !Number.isFinite(rssBytes) ||
      rssBytes < 0 ||
      !Number.isFinite(cpuMs) ||
      cpuMs < 0
    ) {
      return [];
    }
    return [{ pid, ppid, startIdentity: row.CreationDate, rssBytes, cpuMs }];
  });
}
