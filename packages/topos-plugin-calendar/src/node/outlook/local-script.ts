import { richBodyScript } from './rich-body-script.js';
/** 固定脚本通过宿主运行器执行；日期由已校验的整数注入，不接受用户脚本。 */
export function localOutlookScript(from: number, to: number): string {
  return `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
function Release-Com($value) {
  if ($null -ne $value -and [Runtime.InteropServices.Marshal]::IsComObject($value)) {
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($value)
  }
}
function Milliseconds([datetime]$value) {
  return ([datetimeoffset][datetime]::SpecifyKind($value, [DateTimeKind]::Utc)).ToUnixTimeMilliseconds()
}
${richBodyScript}
$app = $null; $session = $null; $folder = $null; $items = $null; $selected = $null; $item = $null
try {
  $app = New-Object -ComObject Outlook.Application
  $session = $app.GetNamespace('MAPI')
  $folder = $session.GetDefaultFolder(9)
  $items = $folder.Items
  $items.Sort('[Start]')
  $items.IncludeRecurrences = $true
  $from = [DateTimeOffset]::FromUnixTimeMilliseconds(${from}).LocalDateTime
  $to = [DateTimeOffset]::FromUnixTimeMilliseconds(${to}).LocalDateTime.AddMinutes(1)
  $filter = "[End] >= '" + $from.ToString('g') + "' AND [Start] < '" + $to.ToString('g') + "'"
  $selected = $items.Restrict($filter)
  $events = New-Object 'System.Collections.Generic.List[object]'
  $item = $selected.GetFirst()
  while ($null -ne $item) {
    if ($events.Count -ge 10000) { throw 'Calendar limit exceeded' }
    $start = Milliseconds $item.StartUTC
    $end = Milliseconds $item.EndUTC
    $id = [string]$item.GlobalAppointmentID
    if (-not $id) { $id = [string]$item.EntryID }
    if ($item.IsRecurring) {
      $originalStart = $start
      if ([int]$item.RecurrenceState -eq 3) {
        $accessor = $item.PropertyAccessor
        try {
          # PidLidExceptionReplaceTime 是异常实例替换的原始 UTC 时间，改期后仍保持不变。
          $originalStart = Milliseconds ($accessor.GetProperty('http://schemas.microsoft.com/mapi/id/{00062002-0000-0000-C000-000000000046}/82280040'))
        } finally { Release-Com $accessor }
      }
      $id += ':' + $originalStart
    }
    $reminder = $null
    if ($item.ReminderSet) { $reminder = $start - ([double]$item.ReminderMinutesBeforeStart * 60000) }
    $event = @{
      externalId = $id; title = [string]$item.Subject; notes = [string]$item.Body
      startAt = $start; endAt = $end; allDay = [bool]$item.AllDayEvent
      cancelled = ([int]$item.MeetingStatus -in @(5, 7)); remindAt = $reminder
    }
    Read-RichBody $item $event
    $events.Add($event)
    Release-Com $item
    $item = $null
    $item = $selected.GetNext()
  }
  $result = @{ account = 'local:' + $folder.StoreID + ':' + $folder.EntryID; meetings = @($events.ToArray()) }
  Calendar-Json $result
} catch {
  [Console]::Error.WriteLine('Local Outlook calendar read failed')
  exit 1
} finally {
  Release-Com $item
  Release-Com $selected
  Release-Com $items
  Release-Com $folder
  Release-Com $session
  Release-Com $app
}
`;
}
