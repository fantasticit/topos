import AppKit

let width = 1440.0
let height = 900.0

func color(_ value: Int, alpha: CGFloat = 1) -> NSColor {
  NSColor(
    calibratedRed: CGFloat(value >> 16 & 255) / 255,
    green: CGFloat(value >> 8 & 255) / 255,
    blue: CGFloat(value & 255) / 255,
    alpha: alpha
  )
}

func rectangle(
  _ x: Double, _ y: Double, _ w: Double, _ h: Double,
  _ fill: Int, radius: Double = 0, stroke: Int? = nil
) {
  let path = NSBezierPath(
    roundedRect: NSRect(x: x, y: height - y - h, width: w, height: h),
    xRadius: radius,
    yRadius: radius
  )
  color(fill).setFill()
  path.fill()
  if let stroke {
    color(stroke).setStroke()
    path.lineWidth = 1
    path.stroke()
  }
}

func line(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double, _ stroke: Int = 0xDDE2E7) {
  let path = NSBezierPath()
  path.move(to: NSPoint(x: x1, y: height - y1))
  path.line(to: NSPoint(x: x2, y: height - y2))
  path.lineWidth = 1
  color(stroke).setStroke()
  path.stroke()
}

func text(
  _ value: String, _ x: Double, _ y: Double,
  size: Double = 15, ink: Int = 0x20262D, bold: Bool = false
) {
  let font = bold ? NSFont.systemFont(ofSize: size, weight: .semibold) : NSFont.systemFont(ofSize: size)
  (value as NSString).draw(
    at: NSPoint(x: x, y: height - y - size - 3),
    withAttributes: [.font: font, .foregroundColor: color(ink)]
  )
}

func base() -> NSImage {
  let image = NSImage(size: NSSize(width: width, height: height))
  image.lockFocus()
  rectangle(0, 0, width, height, 0xF1F3F5)
  rectangle(18, 18, 1404, 864, 0xFFFFFF, radius: 18)
  rectangle(18, 18, 216, 864, 0xF5F7F9, radius: 18)
  line(234, 18, 234, 882)
  text("Topos", 46, 48, size: 22, bold: true)
  text("工作区", 46, 120, size: 13, ink: 0x737D86)
  rectangle(38, 164, 176, 42, 0xE8EDF2, radius: 9)
  text("当前任务", 56, 174, bold: true)
  text("我的文件", 56, 225, ink: 0x68727C)
  text("知识库", 56, 269, ink: 0x68727C)
  text("月度发布准备", 273, 39, size: 19, bold: true)
  rectangle(272, 129, 534, 82, 0xF2F4F7, radius: 13)
  text("用户 · 09:42", 291, 145, size: 13, ink: 0x737D86)
  text("请梳理本月的发布事项，并列出需要确认的问题。", 291, 172)
  text("Topos · 09:43", 274, 254, size: 14, ink: 0x6B7680, bold: true)
  text("我已整理当前进度。以下两项仍需确认：", 274, 293, size: 17)
  text("• 设计稿的最终审阅人", 292, 338)
  text("• 发布说明的审批时间", 292, 373)
  rectangle(266, 778, 556, 74, 0xF6F8FA, radius: 18)
  text("继续输入消息…", 287, 801, size: 16, ink: 0x88929C)
  rectangle(816, 340, 42, 212, 0xF8F9FA, radius: 21)
  rectangle(827, 384, 20, 4, 0x424B54, radius: 2)
  for y in [417.0, 450.0, 483.0] { rectangle(831, y, 12, 4, 0xCBD1D6, radius: 2) }
  return image
}

func panelChrome(active: String, extraTabs: [(String, String)] = []) {
  rectangle(878, 18, 544, 864, 0xFFFFFF)
  line(878, 18, 878, 882)
  rectangle(878, 18, 544, 58, 0xF8F9FA)
  let tabs = [("monitor", "任务监控"), ("files", "工作区文件")] + extraTabs
  var x = 898.0
  for (id, label) in tabs {
    let tabWidth = Double(label.count * 18 + 32)
    if id == active { rectangle(x, 29, tabWidth, 34, 0xFFFFFF, radius: 9, stroke: 0xDDE2E7) }
    text(label, x + 14, 38, size: 14, ink: id == active ? 0x20262D : 0x6B7580, bold: id == active)
    x += tabWidth + 8
  }
  rectangle(1370, 31, 34, 34, 0xEEF1F4, radius: 9)
  text("×", 1381, 34, size: 20, ink: 0x68727C)
  line(878, 76, 1422, 76)
}

