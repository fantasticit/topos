Add-Type -AssemblyName System.Drawing
$bitmap = [System.Drawing.Bitmap]::new(1280, 760)
$g = [System.Drawing.Graphics]::FromImage($bitmap)
$g.Clear([System.Drawing.Color]::FromArgb(244,245,247))
$font = [System.Drawing.Font]::new('Microsoft YaHei', 15)
$title = [System.Drawing.Font]::new('Microsoft YaHei', 22)
$ink = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(30,35,42))
$g.DrawString('记忆设置 · 状态与失败反馈 / UX v1', $title, $ink, 32, 25)
$labels = @('S1 缺少整理模型', 'S2 操作失败，内容保留', 'S3 请求进行中')
$body = @("生成待审核候选                 ○\n\n尚未配置可用的记忆整理模型。\n请在记忆插件的「配置 → 模型」\n中选择文本对话模型后刷新。\n\n[刷新状态]  开关禁用\n\n全局记忆\n回复使用简体中文。", "生成待审核候选                 ●\n\n未能更新记忆的带入方式。\n后台请求未完成，请重试；\n若内容已变化，请刷新后操作。\n\n[刷新]  原列表与开关保持原状\n\n全局记忆\n回复使用简体中文。", "生成待审核候选                 ◌\n\n保存时暂时禁用重复操作；\n成功后更新开关状态。\n\n失败后释放操作锁，显示反馈；\n接受候选成功后仅刷新列表，\n刷新失败不重复提交审核。\n\n关闭设置可返回原页面。")
for ($i=0; $i -lt 3; $i++) {
  $x=32+$i*416
  $g.FillRectangle([System.Drawing.Brushes]::White,$x,90,392,540)
  $g.DrawString($labels[$i],$font,$ink,$x+20,112)
  $g.DrawString(($body[$i].Replace('\n', [Environment]::NewLine)),$font,$ink,[System.Drawing.RectangleF]::new($x+20,168,350,440))
}
$g.DrawString('沿用当前主题与 Alert / Switch / Button。暗色与窄窗同结构，长错误换行，错误由文字表达。', $font, $ink, 32, 660)
$bitmap.Save((Join-Path $PSScriptRoot 'ux-v1.png'),[System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bitmap.Dispose(); $font.Dispose(); $title.Dispose(); $ink.Dispose()

