# 思考过程状态标记

O1–O4 · v1 · 2026-11-18 · 初稿。设计源：[draft-source.py](../../assets/draft-source.py)。

![状态标记初稿](../../assets/draft-v1.png)

1. 轮次段头现有 thinking / running / awaiting-activity 使用 20px ThinkingOrb，分别映射 solving / working / working。
2. 保留状态文字、慢回复提示、aria-live 区域及唯一状态判据；完成、停止、失败和待确认继续静态表示，settled 不增加标记。
3. 应用亮暗主题切换、系统与应用减少动态效果、离屏和隐藏页面均应响应；动画不触发运行状态变化。
4. 新一轮运行不得使已结束的历史轮次重新出现动态画布；不改变发送、停止和消息内容。
