Add-Type -AssemblyName System.Drawing
$canvas = [Drawing.Bitmap]::new(1200,500)
$g = [Drawing.Graphics]::FromImage($canvas)
$g.Clear([Drawing.ColorTranslator]::FromHtml('#f2f2f4'))
function Label($value,$x,$y,$size=15,$color='#252529') {
 $font=[Drawing.Font]::new('Microsoft YaHei UI',$size)
 $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
 $g.DrawString($value,$font,$brush,$x,$y); $font.Dispose(); $brush.Dispose()
}
Label 'S2 / V2 · 检测观测失效 · 2026-09-21 · 实现前初稿' 30 20 22
$cards=@(@('① 已检查','Claude Code · 可用','模型：跟随 CLI 默认','检查于：刚刚'),@('② 修改模型并保存','Claude Code · 尚未检查','模型：指定模型','旧检查状态与时间立即撤下'),@('③ 重新检查成功','Claude Code · 可用','模型：指定模型','显示本次检查时间'))
for($i=0;$i -lt 3;$i++) {
 $x=30+$i*390; $g.FillRectangle([Drawing.Brushes]::White,$x,90,360,280)
 Label $cards[$i][0] ($x+18) 110 17
 Label $cards[$i][1] ($x+18) 162 16
 Label $cards[$i][2] ($x+18) 215
 Label $cards[$i][3] ($x+18) 260 12
 Label '保存配置       重新检查' ($x+18) 322 14 '#006edb'
}
Label '修改即失效；保存不恢复旧结论。检查结果只写回受检配置，过期结果提示重新检查。' 30 400 15
Label '复用现有卡片、状态与错误区域；无新增动效。亮暗、窄窗、键盘及减少动态效果均沿用现有组件。' 30 444 13
$canvas.Save((Join-Path $PSScriptRoot 'check-invalidation-v2.png'),[Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $canvas.Dispose()
