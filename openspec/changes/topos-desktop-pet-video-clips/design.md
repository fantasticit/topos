# 视频片段桌宠：严格参照 dsh-pet 的素材协议与播放引擎

## 背景与结论

`topos-desktop-pet-choreography` 在代码侧照搬了 dsh-pet 的编排（动作链、双缓冲、点击挤压、拖拽物理），但实机效果
仍然「顿、跳、粘连」。逐帧对照后结论是：**参考实现流畅的根源是素材规格，不是代码。**

|                    | dsh-pet                                    | 现有桌宠（v2 图集）                     |
| ------------------ | ------------------------------------------ | --------------------------------------- |
| 单个动作           | 一段约 10 秒、24 FPS 的透明视频（≈240 帧） | 4–8 张关键帧                            |
| 首尾姿态           | 硬约束：首帧、末帧都是同一个标准正面站姿   | 各行首尾姿态互不相同                    |
| 衔接帧与待机首帧差 | **3.6–6.8**（同一度量，实测）              | 8–30                                    |
| 人物尺度 / 脚底线  | 所有片段一致（管线按首尾站姿归一化）       | 13 只跳跃行逐帧拉伸、6 只失败行镜头推近 |

所以在关键帧素材上做插值会粘连，不插值会顿，衔接处也总是跳。代码只能缓解，没法根治。用户已确认可以重做素材
（2026-09-27）并选定：

- **素材形态**：透明视频片段。
- **动作清单**：参考同款全套。
- **行走**：输入框旁的桌宠在输入区上方走动，独立窗口里原地播放。

## S1 · v1 · 2026-09-27 · 初稿

![视频片段桌宠（亮）](assets/ux-01-video-clips-light.png)
![视频片段桌宠（暗）](assets/ux-01-video-clips-dark.png)

- 设计源：`assets/ux-01-video-clips.py`。插图帧抽自 dsh-pet 素材（MIT，见 `assets/reference-frames/NOTICE.md`），
  只用于初稿，不随产品分发。
- 对 `topos-desktop-pet-choreography`：动作链、点击挤压、拖拽弹簧、甩抛物理、任务状态接管、独立窗口 1:1 拖拽与
  点击穿透保持不变；素材协议、播放器与衔接规则由本 change 替代。

## 素材协议 v3（`schemaVersion: 3`，`renderer: 'topos-video-v3'`）

一只视频宠物是一个目录：`packages/topos-plugin-desktop-pet/assets/pets/video/<id>/`

```text
pet.json
clips/<clip-id>.webm   VP9 + alpha（Windows WebView2 / Chromium）
clips/<clip-id>.mov    HEVC + alpha（macOS WKWebView）
clips/<clip-id>.png    首帧海报（设置页预览、加载前占位）
```

`pet.json`：

```json
{
  "schemaVersion": 3,
  "renderer": "topos-video-v3",
  "id": "mai-senpai",
  "name": "麻衣学姐",
  "description": "……",
  "canvas": { "width": 640, "height": 360, "feetY": 330, "hitBox": [200, 50, 440, 335] },
  "clips": { "idle": { "duration": 10.04 }, "walk": { "duration": 10.04 } },
  "animations": {
    "idle": ["idle"],
    "turn": ["look-around"],
    "drag": ["dragged"],
    "clicks": ["click-joy", "click-shy", "click-pout"],
    "touch": { "head": ["click-shy"], "feet": ["click-tickle"] },
    "moves": [{ "clip": "walk", "leadSec": 1.75, "tailSec": 2, "minDist": 120, "maxDist": 320 }],
    "categories": [{ "id": "small", "weight": 40, "actions": ["stretch", "yawn", "hum"] }],
    "workStatus": {
      "thinking": ["status-thinking"],
      "working": ["status-working"],
      "waiting": ["status-waiting"],
      "success": ["status-success"],
      "error": ["status-error"]
    }
  },
  "weights": { "idle": 40, "turn": 10, "move": 10 }
}
```

- 片段文件名一律用 kebab-case 英文 id（避免中文路径在各平台编码不一）。`clips` 下每个 id 必须同时有 webm、mov、png。
- 所有素材**画朝左**；朝右靠整体镜像（参考同款）。含文字、不能镜像的分类标 `"noMirror": true`。
- 权重语义同参考：`weights.idle/turn/move` 与各分类 `weight` 合计 100，按比例抽下一段。

### 动作清单（参考同款全套）

| 池         | 片段 id（建议）                                                                     | 内容                                                | 必需 |
| ---------- | ----------------------------------------------------------------------------------- | --------------------------------------------------- | ---- |
| idle       | `idle`（可加 `idle-2`…）                                                            | 待机呼吸、眨眼、轻微环顾                            | 是   |
| turn       | `look-around`                                                                       | 东张西望，播完朝向翻转                              | 是   |
| moves      | `walk`                                                                              | 朝左原地行走/小跑；首 ~1.5 秒起步、尾 ~2 秒收步静止 | 是   |
| drag       | `dragged`                                                                           | 被无形的手拎起、四肢悬空，最后落回站姿              | 是   |
| clicks     | `click-joy` `click-shy` `click-pout` `click-wave` `click-tickle`                    | 点击回应，至少 3 段                                 | ≥3   |
| workStatus | `status-thinking` `status-working` `status-waiting` `status-success` `status-error` | 任务状态五档                                        | 是   |
| categories | `stretch` `yawn` `hum` `squat` …                                                    | 随机小动作                                          | ≥3   |

