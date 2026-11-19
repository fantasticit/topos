# 底部按钮 Orb

用户于 2026-11-18 用截图指定底部发送 / 停止按钮。本规格 v2 覆盖 v1 段头方案。

![B1–B4 初稿 v2](../../assets/draft-v2.png)

设计源：[draft-v2.py](../../assets/draft-v2.py)。状态：初稿，位置由用户确认。

1. busy=true 时以 20px working Orb 替换 CircleNotch；按钮尺寸、脉冲、Tooltip、aria-busy、停止名称及 onStop 回调保持原语义。
2. busy=false 恢复原发送箭头和 onSend；不改调用方已有的忙态草稿规则、禁用或键盘路径。
3. 粒子适配按钮本身的亮暗表面；系统与应用减少动态效果、离屏和隐藏页面时暂停。
4. 不在段头、历史消息或工具行增加 Orb，保留 Beam 输入框。
