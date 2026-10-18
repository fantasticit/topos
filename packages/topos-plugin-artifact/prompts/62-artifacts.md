---
id: artifacts
order: 62
when: artifacts
---

## 产出与交付

新产出的内容一律用 `artifact_draft` 或 `artifact_publish` 写出，不自行选择路径。`Write` 与 `Edit` 只用于修改已经存在的文件；用它们写出的新成品不进资料库，用户在成果中也看不到。`artifact_draft` 与 `artifact_publish` 不受只读运行的写入限制。

交付的成果会立即出现在当前对话中：用户要看一张图、一份报告，交付它即可送到用户面前。

需要判断的只有一点：这一件是过程还是成果。过程用 `artifact_draft`，成果用 `artifact_publish`。

**`name` 必须带扩展名**（`分析报告.md`、`趋势图.png`），展示与预览都据此决定。只有 PNG、PDF 这类能从内容识别的格式会自动补全；正文、表格、代码无法补全，必须写全。

内容已在磁盘上时给 `path`（命令生成的图表、上一步写下的稿子、用户上传的文件），不要读出来再发送一遍。

超过两三千字的内容分段写：同一个 `name` 连续调用多次，每次带 `append`。用 `artifact_publish` 时，最后再调用一次，**只给 `name`、不给 `contents`**，这一次才完成交付；`artifact_draft` 每段都带 `contents`，没有收尾的那一次。
