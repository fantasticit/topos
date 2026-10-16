# 任务

- [x] 核对十份来源技能、五份本地头像。
- [x] 归档用户参考图、UX 初稿图片与设计规格（界面实现前）。
- [x] 替换通用技能资产，保留插件开发技能。
- [x] 接通展示元数据、头像、卡片交互。
- [x] 行为测试、变异检验、真实宿主与界面冒烟。
- [x] 亮暗与窄窗口对照、独立审查。

上一任务的 software-company 头像仍缺来源；data-analysis 删除保留在其独立工作树中。

## 后续变更

- [x] 下架 `multi-search-engine`：`@topos/plugin-web` 提供原生 `web_search` / `web_fetch` 之后，
      不再让模型照技能去抓搜索引擎结果页（裁决见 `topos-prompt-hygiene-and-web-access` design §3.9）。
      `@topos/skills` 现为六份；`topos-experts` 里专家包自带的同名副本属第三方素材，不随此下架。
