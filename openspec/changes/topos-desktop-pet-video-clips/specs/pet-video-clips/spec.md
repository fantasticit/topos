# 视频片段桌宠规范

## 设计基线

![视频片段桌宠](../../assets/ux-01-video-clips-light.png)

- 屏幕：S1「视频片段桌宠」 · v1 · 2026-09-27 · 初稿
- 可编辑设计源：`../../assets/ux-01-video-clips.py`
- 参考实现：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)

## Requirement: 每个动作是一段首尾同站姿的透明视频

v3 宠物的每个片段 MUST 同时提供 VP9-alpha webm、HEVC-alpha mov 与首帧 png，640×360、24 FPS、3–10 秒。首帧与末帧
MUST 与 `idle` 首帧相差 ≤ 8，脚底线 MUST 在 y=330 ± 3。`pnpm pet:video check` MUST 对不合格片段报出片段、帧与差值。

## Requirement: 双缓冲切换

新片段 MUST 在首帧可显示后才成为前台，前台切换 MUST 用 180ms 透明度过渡；被替换的片段 MUST 立即暂停且不再触发播完逻辑。
加载失败或 10 秒未就绪 MUST 释放这次切换，保持当前片段继续播放。

### Scenario: 点击回应播完回到待机

- **WHEN** 点击回应播到末帧
- **THEN** 按权重抽出的下一段在就绪后淡入，衔接处不出现空白帧，也看不出跳变

## Requirement: 平台编码选择

WKWebView 等能播放 `hvc1` 的环境 MUST 使用 mov；其余 MUST 使用 webm。

## Requirement: 动作链与朝向

播完 MUST 按 idle / turn / move / 分类权重抽下一段并避免连续重复；turn 播完 MUST 翻转朝向；朝右时 MUST 整体镜像且跳过
`noMirror` 分类。

## Requirement: 行走

输入框旁的桌宠 MUST 按行走片段的 `currentTime` 平移：前 `leadSec`、后 `tailSec` 静止，中段匀速；目标越界 MUST 掉头或改播
小动作。独立窗口 MUST 原地播放行走片段，MUST NOT 移动窗口。

## Requirement: 点击、触摸与拖拽

点击身体 MUST 挤压并从 `clicks` 随机抽一段；头部、腿脚 MUST 优先用 `touch` 映射；左右两侧 MUST 触发行走。拖拽 MUST 播放
`drag` 片段并跟手（输入框旁弹簧与甩抛，独立窗口 1:1、原地放下）。

## Requirement: 任务状态

排队、运行中、待确认 MUST 循环播放 thinking、working、waiting 档；出错 MUST 播一次 error；从进行中回到空闲 MUST 播一次
success。互动结束后 MUST 回到当时最新的状态。

## Requirement: 减少动态效果

MUST 停在片段首帧，不淡入、不挤压、不甩抛、不行走位移；一次性片段 MUST 在首帧停留约 1.2 秒后收尾。

## Requirement: 与 v2 图集宠物并存

某只宠物存在 v3 目录时 MUST 以 v3 为准；没有时 MUST 继续使用 v2 图集与原引擎。
