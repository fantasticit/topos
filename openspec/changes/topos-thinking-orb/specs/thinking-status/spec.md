# 底部按钮 Orb

用户于 2026-11-18 用截图指定底部发送 / 停止按钮。本规格 v2 覆盖 v1 段头方案。

![B1–B4 初稿 v2](../../assets/draft-v2.png)

设计源：[draft-v2.py](../../assets/draft-v2.py)。状态：初稿，位置由用户确认。

1. busy=true 时以 20px working Orb 替换 CircleNotch；按钮尺寸、脉冲、Tooltip、aria-busy、停止名称及 onStop 回调保持原语义。
2. busy=false 恢复原发送箭头和 onSend；不改调用方已有的忙态草稿规则、禁用或键盘路径。
3. 粒子适配按钮本身的亮暗表面；系统与应用减少动态效果、离屏和隐藏页面时暂停。
4. 不在段头、历史消息或工具行增加 Orb，保留 Beam 输入框。

## v3：当前运行阶段

用户于 2026-11-18 回复“按建议”确认自动阶段联动。本节覆盖 v2 固定 working，位置与停止 / 发送语义不变。

![S1–S6 状态初稿 v3](../../assets/draft-v3.png)

源：[draft-v3.py](../../assets/draft-v3.py)。状态：初稿。

- queued → breathing；当前运行的 think 增量 → solving，正文增量 → composing；当前活动工具与未知运行阶段 → working。
- needs-input → 暂停的 breathing；结束 / 取消 / 失败恢复发送箭头。减少动态效果继续暂停。
- 当前运行取既有台账，阶段仅取同 runId、非外部发言、未封存的行；工具优先，文本通道按最新 seq。缺运行标识或详细信号回退 working。
- 阶段从组合根传入共享按钮，普通与待答分支均接线；既有 busy、草稿队列、停止、发送、禁用及键盘逻辑不变。
- searching / listening / connecting / weaving / shaping 没有可靠语义信号，本轮不启用。
