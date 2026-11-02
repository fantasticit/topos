import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { richBodyScript } from '@/node/outlook/rich-body-script.js';

function execute(
  fixture: string,
  output = '$event | ConvertTo-Json -Compress',
): Record<string, string> {
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
function Release-Com($value) { }
${richBodyScript}
${fixture}
$event = @{}
Read-RichBody $appointment $event
${output}
`;
  return JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 },
    ),
  ) as Record<string, string>;
}
it.skipIf(process.platform !== 'win32')(
  '真实 PowerShell 按 Outlook 代码页解码中文 HTML 表格',
  () => {
    const data = execute(`
$properties = [pscustomobject]@{}
$properties | Add-Member ScriptMethod GetProperty {
  param($schema)
  if ($schema.EndsWith('0x3FDE0003')) { return 936 }
  if ($schema.EndsWith('0x10130102')) { return [Text.Encoding]::GetEncoding(936).GetBytes('<table><tr><td>会议主题</td></tr></table>') }
  throw 'unexpected property'
}
$appointment = [pscustomobject]@{ PropertyAccessor=$properties }
`);
    expect(data.notesHtml).toBe('<table><tr><td>会议主题</td></tr></table>');
    expect(data).not.toHaveProperty('notesRtf');
  },
);
it.skipIf(process.platform !== 'win32')('缺少 HTML 时传递 RTF，纯文本项目不阻断同步', () => {
  const fixture =
    "$appointment = [pscustomobject]@{ RTFBody=[Text.Encoding]::ASCII.GetBytes('{\\rtf1 plain}') }";
  expect(execute(fixture).notesRtf).toBe(Buffer.from('{\\rtf1 plain}').toString('base64'));
  expect(execute('$appointment = [pscustomobject]@{}')).toEqual({});
});
it.skipIf(process.platform !== 'win32')('富文本使输出超预算时保留全部纯文本会议', () => {
  const data = execute(
    `
$snapshot = @{ account='local:store:folder'; meetings=@(@{ notes='正文'; notesHtml=('x' * 300) }, @{ notes='下一场'; notesRtf=('x' * 300) }) }
`,
    'Calendar-Json $snapshot 256',
  );
  expect(data).toEqual({
    account: 'local:store:folder',
    meetings: [{ notes: '正文' }, { notes: '下一场' }],
  });
});
