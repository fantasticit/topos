Add-Type -AssemblyName System.Drawing
$canvas = [Drawing.Bitmap]::new(1200,740)
$g = [Drawing.Graphics]::FromImage($canvas)
$g.SmoothingMode = 'AntiAlias'
$g.Clear([Drawing.ColorTranslator]::FromHtml('#f2f2f4'))
function Text($value, $x, $y, $size=15, $color='#252529') {
  $font = [Drawing.Font]::new('Microsoft YaHei UI', $size)
  $brush = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
  $g.DrawString($value,$font,$brush,$x,$y)
  $font.Dispose(); $brush.Dispose()
}
function Panel($x,$y,$w,$h,$color) {
  $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
  $g.FillRectangle($brush,$x,$y,$w,$h); $brush.Dispose()
}
Text 'S1 / V1  兼容性与失败反馈 · 设计初稿 · 2026-09-18' 32 22 22
Text '局部修复：保留现有菜单、配置入口与对话错误呈现；不新增弹窗或动画。' 32 65 15
Panel 32 110 550 360 '#ffffff'
Text '① 打开 @ 菜单 / 亮色' 52 126 17
Text '执行 Agent' 54 173 13 '#66666c'
Text '象外' 58 212 17
Text '内置' 472 214 13 '#66666c'
Text 'Claude Code' 58 258 17 '#66666c'
Text '需更新' 458 260 13 '#946000'
Text 'Codex' 58 304 17
Text 'Gemini CLI' 58 350 17
Text '+  配置外部 Agent' 58 410 15 '#006edb'
Panel 610 110 550 360 '#1a1a1e'
Text '② 已知不可用 / 暗色' 630 126 17 '#f2f2f5'
Text '执行 Agent' 632 173 13 '#b0b0b7'
Text '象外' 636 212 17 '#f2f2f5'
Text '内置' 1048 214 13 '#b0b0b7'
Text 'Claude Code' 636 258 17 '#b0b0b7'
Text '需更新' 1036 260 13 '#f0bb60'
Text 'Codex' 636 304 17 '#b0b0b7'
Text '需登录' 1036 306 13 '#f0bb60'
Text 'Gemini CLI' 636 350 17 '#f2f2f5'
Text '+  配置外部 Agent' 636 410 15 '#75b8ff'
Panel 32 492 1128 153 '#ffffff'
Text '③ 运行失败 / 对话保留具体原因' 52 508 17
Text 'Claude Code' 56 547 16
Text '执行未完成：程序不支持当前执行所需的参数。请更新程序后重试。' 56 584 15
Text '禁用行保留名称和原因；鼠标、Enter 均不能选中。认证未知仍允许尝试。' 32 668 14
Text '升级后在配置页重新检查；长名称沿用截断；窄窗保留状态。减少动态效果：同一静态布局。' 32 698 13
$canvas.Save((Join-Path $PSScriptRoot 'availability-v1.png'), [Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $canvas.Dispose()
