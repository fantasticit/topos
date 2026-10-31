# 任务

## UX 初稿

- [x] 调研 dsh 打包产物与本机真实配置，量化资料库覆盖率。
- [x] UX 初稿 v1（UX-01 至 UX-09）与 design、spec 就绪。
- [x] 用户确认初稿 v1（2026-10-30）并裁决：推断的上下文窗口补全时默认不勾选；资料库读取模型时自动更新（不采用手动方案）；无消费者的类型允许添加（不采用禁用方案）。
- [x] 按裁决更新初稿与 spec 至 v2。

## 实现

- [ ] `@topos/model-catalog`：生成脚本、快照、解析器、用途分类、MIT 署名。
- [ ] core：`ModelCatalogEntry` 元数据、`ModelProfile.knowledge`、校验与读写往返。
- [ ] host：`model.catalog.list` 增强、`probe`、`apply-knowledge`、`knowledge.refresh`、`suggestion`。
- [ ] app：模型库、添加弹窗、详情抽屉、提供商页、补全清单；ui：输入框菜单。
- [ ] 用户可见文案对照 `user-facing-copy.md`，术语表增补「提供商」。
- [ ] `CLAUDE.md` 包清单与领域无关门禁评估（新包是否入表）。

## 验证

- [ ] 行为测试：解析顺序、原厂回退、嵌入维度、取消不写盘、不覆盖 `manual`、引用确认。
- [ ] 变异检验：解析优先级、`canonical` 不写 `thinking`、补全跳过 `manual`。
- [ ] 按图对照验收，记录偏差。
- [ ] 真机证据：macOS 原生窗口亮、暗、窄窗各一张，文件名带构建 SHA。

## 已知口子

- dsh 模型页未实机查看：cmux 计算机操控尚未完成初始化，依据是打包代码与 README。
- 快照会过期：新模型发布后到下次更新前落入 `canonical` 或未收录。
- 资料库不覆盖私有部署模型，这类模型需手动选用途。
