# 任务

## UX 初稿

- [x] 调研 dsh 打包产物与本机真实配置，量化资料库覆盖率。
- [x] UX 初稿 v1（UX-01 至 UX-09）与 design、spec 就绪。
- [x] 用户确认初稿 v1（2026-10-30）并裁决：推断的上下文窗口补全时默认不勾选；资料库读取模型时自动更新（不采用手动方案）；无消费者的类型允许添加（不采用禁用方案）。
- [x] 按裁决更新初稿与 spec 至 v2。

## 实现

- [x] `@topos/model-catalog`：生成脚本、快照、解析器、用途分类、MIT 署名。
- [x] core：`ModelCatalogEntry` 元数据、`ModelProfile.knowledge`、校验与读写往返。
- [x] host：`model.catalog.list` 增强、`probe`、`apply-knowledge`、`knowledge.refresh`、`suggestion`。
- [x] app：模型库、添加弹窗、详情抽屉、提供商页、补全清单；ui：输入框菜单。
- [ ] 用户可见文案对照 `user-facing-copy.md`，术语表增补「提供商」。
- [x] `CLAUDE.md` 包清单与领域无关门禁评估（新包是否入表）。

## 验证

- [x] 行为测试：解析顺序、原厂回退、嵌入维度、取消不写盘、不覆盖 `manual`、引用确认。
- [x] 变异检验：解析优先级、`canonical` 不写 `thinking`、补全跳过 `manual`。
- [ ] 按图对照验收，记录偏差。
- [ ] 真机证据：macOS 原生窗口亮、暗、窄窗各一张，文件名带构建 SHA。

## 验证记录

- 变异检验（均杀死，各文件按 SHA-256 或逐行核对还原）：解析优先级 1 条、canonical 写 thinking 1 条、补全不跳过 manual 2 条、关闭后仍出网 1 条、`modelsOf` 丢开关 1 条、补全缺省勾选放宽 4 条、重试不复用连接 1 条、不写 `suggestedThinking` 1 条、思考未知并入不支持 1 条、嵌入上下文显示数值 1 条、已忽略字段写入后不移除 1 条、不落 `dismissed` 1 条、提示条不看忽略 1 条、解析器丢 `dismissed` 1 条、手动 ID 不替换资料 1 条。

## 已知口子

- 新包未加入领域无关门禁：快照含第三方标识，加入会误触；门禁不改放行，代价是该包 `src` 不受这条门禁保护。
- 无原厂记录时取最小值偏保守，例如华为上的 `deepseek-v4.1-flash` 解析为约 256K，低于实际上限；来源为 `canonical`，补全默认不勾选。
- `profileFrom` 不带 `extensions`，`model.profile.update` 会清掉该字段。此为存量问题，本次未改。

- dsh 模型页未实机查看：cmux 计算机操控尚未完成初始化，依据是打包代码与 README。
- 快照会过期：新模型发布后到下次更新前落入 `canonical` 或未收录。
- 资料库不覆盖私有部署模型，这类模型需手动选用途。
