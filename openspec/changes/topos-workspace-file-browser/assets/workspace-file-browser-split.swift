import AppKit

let image = NSImage(size: NSSize(width: 1200, height: 620))
image.lockFocus()
func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ color: NSColor) {
  color.setFill()
  NSRect(x: x, y: y, width: w, height: h).fill()
}
func line(_ x1: CGFloat, _ y1: CGFloat, _ x2: CGFloat, _ y2: CGFloat) {
  NSColor(calibratedWhite: 0.86, alpha: 1).setStroke()
  let path = NSBezierPath()
  path.move(to: NSPoint(x: x1, y: y1))
  path.line(to: NSPoint(x: x2, y: y2))
  path.lineWidth = 1
  path.stroke()
}
func label(_ text: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat = 17, _ muted: Bool = false) {
  NSAttributedString(string: text, attributes: [
    .font: NSFont.systemFont(ofSize: size, weight: .regular),
    .foregroundColor: NSColor(calibratedWhite: muted ? 0.47 : 0.18, alpha: 1),
  ]).draw(at: NSPoint(x: x, y: y))
}
box(0, 0, 1200, 620, NSColor(calibratedWhite: 0.93, alpha: 1))
box(20, 20, 1160, 580, .white)
box(20, 20, 150, 580, NSColor(calibratedWhite: 0.97, alpha: 1))
line(170, 20, 170, 600)
label("工作区", 42, 550, 20)
label("新建对话", 42, 500)
label("项目讨论", 42, 454)
label("最近对话", 42, 410)
box(170, 518, 420, 82, .white)
line(170, 518, 1180, 518)
label("项目讨论", 196, 548, 20)
label("▣", 556, 548, 20)
label("请检查工作区中的设计文件。", 198, 450)
box(198, 340, 350, 74, NSColor(calibratedWhite: 0.96, alpha: 1))
label("我正在整理相关文件。", 216, 366)
box(198, 58, 350, 80, NSColor(calibratedWhite: 0.98, alpha: 1))
label("继续对话…", 216, 88, 17, true)
line(590, 20, 590, 600)
label("工作区文件", 610, 548, 20)
label("只读", 740, 551, 14, true)
label("×", 1144, 546, 24)
line(590, 518, 1180, 518)
box(590, 20, 206, 498, NSColor(calibratedWhite: 0.995, alpha: 1))
line(796, 20, 796, 518)
label("目录", 610, 486, 15, true)
label("⌄  src", 612, 448)
box(602, 394, 184, 35, NSColor(calibratedRed: 0.88, green: 0.93, blue: 1, alpha: 1))
label("    App.tsx", 614, 402)
label("›  docs", 612, 356)
label("  README.md", 612, 310)
label("App.tsx", 818, 482, 18)
label("import { createRoot } from 'react-dom/client';", 818, 434, 15)
label("function App() {", 818, 394, 15)
label("  return <main>…</main>;", 818, 354, 15)
label("}", 818, 314, 15)
label("目录始终可见；选择其他文件直接更新右侧预览", 818, 52, 14, true)
image.unlockFocus()
guard let tiff = image.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff),
      let png = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
