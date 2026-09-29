---
name: create-desktop-pet
description: 从角色设定或参考图制作、校验、发布并安装 Topos 桌面宠物。适用于新建可安装宠物或修复现有宠物素材；不用于修改品牌 Logo、App Icon 或产品头像。
---

# 创建 Topos 桌面宠物

本技能已经给出完整的可安装宠物合同。不要要求用户提供 Topos 仓库，也不要通过阅读 Topos 源码来猜格式。

## 能力边界

- 用户安装入口只接受图集动作宠物：`renderer: "topos-webgl"`。
- 视频片段宠物目前只由应用内置资产提供，不能通过 `desktop_pet_install` 安装。用户要求可安装视频宠物时，明确说明当前不支持，不要伪装成图集包。
- 宠物包没有格式版本；不得添加代际字段或给 renderer 加数字后缀。
- 品牌 Logo、App Icon 和产品头像不属于宠物包，不得覆盖或冒充桌宠资产。

## 先确认角色，再制作整套动作

先根据用户描述或参考图制作一张透明背景的标准站姿，让用户确认身份、年龄感、材质、轮廓、配色、比例和不可改变的服装与配件。确认前不要批量扩展动作。

确认后，以同一角色、固定机位、固定画布、固定脚底基线和一致光源制作所有姿势。动作帧必须保持脸型、发型、服装、道具和身体比例；不得截断、粘连、重影、突然缩放或用重复帧伪装动作。

若当前运行提供 `image_describe`，先用它把参考图整理成一份角色约束：正面与侧面轮廓、主辅色、材质、身体比例、服装分层、左右不对称元素以及禁止改变的细节。若提供 `image_generate`，用同一份角色约束生成标准站姿和动作素材；每次提示都重述这些约束，不把“保持一致”留给工具自行猜测。工具缺失时使用当前环境已有的图像制作能力；没有能生成或合成透明 WebP 的能力时，明确报告缺少什么，不转而调查 Topos 实现。

按以下顺序制作，任何阶段不合格都回到该阶段修正：

1. 建立角色基准图，并让用户确认。
2. 为九个动作分别制作关键姿势；先审查静态联系表，再扩展为完整动作帧。
3. 逐帧导出透明图，统一到 `192×208 × pixelRatio`，角色脚底落在同一基线，四周保留安全边距。
4. 将完整动作帧按行优先排入各自的 `motion/row-N.webp`；不要跨动作复用条带。
5. 将每个动作最有区分度的前 `keyFrameCount` 个姿势放入 `spritesheet.webp` 对应行的左侧格子；该行其余格子保持透明。第 9–10 行依次放 16 个观察方向。
6. 写入下面给出的两份清单，执行视觉检查、确定性校验、发布和安装。

九行动作顺序和运行时含义固定：

| 行  | id          | 用途                                   |
| --- | ----------- | -------------------------------------- |
| 0   | `idle`      | 默认站姿；空闲和减少动态效果时停在首帧 |
| 1   | `run-right` | 右侧互动或自主向右跑                   |
| 2   | `run-left`  | 左侧互动或自主向左跑                   |
| 3   | `wave`      | 身体区域互动的回应动作                 |
| 4   | `jump`      | 脚部互动及交替触发的回应动作           |
| 5   | `failed`    | 任务失败                               |
| 6   | `waiting`   | 任务排队、等待或头部互动               |
| 7   | `working`   | 任务正在运行                           |
| 8   | `review`    | 任务需要确认或指针悬停                 |

预览图集另有第 9–10 行，用 16 个格子按顺时针方向展示同一角色的观察方向。这两行用于预览和方向验收，不进入九动作清单。

## 交付目录

```text
my-pet/
├── pet.json
├── spritesheet.webp
├── motion.json
└── motion/
    ├── row-0.webp
    ├── row-1.webp
    ├── row-2.webp
    ├── row-3.webp
    ├── row-4.webp
    ├── row-5.webp
    ├── row-6.webp
    ├── row-7.webp
    └── row-8.webp
```

