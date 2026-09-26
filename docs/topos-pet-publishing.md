# Topos 桌面宠物发布规范

Topos 宠物是面向 `topos-webgl-v1` 的独立资产包。运行时以动作条带的内容 FPS 选帧，再由 WebGL 在显示刷新周期内混合相邻帧；资源加载失败时回退到预览图集。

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
  "schemaVersion": 1,
  "renderer": "topos-webgl-v1",
  "cellWidth": 192,
  "cellHeight": 208,
  "pixelRatio": 3,
  "actions": [
    {
      "id": "idle",
      "row": 0,
      "strip": "motion/row-0.webp",
      "keyFrameCount": 6,
      "textureFrameCount": 18,
      "textureColumns": 12,
      "loopFrameCount": 18,
      "onceFrameCount": 16,
      "fps": 10,
      "interpolate": true,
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

`fps` 是资源的内容帧率，不是显示器刷新率。建议 idle/failed/waiting 为 10 FPS，wave/working/review 为 12 FPS，移动和 jump 为 15 FPS。WebGL 会按 `requestAnimationFrame` 渲染并混合，因此显示输出可跟随 60/120 Hz 屏幕，但不会伪造新的姿势。

`blockedBlendFrames` 中的数字表示“该帧到下一帧”必须硬切。只有肉眼确认连续混合产生双影时才登记。

## 发布命令

```bash
pnpm pet:check
pnpm pet:publish check ./path/to/my-pet
pnpm pet:publish publish ./path/to/my-pet ./dist/pets
```

第一条检查仓库内所有 20 只内置宠物及 180 条动作纹理；第二条检查单个新包的协议和真实 WebP 尺寸；第三条原子生成不可覆盖的发布目录及带 SHA-256 的 `release.json`。schemaVersion 2 安装器要求该清单存在并逐文件核对，发布失败或清单不匹配时不得安装或随包分发。

schemaVersion 1 仍可安装并使用旧图集渲染，但不会自动获得缺失的动作细节。所有新宠物必须按 schemaVersion 2 设计足够的动作帧。