func save(_ image: NSImage, _ path: String) {
  image.unlockFocus()
  let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
  let data = bitmap.representation(using: .png, properties: [:])!
  try! data.write(to: URL(fileURLWithPath: path))
}

let monitor = base()
panelChrome(active: "monitor", extraTabs: [("browser", "本地浏览器")])
text("当前运行", 902, 100, size: 13, ink: 0x707A84)
text("2 项活动", 902, 126, size: 22, bold: true)
text("无待处理异常", 1238, 132, size: 13, ink: 0x2C7A52)
line(902, 169, 1398, 169)
text("活动", 902, 193, size: 17, bold: true)
text("2", 958, 196, size: 12, ink: 0x727C85)
rectangle(902, 228, 496, 68, 0xF7F8FA, radius: 11)
rectangle(918, 244, 36, 36, 0xE5F2EA, radius: 9)
text("✓", 930, 250, size: 16, ink: 0x2C7A52, bold: true)
text("整理发布说明", 968, 239, size: 15, bold: true)
text("工作项 · 正在核对内容与审批节点", 968, 264, size: 12, ink: 0x6F7881)
rectangle(1329, 246, 53, 26, 0xE8F1FC, radius: 8)
text("运行中", 1338, 251, size: 12, ink: 0x1769B0)
rectangle(902, 304, 496, 68, 0xF7F8FA, radius: 11)
rectangle(918, 320, 36, 36, 0xE5F2EA, radius: 9)
text("✓", 930, 326, size: 16, ink: 0x2C7A52, bold: true)
text("执行完整校验", 968, 315, size: 15, bold: true)
text("后台作业 · 18 / 24 项已完成", 968, 340, size: 12, ink: 0x6F7881)
rectangle(1329, 322, 53, 26, 0xE8F1FC, radius: 8)
text("运行中", 1338, 327, size: 12, ink: 0x1769B0)
line(902, 397, 1398, 397)
text("待办", 902, 421, size: 17, bold: true)
text("当前没有待办事项", 902, 457, size: 14, ink: 0x707A84)
line(902, 497, 1398, 497)
text("团队", 902, 521, size: 17, bold: true)
text("当前会话没有团队", 902, 557, size: 14, ink: 0x707A84)
text("面板内容紧贴顶部并按信息量自然收束", 902, 834, size: 12, ink: 0x8A949D)
save(monitor, "openspec/changes/topos-conversation-inspector/assets/conversation-inspector-v4-monitor.png")

let files = base()
panelChrome(active: "files")
rectangle(878, 77, 544, 52, 0xFFFFFF)
text("工作区文件", 902, 93, size: 15, bold: true)
text("只读", 994, 96, size: 11, ink: 0x77818A)
text("↻", 1286, 90, size: 18, ink: 0x68727C)
text("打开文件夹", 1320, 93, size: 13, ink: 0x4D5862)
line(878, 129, 1422, 129)
rectangle(878, 130, 190, 752, 0xFAFBFC)
rectangle(890, 142, 166, 34, 0xFFFFFF, radius: 8, stroke: 0xDDE2E7)
text("⌕  搜索文件", 904, 150, size: 13, ink: 0x89929B)
line(1068, 130, 1068, 882)
text("⌄  src", 896, 197, size: 14)
text("›  app", 914, 233, size: 14, ink: 0x5F6972)
text("›  features", 914, 269, size: 14, ink: 0x5F6972)
text("›  shared", 914, 305, size: 14, ink: 0x5F6972)
rectangle(890, 340, 166, 34, 0xE8EFF7, radius: 8)
text("□  README.md", 906, 348, size: 14, bold: true)
rectangle(1069, 130, 353, 44, 0xFFFFFF)
text("README.md", 1088, 145, size: 14, bold: true)
text("打开", 1370, 145, size: 12, ink: 0x68727C)
line(1069, 174, 1422, 174)
text("README.md", 1090, 198, size: 17, bold: true)
text("Topos 是一个通用 agent 运行时。", 1090, 238, size: 13)
text("工作区中的文件会在此处只读预览。", 1090, 269, size: 13, ink: 0x68727C)
line(878, 850, 1422, 850)
text("26 个文件", 898, 860, size: 11, ink: 0x77818A)
text("Markdown", 1088, 860, size: 11, ink: 0x77818A)
text("1.6 KB", 1370, 860, size: 11, ink: 0x77818A)
save(files, "openspec/changes/topos-conversation-inspector/assets/conversation-inspector-v4-files.png")