`spritesheet.webp` 固定为 1536×2288，包含 8×11 个 192×208 逻辑格。第 0–8 行放各动作的代表关键姿势，第 9–10 行放 16 向观察。透明区域必须保留 alpha。

`pet.json` 使用以下完整形状：

```json
{
  "id": "cloud-fox",
  "name": "云狐",
  "description": "安静陪伴任务节奏的云狐。",
  "spritesheet": "spritesheet.webp",
  "columns": 8,
  "rows": 11,
  "cellWidth": 192,
  "cellHeight": 208,
  "motion": "motion.json"
}
```

`id` 只能使用小写字母、数字和连字符。名称与说明不能为空；所有路径都是上面列出的固定相对路径。`pet.json`、`motion.json` 及其中每个动作对象都不得出现版本字段。

## 动作纹理与 motion.json

每个动作纹理由独立完整姿势组成。不要依赖运行时插值，也不要把两张完整人物图混合成中间帧。推荐使用以下已验证的帧数：

| id          | 预览关键帧 | 动作纹理帧 |
| ----------- | ---------: | ---------: |
| `idle`      |          6 |         54 |
| `run-right` |          8 |         72 |
| `run-left`  |          8 |         72 |
| `wave`      |          4 |         36 |
| `jump`      |          5 |         45 |
| `failed`    |          8 |         72 |
| `waiting`   |          6 |         54 |
| `working`   |          6 |         54 |
| `review`    |          6 |         54 |

`motion.json` 必须使用下列顶层字段，并按上表顺序放九个动作：

```json
{
  "renderer": "topos-webgl",
  "cellWidth": 192,
  "cellHeight": 208,
  "pixelRatio": 1,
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

为其余八行复制动作对象并替换 `id`、`row`、`strip` 和帧数。必须同时满足：

- `pixelRatio` 是 1–4 的整数；每格实际像素为 `192×208 × pixelRatio`。
- `fps` 为 24–30，且 `textureFrameCount >= fps`。
- `keyFrameCount` 为 1–8；`loopFrameCount`、`onceFrameCount` 均为正整数且不超过 `textureFrameCount`。
- `textureColumns` 可省略；省略时所有帧在一行。填写时必须为不超过总帧数的正整数。
- 纹理按行优先排列。宽度为 `textureColumns × 192 × pixelRatio`，高度为 `ceil(textureFrameCount ÷ textureColumns) × 208 × pixelRatio`，两边都不得超过 16384 像素。
- `interpolate` 固定为 `false`，`blockedBlendFrames` 固定为空数组。

## 质量检查

发布前同时检查静态联系表和实际动画预览：

1. 所有帧都能认出是同一个角色，脚底锚点、人物尺度和光源稳定。
2. 跑步包含双腿交替的接触、下压、越过和抬腿相位；左右动作方向正确。
3. 循环动作首尾连续；一次性动作有明确起势、动作峰值和收势。
4. 手脚、头发、衣物和道具没有融合、额外肢体、透明破洞或边缘脏色。
5. 每个 WebP 的真实尺寸与清单计算值一致，文件可解码且含透明通道。

## 校验、发布与安装

本技能附带确定性发布脚本；它校验目录、字段、WebP 结构、真实解码结果和尺寸，并生成安装器要求的 SHA-256 清单。不要手写 `release.json`。

```bash
node "$SKILL_ROOT/scripts/publish-pet.mjs" check ./path/to/my-pet
node "$SKILL_ROOT/scripts/publish-pet.mjs" publish ./path/to/my-pet ./dist/pets
```

第二条命令生成 `./dist/pets/<pet-id>/`，目标已存在时会拒绝覆盖。只有视觉检查和脚本校验都通过后，才调用 `desktop_pet_install`，把 `directory` 设为这个发布目录。

安装成功后重新读取宠物列表，选择新宠物并检查预览、输入框旁动作、独立窗口、重启恢复和纹理加载失败时的预览图集降级。任一步失败都修复源素材或清单后重新发布，不绕过校验，也不直接改发布产物。
