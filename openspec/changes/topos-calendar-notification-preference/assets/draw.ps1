Add-Type -AssemblyName System.Drawing
$bitmap = [System.Drawing.Bitmap]::new(1120,650)
$g = [System.Drawing.Graphics]::FromImage($bitmap)
$g.Clear([System.Drawing.Color]::White)
$font = [System.Drawing.Font]::new('Microsoft YaHei',16)
$small = [System.Drawing.Font]::new('Microsoft YaHei',12)
$brush = [System.Drawing.Brushes]::Black
$g.DrawString('日历提醒 · 通知状态局部设计（初稿 v1）',$font,$brush,25,20)
$rows = @(@('S1 客户端通知关闭','事项提醒 · 1 项待处理','项目例会    查看事项    标记已读','保留应用内提醒；不显示通知异常；不写已发送回执'), @('S2 客户端通知开启，投递成功','事项提醒 · 1 项待处理','项目例会    查看事项    标记已读','系统弹出通知；写入投递回执；轮询不重复发送'), @('S3 客户端通知开启，系统投递失败','事项提醒 · 1 项待处理','项目例会    查看事项    标记已读','系统通知暂不可用，仍可在此查看提醒。    设置通知'))
for($i=0;$i -lt 3;$i++) {
 $y=80+$i*180
 $g.DrawString($rows[$i][0],$font,$brush,25,$y)
 $g.DrawRectangle([System.Drawing.Pens]::Gray,25,($y+35),1060,125)
 $g.DrawString($rows[$i][1],$small,$brush,45,($y+45))
 $g.DrawString($rows[$i][2],$small,$brush,45,($y+80))
 $g.DrawString($rows[$i][3],$small,$brush,45,($y+115))
}
$bitmap.Save((Join-Path $PSScriptRoot 'ux-v1.png'))
$g.Dispose(); $bitmap.Dispose()
