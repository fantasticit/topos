# Topos 桌面宠物发布规范

Topos 宠物是面向 `topos-webgl-v2` 的独立高帧资产包。运行时以动作条带的内容 FPS 选帧，每帧独立绘制，不做相邻帧混合；资源加载失败时只回退到同一 v2 包内的预览图集。v1 不再是安装或运行时兼容格式。

## 目录

```text
my-pet/
├── pet.json
├── spritesheet.webp
├── motion.json
└── motion/
    ├── row-0.webp
    ├── …
    └── row-8.webp
```

`spritesheet.webp` 固定为 1536×2288，包含 8×11 个 192×208 逻辑格。它只承担设置页预览和降级，不决定高清动作的播放速度。

## pet.json

```json
{
  "schemaVersion": 2,
  "id": "cloud-fox",
  "name": "云狐",
  "description": "使用 Topos 原生动作条带的云狐。",
  "spritesheet": "spritesheet.webp",
  "columns": 8,
  "rows": 11,
  "cellWidth": 192,
  "cellHeight": 208,
  "motion": "motion.json"
}
```

`id` 只允许小写字母、数字和连字符。路径均为包内固定相对路径，不能包含 `..` 或绝对路径。

## motion.json

```json
{
  "schemaVersion": 2,
  "renderer": "topos-webgl-v2",
  "cellWidth": 192,
  "cellHeight": 208,
  "pixelRatio": 3,
  "actions": [
    {
      "id": "idle",
      "row": 0,
      "strip": "motion/row-0.webp",
      "keyFrameCount": 6,
      "textureFrameCount": 54,
      "textureColumns": 12,
      "loopFrameCount": 54,
      "onceFrameCount": 54,
      "fps": 24,
      "interpolate": false,
      "blockedBlendFrames": []
    }
  ]
}
```

`actions` 必须依次包含九项：`idle`、`run-right`、`run-left`、`wave`、`jump`、`failed`、`waiting`、`working`、`review`。`textureColumns` 可省略；省略时动作纹理是单行条带。高清条带可声明较小列数，把帧按行优先顺序铺成二维纹理，以适配设备纹理上限。纹理尺寸为：

```text
列数 = textureColumns ?? textureFrameCount
行数 = ceil(textureFrameCount ÷ 列数)
宽 = 列数 × 192 × pixelRatio
高 = 行数 × 208 × pixelRatio
```

`fps` 是资源的内容帧率，不是显示器刷新率。所有动作必须为 24–30 FPS，且 `textureFrameCount >= fps`，保证每类动作至少一秒真实纹理帧。WebGL 按 `requestAnimationFrame` 驱动显示，但只选择素材中已存在的独立帧，不用混合伪造中间姿势。

`interpolate` 必须为 `false`，`blockedBlendFrames` 必须为空数组。每一帧都必须是独立姿势，不能靠混合遮掩缺帧，也不能产生肢体粘连和重影。

## 发布命令

```bash
pnpm pet:check
pnpm pet:publish check ./path/to/my-pet
pnpm pet:publish publish ./path/to/my-pet ./dist/pets
```

第一条检查仓库内所有 20 只内置宠物及 180 条动作纹理；第二条检查单个新包的协议和真实 WebP 尺寸；第三条原子生成不可覆盖的发布目录及带 SHA-256 的 `release.json`。schemaVersion 2 安装器要求该清单存在并逐文件核对，发布失败或清单不匹配时不得安装或随包分发。

schemaVersion 1 与任何 v1 renderer 都会被校验器和安装器拒绝。所有宠物必须按 schemaVersion 2 制作足量高帧动作。
