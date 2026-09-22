import AppKit

let size = NSSize(width: 840, height: 246)
let image = NSImage(size: size)
image.lockFocus()
NSColor(calibratedWhite: 0.96, alpha: 1).setFill()
NSRect(origin: .zero, size: size).fill()

let states: [(String, Bool, CGFloat)] = [("窗口未最大化", false, 16), ("窗口已最大化", true, 430)]
for (heading, maximized, x) in states {
  let label = NSAttributedString(string: heading, attributes: [
    .font: NSFont.systemFont(ofSize: 16, weight: .medium),
    .foregroundColor: NSColor(calibratedWhite: 0.2, alpha: 1),
  ])
  label.draw(at: NSPoint(x: x, y: 184))
  let bar = NSBezierPath(roundedRect: NSRect(x: x, y: 76, width: 390, height: 88), xRadius: 12, yRadius: 12)
  NSColor.white.setFill()
  bar.fill()
  NSColor(calibratedWhite: 0.83, alpha: 1).setStroke()
  bar.lineWidth = 1
  bar.stroke()
  let title = NSAttributedString(string: "象外", attributes: [
    .font: NSFont.systemFont(ofSize: 15, weight: .medium),
    .foregroundColor: NSColor(calibratedWhite: 0.2, alpha: 1),
  ])
  title.draw(at: NSPoint(x: x + 20, y: 111))
  let controlX = x + 300
  NSColor(calibratedWhite: 0.2, alpha: 1).setStroke()
  let minimize = NSBezierPath()
  minimize.move(to: NSPoint(x: controlX, y: 120))
  minimize.line(to: NSPoint(x: controlX + 12, y: 120))
  minimize.lineWidth = 1.5
  minimize.stroke()
  let square = NSBezierPath(rect: NSRect(x: controlX + 39, y: 115, width: 12, height: 12))
  square.lineWidth = 1.5
  square.stroke()
  if maximized {
    let back = NSBezierPath()
    back.move(to: NSPoint(x: controlX + 42, y: 128))
    back.line(to: NSPoint(x: controlX + 54, y: 128))
    back.line(to: NSPoint(x: controlX + 54, y: 118))
    back.lineWidth = 1.5
    back.stroke()
  }
  let close = NSBezierPath()
  close.move(to: NSPoint(x: controlX + 79, y: 115))
  close.line(to: NSPoint(x: controlX + 91, y: 127))
  close.move(to: NSPoint(x: controlX + 91, y: 115))
  close.line(to: NSPoint(x: controlX + 79, y: 127))
  close.lineWidth = 1.5
  close.stroke()
  let action = NSAttributedString(string: maximized ? "还原窗口" : "最大化窗口", attributes: [
    .font: NSFont.systemFont(ofSize: 14),
    .foregroundColor: NSColor(calibratedWhite: 0.38, alpha: 1),
  ])
  action.draw(at: NSPoint(x: x + 146, y: 39))
}
image.unlockFocus()
guard let tiff = image.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff),
      let png = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
