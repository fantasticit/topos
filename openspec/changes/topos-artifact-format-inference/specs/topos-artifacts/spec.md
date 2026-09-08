## Purpose

产物入库时「这份东西是什么格式」的认定口径。适用于**每一条入库路径**：显式发布、约定输出目录的轮次末收录。

## ADDED Requirements

### Requirement: 媒体类型由名字优先、内容兜底

发布一件产物时，媒体类型 SHALL 这样定：调用方显式给了就用它；否则先按名称的后缀推断；后缀答不出来（缺席，或者不在已知表里）时 SHALL 按内容的魔数认定；仍然认不出即 `application/octet-stream`——**这不是失败**，界面对它的降级形态必须可用。

名称与内容冲突时 MUST 以名称为准：那是调用方的声明，推断没有资格推翻它。

内容嗅探 MUST 只认魔数足够独特的二进制格式，MUST NOT 为文本格式建立签名。

#### Scenario: 没有后缀的图片被收录

- **GIVEN** 约定输出目录里有一个文件 `chart`，内容是 PNG 字节
- **WHEN** 轮次末扫描收录它
- **THEN** 资料库里那条产物的名称仍是 `chart`（收录 MUST NOT 改名）
- **AND** 它的媒体类型是 `image/png`，粗分类是 `image`

#### Scenario: 名称声明了另一种格式

- **GIVEN** 一件名为 `图.svg` 的产物，内容是 PNG 字节
- **WHEN** 发布它
- **THEN** 媒体类型是 `image/svg+xml`
