/** 可选富文本读取失败时保留 Body；不启动 Inspector 或修改 Outlook 项目。 */
export const richBodyScript = `
$script:richBodyBytes = 0
function Read-RichBody($appointment, $event) {
  if ($script:richBodyBytes -ge 8388608) { return }
  $properties = $null
  try {
    $properties = $appointment.PropertyAccessor
    $bytes = $properties.GetProperty('http://schemas.microsoft.com/mapi/proptag/0x10130102')
    if ($bytes.Length -gt 0 -and $bytes.Length -le 1048576) {
      $codepage = 65001
      try { $codepage = [int]$properties.GetProperty('http://schemas.microsoft.com/mapi/proptag/0x3FDE0003') } catch { }
      $html = [Text.Encoding]::GetEncoding($codepage).GetString([byte[]]$bytes)
      if ($html.Length -le 524288) { $event.notesHtml = $html }
    }
  } catch { } finally { Release-Com $properties }
  if (-not $event.notesHtml) {
    try {
      $rtf = [byte[]]$appointment.RTFBody
      if ($rtf.Length -gt 0 -and $rtf.Length -le 1572864) {
        $event.notesRtf = [Convert]::ToBase64String($rtf)
      }
    } catch { }
  }
  $script:richBodyBytes += [Text.Encoding]::UTF8.GetByteCount([string]$event.notesHtml) + ([string]$event.notesRtf).Length
}
function Calendar-Json($snapshot, [int]$maxBytes = 16770000) {
  $json = $snapshot | ConvertTo-Json -Depth 5 -Compress
  if ([Text.Encoding]::UTF8.GetByteCount($json) -gt $maxBytes) {
    # 富文本不得使原本可读的完整日历超出进程输出上限。
    foreach ($event in $snapshot.meetings) {
      $event.Remove('notesHtml')
      $event.Remove('notesRtf')
    }
    $json = $snapshot | ConvertTo-Json -Depth 5 -Compress
  }
  return $json
}
`;
