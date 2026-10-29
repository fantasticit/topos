import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { localOutlookScript } from '@/node/outlook/local-script.js';
import { importMeetings } from '@/node/import-events.js';
import type { LocalCalendarSnapshot } from '@/node/outlook/local.js';
import type { CalendarItem } from '@/types.js';

function readSnapshot(moved = false): LocalCalendarSnapshot {
  const fixture = `
$script:index = 0
$script:sorted = $false
$sample = @(
  [pscustomobject]@{ GlobalAppointmentID='series'; EntryID='entry'; IsRecurring=$true; RecurrenceState=2; StartUTC=[datetime]'2026-10-29T01:00:00'; EndUTC=[datetime]'2026-10-29T02:00:00'; Subject='重复会议'; Body='备注'; AllDayEvent=$false; MeetingStatus=1; ReminderSet=$true; ReminderMinutesBeforeStart=15 },
  [pscustomobject]@{ GlobalAppointmentID='series'; EntryID='entry'; IsRecurring=$true; StartUTC=[datetime]'2026-10-30T01:00:00'; EndUTC=[datetime]'2026-10-30T02:00:00'; Subject='取消实例'; Body=''; AllDayEvent=$false; MeetingStatus=5; ReminderSet=$false; ReminderMinutesBeforeStart=0 }
)
$selection = [pscustomobject]@{}
$selection | Add-Member ScriptMethod GetFirst { $script:index = 0; return $sample[0] }
$selection | Add-Member ScriptMethod GetNext { $script:index++; if ($script:index -lt $sample.Count) { return $sample[$script:index] }; return $null }
$items = [pscustomobject]@{ IncludeRecurrences=$false }
$items | Add-Member ScriptMethod Sort { param($key); if ($key -ne '[Start]') { throw 'sort' }; $script:sorted=$true }
$items | Add-Member ScriptMethod Restrict { param($filter); if (-not $script:sorted -or -not $this.IncludeRecurrences -or -not $filter.Contains('[End]')) { throw 'filter' }; return $selection }
$folderFixture = [pscustomobject]@{ Items=$items; StoreID='store'; EntryID='calendar' }
$namespaceFixture = [pscustomobject]@{}
$namespaceFixture | Add-Member ScriptMethod GetDefaultFolder { param($id); if ($id -ne 9) { throw 'folder' }; return $folderFixture }
$appFixture = [pscustomobject]@{}
$appFixture | Add-Member ScriptMethod GetNamespace { param($name); if ($name -ne 'MAPI') { throw 'namespace' }; return $namespaceFixture }
`;
  // 仅替换 COM 激活边界，其余执行生产脚本，验证 PowerShell 行为而非字符串形状。
  const script =
    fixture +
    (moved
      ? `
$sample[0].StartUTC = [datetime]'2026-10-29T02:00:00'
$sample[0].EndUTC = [datetime]'2026-10-29T03:00:00'
$sample[0].RecurrenceState = 3
$properties = [pscustomobject]@{}
$properties | Add-Member ScriptMethod GetProperty { param($schema); if ($schema -ne 'http://schemas.microsoft.com/mapi/id/{00062002-0000-0000-C000-000000000046}/82280040') { throw 'schema' }; return [datetime]'2026-10-29T01:00:00' }
$sample[0] | Add-Member NoteProperty PropertyAccessor $properties
`
      : '') +
    localOutlookScript(Date.UTC(2026, 9, 28), Date.UTC(2026, 10, 1)).replace(
      'New-Object -ComObject Outlook.Application',
      '$appFixture',
    );
  const output = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 15000 },
  );
  return JSON.parse(output) as LocalCalendarSnapshot;
}
it.skipIf(process.platform !== 'win32')(
  '实际 PowerShell 执行排序、重复实例遍历、UTC转换和取消标记',
  () => {
    const data = readSnapshot();
    const start = Date.UTC(2026, 9, 29, 1);
    expect(data.account).toBe('local:store:calendar');
    expect(data.meetings).toEqual([
      {
        externalId: `series:${start}`,
        title: '重复会议',
        notes: '备注',
        startAt: start,
        endAt: start + 3600000,
        remindAt: start - 900000,
        allDay: false,
        cancelled: false,
      },
      {
        externalId: `series:${start + 86400000}`,
        title: '取消实例',
        notes: '',
        startAt: start + 86400000,
        endAt: start + 90000000,
        remindAt: null,
        allDay: false,
        cancelled: true,
      },
    ]);
  },
);

it.skipIf(process.platform !== 'win32')('重复实例改期后更新原记录，不产生取消的旧会议', () => {
  const from = Date.UTC(2026, 9, 28),
    to = Date.UTC(2026, 10, 1);
  const first = readSnapshot();
  const items: CalendarItem[] = [];
  importMeetings(items, 'outlook', first.account, first.meetings, from, to, from);
  const original = items.find((one) => !one.source?.cancelled)!;
  const moved = readSnapshot(true);
  importMeetings(items, 'outlook', moved.account, moved.meetings, from, to, from);
  expect(items).toHaveLength(2);
  expect(items.find((one) => one.id === original.id)?.source).toMatchObject({
    cancelled: false,
    startAt: Date.UTC(2026, 9, 29, 2),
  });
});
