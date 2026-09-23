# 小搭品牌与桌面宠物规格

## 品牌一致性

- 桌面产品名称必须显示为「小搭」，标语必须显示为「您的桌面办公搭子」。
- 侧边栏、助手头像、收件人选择、窗口标题、系统托盘、系统通知与模型自称必须使用同一品牌。
- `topos` 运行时标识、包名、bundle identifier 与数据目录不得因品牌替换而改变。
- 应用图标必须由已确认的小搭 App Icon 生成各平台尺寸。

## 桌面宠物

- 对话输入区存在时，小搭宠物必须锚定在输入框上沿，不参与文档流高度计算。
- 会话阶段必须映射为 `idle`、`working`、`attention`、`error` 四个稳定状态。
- 从忙碌状态进入空闲时必须播放一次 `celebrate`，动画结束后回到 `idle`。
- 用户通过鼠标、Enter 或 Space 激活宠物时必须播放一次 `greet`，动画结束后回到当前稳定状态。
- 宠物不得截获输入框、附件、模型选择或发送操作的指针事件。
- 窄窗口必须优先保留输入任务路径，可隐藏宠物。
- `prefers-reduced-motion` 下不得播放循环位移、旋转或弹性动画。

## 设计证据

- S1 亮色：[小搭品牌与输入区初稿](../../assets/xiaoda-shell-light.png)
- S1 暗色：[小搭品牌与输入区暗色初稿](../../assets/xiaoda-shell-dark.png)
- S2：[3D 多视图](../../assets/xiaoda-pet-turnaround.png)
- S3：[动作参考](../../assets/xiaoda-pet-motion.png)

