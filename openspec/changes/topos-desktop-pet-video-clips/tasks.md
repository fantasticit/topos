# 视频片段桌宠任务

- [x] 逐帧对照 dsh-pet 素材：衔接帧与待机首帧差 3.6–6.8，定为验收门槛 ≤ 8
- [x] 实测 ffmpeg-static 6.0：libvpx-vp9 与 hevc_videotoolbox 可用，HEVC alpha 经 AVFoundation 读回透明像素一致
- [x] 用户确认：透明视频片段、参考同款全套动作、输入框旁行走 / 独立窗口原地
- [x] 存档 S1 初稿（亮／暗）、设计与规范
- [ ] 素材管线：`tools/pet-video/`（PROMPTS.md、build、check），`pnpm pet:video`
- [ ] 协议 v3：pet.json 校验、内置 v3 目录发现、同 id 覆盖 v2
- [ ] 视频播放器：双缓冲、180ms 淡入、平台编码选择、加载兜底
- [ ] 视频编排器：动作链、turn 翻转、行走同步、点击/触摸、拖拽、任务状态、减少动态效果
- [ ] 用合成透明视频做自动化用例（Chromium webm）；参考素材仅本地实机验证、不入库
- [ ] 素材到位后实机调参（行走速度、权重）并删除 v2 引擎
