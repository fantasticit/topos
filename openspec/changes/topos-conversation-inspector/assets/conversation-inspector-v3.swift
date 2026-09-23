import AppKit
let W = 1440.0, H = 900.0
let image = NSImage(size: NSSize(width: W, height: H))
func c(_ v: Int) -> NSColor { NSColor(calibratedRed: CGFloat(v >> 16 & 255)/255, green: CGFloat(v >> 8 & 255)/255, blue: CGFloat(v & 255)/255, alpha: 1) }
func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ fill: Int, _ radius: Double = 0) { c(fill).setFill(); NSBezierPath(roundedRect: NSRect(x: x, y: H-y-h, width: w, height: h), xRadius: radius, yRadius: radius).fill() }
func txt(_ s: String, _ x: Double, _ y: Double, _ n: Double = 16, _ col: Int = 0x242B32, _ bold: Bool = false) { (s as NSString).draw(at: NSPoint(x:x,y:H-y-n-3), withAttributes:[.font: _bold ? NSFont.boldSystemFont(ofSize:n) : NSFont.systemFont(ofSize:n), .foregroundColor:c(col)]) }
let _bold = false
image.lockFocus()
rect(0,0,W,H,0xF3F5F7); rect(18,18,1404,864,0xFFFFFF,18)
rect(18,18,216,864,0xF5F7F9,18); rect(233,18,1,864,0xE1E5E9)
txt("Topos",46,48,22,0x202830,true); txt("工作区",46,120,14,0x717A83)
rect(38,164,176,42,0xE8EDF2,9); txt("当前任务",56,174,15)
txt("我的文件",56,225,15,0x68727C); txt("知识库",56,269,15,0x68727C)
rect(984,18,1,864,0xDDE2E7); rect(985,18,437,70,0xF8F9FA)
txt("月度发布准备",273,39,19,0x202830,true)
rect(927,32,38,38,0xF1F3F5,10); rect(939,42,17,18,0x68727C,3); rect(941,44,11,14,0xF1F3F5,2); rect(952,44,2,14,0x68727C,1)
txt("任务监控",1016,39,19,0x202830,true); txt("文件预览",1152,42,15,0x66717B)
rect(1368,32,38,38,0xF1F3F5,10); txt("×",1380,37,22,0x5F6972)
rect(985,87,437,1,0xDDE2E7)
rect(272,129,623,82,0xF2F4F7,13); txt("用户 · 09:42",291,145,13,0x737D86); txt("请梳理本月的发布事项，并列出需要确认的问题。",291,172)
txt("Topos · 09:43",274,254,14,0x6B7680,true); txt("我已整理当前进度。以下两项仍需确认：",274,293,17)
txt("• 设计稿的最终审阅人",292,338); txt("• 发布说明的审批时间",292,373)
rect(272,464,623,82,0xF2F4F7,13); txt("用户 · 09:45",291,480,13,0x737D86); txt("先处理发布说明，设计稿随后再确认。",291,507)
txt("Topos · 09:46",274,590,14,0x6B7680,true); txt("收到。我先检查现有发布说明并更新待办。",274,630,17)
rect(266,778,651,74,0xF6F8FA,18); txt("继续输入消息…",287,801,16,0x88929C)
rect(897,344,42,212,0xF8F9FA,21)
rect(908,388,20,4,0x424B54,2)
for y in [421.0,454.0,487.0] { rect(912,y,12,4,0xCBD1D6,2) }
rect(682,276,207,50,0x31383F,8); txt("助手：我已整理当前进度…",697,292,12,0xFFFFFF)
txt("活动",1018,118,18,0x202830,true); rect(1017,160,374,76,0xF2F5F7,10)
txt("进行中  ·  更新发布说明",1034,175,15); txt("正在核对内容与审批节点",1034,205,13,0x707B85)
rect(1017,254,374,1,0xE2E6EA); txt("待办",1018,276,18,0x202830,true)
txt("○  确认设计稿审阅人",1034,324,15); txt("○  确认发布说明审批时间",1034,365,15)
rect(1017,420,374,1,0xE2E6EA); txt("团队",1018,442,18,0x202830,true)
txt("内容编辑  ·  正在处理发布说明",1034,489,15); txt("设计复核  ·  等待审阅人确认",1034,530,15)
txt("示意内容，非实际任务数据",1018,823,12,0x8C969F)
image.unlockFocus()
let data = NSBitmapImageRep(data:image.tiffRepresentation!)!.representation(using:.png,properties:[:])!
try data.write(to:URL(fileURLWithPath:"openspec/changes/topos-conversation-inspector/assets/conversation-inspector-v3-monitor.png"))

let filesImage = NSImage(data: data)!
filesImage.lockFocus()
rect(985,18,437,864,0xFFFFFF)
rect(985,18,437,70,0xF8F9FA); rect(985,87,437,1,0xDDE2E7)
txt("任务监控",1016,42,15,0x66717B); txt("文件预览",1137,39,19,0x202830,true)
rect(1137,70,78,3,0x202830,2)
rect(1368,32,38,38,0xF1F3F5,10); txt("×",1380,37,22,0x5F6972)
rect(985,88,437,54,0xFFFFFF); txt("▱  工作区文件",1017,105,16,0x202830,true); txt("只读",1163,108,12,0x77818A)
rect(985,141,437,1,0xE2E6EA)
rect(985,142,164,740,0xF8F9FA); rect(1149,142,1,740,0xE2E6EA)
txt("目录",1003,163,12,0x7A848D); txt("⌄  src",1003,199,15); txt("›  components",1022,237,14); txt("›  assets",1022,273,14)
rect(996,308,142,34,0xE8EFF7,7); txt("□  README.md",1013,316,14,0x202830)
txt("README.md",1180,174,17,0x202830,true); txt("在目录中选择文件即可在此预览。",1180,217,13,0x727C85)
filesImage.unlockFocus()
let filesData = NSBitmapImageRep(data:filesImage.tiffRepresentation!)!.representation(using:.png,properties:[:])!
try filesData.write(to:URL(fileURLWithPath:"openspec/changes/topos-conversation-inspector/assets/conversation-inspector-v3-files.png"))
