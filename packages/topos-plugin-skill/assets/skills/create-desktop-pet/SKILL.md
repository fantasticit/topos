---
name: create-desktop-pet
description: 创建、校验并打包可安装的桌面宠物动画资产。当用户要求新增桌宠、把角色做成桌宠或制作宠物动作包时使用。
---

# 创建桌面宠物

先确认角色身份、材质风格、轮廓特征与禁止改变的品牌元素。品牌 Logo、App Icon 和产品头像不属于桌宠包，不得覆盖。

## 交付协议

生成 `pet.json` 与 `spritesheet.webp`：

- `schemaVersion` 为 `1`，`spriteVersionNumber` 为 `2`。
- 图集固定 8 列 × 11 行，每格 192×208，总尺寸 1536×2288。
- 前 9 行依次为 idle、running-right、running-left、waving、jumping、failed、waiting、running、review。
- 最后 2 行容纳 16 个观察方向，方向之间保持身份、光源、尺度和锚点一致。
- 使用透明背景；每格角色脚底锚点稳定，边缘不截断，相邻帧不重影。

## 工作流

1. 先制作并让用户确认标准正面形象，再扩展动作；不得从未经确认的单张概念图直接批量。
2. 动作素材可由图像生成产生，但图集拼装必须使用确定性脚本，禁止让模型直接绘制整张图集。
3. 检查尺寸、透明度、行列、动作顺序、身份一致性、首尾循环和边缘接缝。
4. 在工作区保存 QA 联系表与动画预览；发现闪烁、消失、重影或速度突变时先修复再打包。
5. 只有所有检查通过后才调用 `desktop_pet_install` 安装包；传入包含 `pet.json` 与 `spritesheet.webp` 的工作区目录。若当前环境没有该工具，明确交付包路径，不得声称已经安装或切换。

## `pet.json` 示例

```json
{
  "schemaVersion": 1,
  "spriteVersionNumber": 2,
  "id": "cloud-fox",
  "name": "云狐",
  "description": "安静陪伴任务的云朵小狐。",
  "spritesheet": "spritesheet.webp",
  "columns": 8,
  "rows": 11,
  "cellWidth": 192,
  "cellHeight": 208
}
```