let browser = base()
panelChrome(active: "browser", extraTabs: [("browser", "本地浏览器")])
rectangle(878, 77, 544, 52, 0xFFFFFF)
text("‹", 900, 88, size: 22, ink: 0x5D6770)
text("›", 928, 88, size: 22, ink: 0xA1A8AF)
text("↻", 958, 91, size: 17, ink: 0x5D6770)
rectangle(994, 87, 350, 32, 0xF1F3F5, radius: 9)
text("localhost:4173", 1010, 94, size: 13, ink: 0x4E5862)
text("↗", 1368, 91, size: 17, ink: 0x5D6770)
line(878, 129, 1422, 129)
rectangle(902, 154, 496, 150, 0xF5F7F9, radius: 14)
text("项目预览", 926, 180, size: 13, ink: 0x707A84)
text("本地开发服务已就绪", 926, 212, size: 21, bold: true)
text("当前页面在侧栏内运行，可随任务一起保留。", 926, 252, size: 14, ink: 0x68727C)
rectangle(902, 330, 236, 112, 0xFFFFFF, radius: 12, stroke: 0xDDE2E7)
text("构建状态", 922, 352, size: 13, ink: 0x707A84)
text("通过", 922, 382, size: 20, ink: 0x2C7A52, bold: true)
rectangle(1154, 330, 244, 112, 0xFFFFFF, radius: 12, stroke: 0xDDE2E7)
text("最近刷新", 1174, 352, size: 13, ink: 0x707A84)
text("刚刚", 1174, 382, size: 20, bold: true)
save(browser, "openspec/changes/topos-conversation-inspector/assets/conversation-inspector-v4-browser.png")

let motion = NSImage(size: NSSize(width: width, height: height))
motion.lockFocus()
rectangle(0, 0, width, height, 0xF1F3F5)
let frames = [
  ("点击前", "任务监控", "活动列表保持可见", 0xFFFFFF),
  ("过渡中 · 160ms", "工作区文件", "原内容淡出，新内容在原位淡入", 0xF7F8FA),
  ("目标态", "工作区文件", "目录树与文件预览占满内容区", 0xFFFFFF),
]
for (index, frame) in frames.enumerated() {
  let x = 34.0 + Double(index) * 468.0
  rectangle(x, 76, 436, 748, 0xFFFFFF, radius: 18, stroke: 0xDDE2E7)
  text(frame.0, x + 20, 38, size: 14, ink: 0x5F6972, bold: true)
  rectangle(x, 76, 436, 58, 0xF8F9FA, radius: 18)
  text("任务监控", x + 20, 95, size: 14, ink: frame.1 == "任务监控" ? 0x20262D : 0x7B858E, bold: frame.1 == "任务监控")
  text("工作区文件", x + 126, 95, size: 14, ink: frame.1 == "工作区文件" ? 0x20262D : 0x7B858E, bold: frame.1 == "工作区文件")
  line(x, 134, x + 436, 134)
  rectangle(x + 20, 160, 396, 128, frame.3, radius: 12, stroke: 0xE1E5E9)
  text(frame.2, x + 40, 184, size: 15, ink: index == 1 ? 0x87919A : 0x303840, bold: index != 1)
  text(index == 0 ? "触发：激活工作区文件标签" : index == 1 ? "方向：无位移，仅内容交叉淡化" : "返回：标签位置不变，焦点落回标签", x + 40, 226, size: 12, ink: 0x6F7881)
  text("减少动态效果：立即换形并保留选中描边", x + 40, 312, size: 12, ink: 0x6F7881)
}
save(motion, "openspec/changes/topos-conversation-inspector/assets/conversation-inspector-v4-motion.png")
