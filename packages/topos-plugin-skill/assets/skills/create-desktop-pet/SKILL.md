---
name: create-desktop-pet
description: 按 Topos 原生动作协议创建、校验、发布并安装高清桌面宠物。
---

# 创建 Topos 桌面宠物

本技能只面向 Topos 的 WebGL 渲染器与发布协议。品牌 Logo、App Icon 和产品头像不属于宠物包，不得覆盖。

## 先确认角色

先制作透明背景的标准正面形象，让用户确认身份、材质、轮廓、配色与不可改变的元素；确认后再扩展动作。动作素材可以使用图像生成，但条带和清单必须由确定性脚本组装。

## Topos 原生包

交付目录必须包含：

- `pet.json`：`schemaVersion: 2`，登记 8×11、每格 192×208 的兼容预览图集，并以 `motion.json` 指向动作清单。
- `spritesheet.webp`：1536×2288 的透明预览图集。
- `motion.json`：`schemaVersion: 2`，使用 `topos-webgl-v2`，登记九个标准动作的像素密度、真实纹理帧数、循环/单次播放帧数与内容 FPS。
- `motion/row-0.webp` 至 `motion/row-8.webp`：九条动作纹理，单格尺寸为 `192×208 × pixelRatio`；高清纹理可用 `textureColumns` 按行优先铺成二维条带。

动作顺序固定为 idle、run-right、run-left、wave、jump、failed、waiting、working、review。每类动作必须为 24–30 FPS，且至少包含一秒真实纹理帧；不能只拉长同一帧，也不能依赖运行时插值凭空制造动作细节。

## 质量门槛

1. 背景必须透明，脚底锚点、角色尺度和光源稳定，任何一帧都不得截断。
2. `textureFrameCount` 必须和条带总格数一致；`textureColumns` 省略时为单行，填写时不得超过纹理帧数；`loopFrameCount`、`onceFrameCount` 不得超过纹理帧数。
3. 循环动作检查首尾接缝；`interpolate` 必须为 `false`，`blockedBlendFrames` 必须为空，每帧必须独立、不粘连。
4. 保存九行动作联系表与动画预览；逐项检查闪烁、身份漂移、透明边、停顿和速度突变。
5. 运行 `pnpm pet:publish check <包目录>`；只有通过后才能运行 `pnpm pet:publish publish <包目录> <发布目录>`。
6. 发布产物的 `release.json` 含全部文件 SHA-256；安装时调用 `desktop_pet_install`，传入发布后的宠物目录。

完整字段和示例见仓库 `docs/topos-pet-publishing.md`。v1 包不再被接受，必须重新生成为 v2 高帧资产。
