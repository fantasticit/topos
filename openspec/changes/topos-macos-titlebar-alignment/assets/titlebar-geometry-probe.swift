import AppKit

// 离屏窗口只测量 AppKit 几何，不显示窗口、不发送输入或修改其他应用。
let app = NSApplication.shared
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 760),
  styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
  backing: .buffered, defer: false)
window.titlebarAppearsTransparent = true
window.titleVisibility = .hidden
let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].map {
  window.standardWindowButton($0)!
}
let closeFrame = buttons[0].frame
print("AppKit close frame: \(closeFrame)")
for inset in [16.0, 26.0] {
  // 与当前 Tao 0.35.3 inset_traffic_lights 的父容器换算一致。
  let container = buttons[0].superview!.superview!
  var frame = container.frame
  frame.size.height = closeFrame.height + inset
  frame.origin.y = window.frame.height - frame.height
  container.frame = frame
  for (index, button) in buttons.enumerated() {
    let rect = button.convert(button.bounds, to: nil)
    print("inset=\(inset) button=\(index) centerFromWindowTop=\(window.frame.height - rect.midY)pt")
  }
}
