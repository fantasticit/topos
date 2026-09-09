# v17 品牌标识与主干同步验收

- 事前设计提交 `1e29acc7`（rebase 前为 `e6d728cf`）保存 S17 亮暗初稿、可编辑 HTML 与 design/spec；实现复用共享 ProviderIcon，本地 SVG 不发起网络请求，许可随 public 分发。
- 本地真实配置页在 1280×720 亮暗主题及 430×1000 暗色窄窗验证：三家 logo 清晰，OpenAI 单色反转适配暗色，卡片在窄窗单列排列。验收后恢复亮色与默认窗口。实际截图包含本机路径，不提交到公开 PR。
- 将本功能 47 个提交 rebase 到 `origin/main` 的 `ee573a83`。三处冲突为 sessions-parse、AppComposer、FilePicker，保留 summon/engine/hasExternalTasks，统一外部执行者、小队成员、文件的键盘和悬停索引，不丢弃任一入口。
- 冲突相关会话解析、外部接收者、小队提及、配置操作及包边界 5 文件 26 条通过；补充三类共存键盘选择后，小队提及文件 5 条通过。
- 首次类型检查发现本地旧 dist 声明及主干新增依赖尚未链接。执行 frozen-lockfile 安装、重建依赖后 app 类型检查通过，未改动依赖版本或锁文件。
- 两轮独立只读 review 分别检查品牌资源和主干冲突，均无 must-fix；后者核对 range-diff 和完整组合根传参链。
- 变异检验移除外部接收者的键盘索引偏移，新增回归中小队成员与文件两条变红；finally 按原始字节恢复并校验 SHA-256 一致。
