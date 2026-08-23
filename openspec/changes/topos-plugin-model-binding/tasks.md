# 任务

## 1. core：通用绑定表

- [x] 1.1 `ModelProfileDoc` 去掉 `visionId` / `imageGenId`，加 `bindings`
- [x] 1.2 `selectModelBinding` / `boundModelProfile`；`removeModelProfile` 清悬空绑定
- [x] 1.3 `ModelBindingSlot` 类型（插件用它声明自己要哪个模型）
- [x] 1.4 `modelsOf` 读盘时折叠旧两格（`LEGACY_MODEL_BINDINGS`，幂等、已有绑定优先）
- [x] 1.5 `vision-port.ts` → `image-describe-port.ts`：`createImageDescriber` +
      `imageDescriberFor(doc, key, transport)`；`image-gen-port.ts` 加 `imageGeneratorFor`
- [x] 1.6 删 `visionPortOf` / `selectVisionModel` / `selectImageGenModel` /
      `visionProfileOf` / `imageGenProfileOf`

## 2. 拆包

- [x] 2.1 新建 `@topos/plugin-image-understanding`（`image_describe`）
- [x] 2.2 新建 `@topos/plugin-image-generation`（`image_generate` + 那张扩展事件卡）
- [x] 2.3 两个包各自的 `no-prompt-section` 守卫（判据不变）
- [x] 2.4 删 `@topos/plugin-vision`

## 3. 宿主装配

- [x] 3.1 `CAPABILITY_BLOCKS`：`vision` 一格 → 两格，各自引插件导出的模型槽
- [x] 3.2 `capabilityStatesOf` 认 `modelBindings`，生成 `models` 行与 `needsConfig`
- [x] 3.3 `capability.set-model` RPC；`capability.list` 带 `models`
- [x] 3.4 `run-wiring.ts`：两个端口各自按能力块 + 绑定装
- [x] 3.5 删 `topos-host/src/vision.ts` 与四个 `model.*` RPC
- [x] 3.6 命令行 `runtime.ts`：同样两个端口

## 4. 界面

- [x] 4.1 `CapabilityPane` 卡片上的模型下拉
- [x] 4.2 `ModelCenter` 撤掉两个 `PointerAction` 与两个徽章
- [x] 4.3 删 `vision-commands.ts`、`LiveState.visionId` / `.imageGenId` 及其接线

## 5. 打包与门禁

- [x] 5.1 `SIDECAR_PACKAGES` 两个新包；`sidecar-bundle.test.ts` 一条断言拆两条
- [x] 5.2 两个宿主的 `package.json` 依赖、依赖审计用例

## 已知口子

- **内核级插件还不能声明模型需求**（刻意收窄，见 `design.md` 第五节）。机制侧已经通用，
  缺的是「未授信插件能不能看到模型档案清单」这次授权设计。
- **`LEGACY_MODEL_BINDINGS` 是一张要删的表。** 它让 core 里留着两个插件的键串与两个旧字段名。
  删除条件：一个大版本之后。守卫是宿主侧那条「键与插件导出的槽逐字相同」的用例。
- **旧字段落盘的清理靠下一次写入。** 只读不写的机器上，`config.json` 里会一直留着
  `visionId` / `imageGenId` 两行死数据（读时被忽略）。它不影响行为，只是眼睛看得见的垃圾。
- **一个模型档案被多块能力绑着时，界面上看不出来。** 能力卡片各说各的，档案卡上不再有徽章
  （那两个徽章正是被撤掉的东西）。要显示「这个档案被 3 块能力用着」得在 `model.list` 上
  加一份反向索引，本轮没做。
