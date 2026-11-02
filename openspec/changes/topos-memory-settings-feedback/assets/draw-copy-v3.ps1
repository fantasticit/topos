Add-Type -AssemblyName System.Drawing
$bitmap = [System.Drawing.Bitmap]::new(1440, 980)
$canvas = [System.Drawing.Graphics]::FromImage($bitmap)
$canvas.Clear([System.Drawing.Color]::FromArgb(245, 246, 248))
$font = [System.Drawing.Font]::new('Microsoft YaHei', 14)
$heading = [System.Drawing.Font]::new('Microsoft YaHei', 20)
$ink = [System.Drawing.Brushes]::Black
$canvas.DrawString('记忆 · 文案与反馈层级 / UX v3 / 2026-10-31 / 事前设计', $heading, $ink, 30, 24)
$panels = @(
  @('S4 默认与配置', "管理跨对话保留的偏好、约定与背景信息。`n`n自动整理记忆                 ○`n从已完成的对话中提取记忆建议，由您审核后应用。`n`n自动整理暂不可用`n尚未配置可用的记忆整理模型。请打开「插件」中「记忆」的「配置」，在「模型」区域选择「记忆整理模型」。`n`n[刷新状态]`n`n全局记忆`n适用于所有工作区，用于保存个人偏好和通用信息。"),
  @('S5 编辑与失败', "编辑记忆`n`n内容`n[回复使用简体中文。]`n`n始终使用                   ●`n开启后，每轮对话都会使用这条记忆；关闭时，仅在内容相关时使用。`n`n无法保存记忆`n这条记忆已被更新，请刷新状态后重试。`n当前输入已保留。如需刷新状态，请先复制输入内容，再关闭此窗口。`n`n[保存]`n`n失败原因单独显示，不附加与原因冲突的通用指令。"),
  @('S6 部分完成与删除', "审核已完成，列表未更新`n读取最新列表时出现问题。请刷新状态查看结果，无需再次审核。`n`n[刷新状态]`n`n删除这条记忆？`n删除后，新一轮对话将不再使用这条记忆。历史记录仍会保留。`n`n[取消] [删除]`n`n待审核`n确认后将应用以下记忆变更。`n`n删除记忆 · 回复使用简体中文。`n[忽略] [应用]`n`n原记忆已更新或删除。应用时将核对处理结果，已失效的建议不会修改记忆。`n[忽略] [应用]")
)
for ($i = 0; $i -lt $panels.Count; $i++) {
  $x = 30 + $i * 470
  $canvas.FillRectangle([System.Drawing.Brushes]::White, $x, 90, 450, 790)
  $canvas.DrawString($panels[$i][0], $heading, $ink, $x + 20, 110)
  $canvas.DrawString($panels[$i][1], $font, $ink, [System.Drawing.RectangleF]::new($x + 20, 170, 405, 680))
}
$canvas.DrawString('沿用现有 Alert 标题 / 正文、主题和布局；失败保留输入，部分成功与失败分开呈现。', $font, $ink, 30, 915)
$bitmap.Save((Join-Path $PSScriptRoot 'ux-copy-v3.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$canvas.Dispose()
$bitmap.Dispose()
$font.Dispose()
$heading.Dispose()
