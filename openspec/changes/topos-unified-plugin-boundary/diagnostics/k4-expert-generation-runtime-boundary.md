# K4 专家 generation 投影的 Runtime 边界

## 结论

K4 的专家消费面不能在 `@topos/plugin-runtime` 单包内完成真实 catalog 纵切。当前冻结
`ToposPluginManifest.declares` 没有 `experts` 或 `expertPackages`，`@topos/plugin-node-api` 也没有对应
contribution helper。真实专家来源与专家包根仍只存在旧 Core `KernelPluginRegistrar.expertSources` 和
`KernelPluginBootResult.packages`。若 Runtime 在没有声明面的情况下自行扫描包根或导入旧 registry，会
重新建立 K4 明令禁止的 fallback。

## 本切片可独立闭合的范围

- Runtime 从调用方已经捕获的 `PluginContributionGenerationSnapshot` 读取 `expert` 与现有
  `expert-package-projection` 记录，不回读 live registry。
- `ExpertSource.list/load` 与专家包 projector 在调用前后复验 owner、generation 和原 contribution record。
- 两个 owner 的同名专家、专家包同名字段与平台基础字段冲突均按稳定 owner 顺序 fail closed。
- 空 snapshot 的专家 `list/load` 与专家包字段投影构成真正空闭集，不返回“需要旧 loader”一类信号。
- 现有 `materializeExpertPackageProjection` 接入这条 snapshot 路径，形成 Runtime 包内的真实调用者。

`expert` 记录目前只能作为 Runtime 合成夹具验证未来消费语义；在 Contract/Node API 增加并冻结声明与
注册形状、真实 candidate 完成声明对账以前，不能宣称专家来源已完成 catalog Wire，也不能删除旧 Core
专家 registry。后续跨包切片必须复用这里的投影，不能再复制 shadow 或 generation guard 算法。