任务状态映射：排队 → thinking，运行中 → working，待确认 → waiting，出错 → error（播一次），从进行中回到空闲 → success
（播一次）。参考的第三档 result（工具完成回整理）依赖逐次工具事件，我们的会话阶段不提供，不收录。

触摸部位（沿用 choreography v2 的交互）：头部、腿脚按 `touch` 映射回应，未配置时与身体一样从 `clicks` 随机抽；左右两侧点击
在输入框旁触发行走，在独立窗口原地播放行走片段。

### 片段契约（素材验收门槛，`pnpm pet:video check` 机检）

- 640×360、24 FPS、3–10 秒，带真实 alpha（透明像素与不透明像素同时存在）。
- **首帧与末帧都与 `idle` 首帧相差 ≤ 8**（整帧 RGBA 平均绝对差；参考素材实测 3.6–6.8）。
- 脚底线：首帧、末帧人物最低不透明行在 y=330 ± 3；人物水平中心在 x=320 ± 12。
- 全程不越出画面 10% 安全边（任一帧的不透明包围盒都在 [64, 36]–[576, 324] 内，脚底例外）。
- webm、mov、png 三件齐全；mov 经 AVFoundation 读回确有 alpha。

## 素材制作管线（`tools/pet-video/`）

1. **生成**：按 `tools/pet-video/PROMPTS.md` 用视频模型逐段生成 16:9 纯绿幕（#00FF00）视频，文件名即片段 id（`idle.mp4`…）。
   提示词前缀与 dsh-pet 同款约束：以参考立绘为首帧、末秒回到首帧站姿；人物大小位置在所有片段一致；道具「无→有→无」；
   原地动作不许平移。
2. **构建**：`pnpm pet:video build <素材目录> --id <id> --name <名称>`
   - 抠绿：按「绿色比红、蓝高出多少」取 alpha（ffmpeg geq，优势 ≤ 30 为人物、≥ 130 为背景，中间线性过渡）+ despill。
     不用固定色值 chromakey：视频模型会在动作中途把背景漂成偏暗偏灰的绿（实测 (47,204,41)）。代价是偏绿的服饰会被抠透，
     由 check 的「人物内部半透明占比」兜底（> 5% 提示）。已自行抠好的 alpha 片段（`.mov` / `.webm`）直接使用。
   - 归一化：用 `idle` 首帧的站姿高度与脚底定标，所有片段同一缩放、脚底对齐 y=330、水平居中，输出 640×360。
   - 编码：VP9 alpha webm（`libvpx-vp9`，任何平台可编）+ HEVC alpha mov（`hevc_videotoolbox`，**仅 macOS**）+ 首帧 png。
   - 生成 `pet.json`：按片段 id 自动填入各池，已有 `pet.json` 时只更新 `clips` 与时长，保留手调的权重与参数。
3. **验收**：`pnpm pet:video check [<id>]` 按上面的片段契约逐段出报告，不合格指出是哪一段、哪一帧、差多少。

ffmpeg 来自 `ffmpeg-static`（6.0，实测含 `libvpx-vp9` 与 `hevc_videotoolbox`），不需要用户另装。HEVC alpha 实测：
webm → mov 的透明像素 192160 / 192159，一致。

## 播放引擎

- **视频双缓冲**（参考 `switchTo`）：两个 `<video>`，新片段 `loadeddata` 后才换前台，前台 `opacity` 180ms 过渡；旧片段
  立即暂停并摘掉 `ended` 回调。平台选择：`canPlayType('video/mp4; codecs="hvc1"')` 为真（WKWebView）用 mov，否则 webm。
- **编排器**（参考 `playIdle` / `handleEnded` / `tryMove` / `startMoveDrive` / `resumeWorkStatusAnim`）：按权重抽
  idle / turn / move / 分类动作；turn 播完翻转朝向；行走在输入框旁按 `currentTime` 平移（前 lead、后 tail 静止），独立窗口原地；
  点击挤压 + 回应；拖拽播 drag 片段并弹簧跟手（独立窗口 1:1、不甩抛）；任务状态循环播放对应档位。
- **v2 图集宠物**：在素材重做完成前继续走现有 v2 引擎，互不影响；某只宠物的 v3 目录就绪后，同 id 以 v3 为准。全部替换后删除 v2 引擎。

## 已知口子

- 用户自行安装的 v3 宠物包（`create-desktop-pet` 工具与用户宠物目录）本 change 不做，先覆盖内置宠物。
- HEVC alpha 只能在 macOS 上编码；在 Windows 上做素材只能产出 webm，mov 需要在 Mac 上补一步 `pnpm pet:video build --mov-only`。
- 独立窗口原地行走时，行走片段里的画面本身是原地踏步，不会产生位移错觉问题；输入框旁的位移速度由 minDist/maxDist 与片段时长决定，
  脚步与位移是否贴合要在素材到位后实机调参。
