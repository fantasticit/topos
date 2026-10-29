# nslide 独立预览 SDK 集成规格

## 设计基线

**屏幕 P1，沿用 v2 设计初稿（已归档）**：`topos-pptx-preview` change 于 2026-09-30 归档的亮暗初稿。本次复用阅读工作面、缩略图栏、稳定展开和放映全屏；新 SDK 的绘制细节以实现验收图核对，不将其冒充事前设计。设计源为 `topos-pptx-preview/assets/pptx-preview-v2.html`。

![P1 亮色设计初稿](../../../topos-pptx-preview/assets/pptx-preview-v2-light.png)

![P1 暗色设计初稿](../../../topos-pptx-preview/assets/pptx-preview-v2-dark.png)

**屏幕 P1，实现验收，2026-10-28**：新版 SDK 的亮暗真实 Chromium 画面；主画布和两张缩略图均完成绘制后采集。

![P1 亮色实现验收](../../assets/pptx-preview-sdk-qa-light.png)

![P1 暗色实现验收](../../assets/pptx-preview-sdk-qa-dark.png)

## 场景

### 从资料库或对话区查看 PPTX

- **WHEN** 用户打开 PPTX 原件
- **THEN** 阅读器按需加载独立预览 SDK，并保持 v2 的固定工作面、亮暗主题和窄窗布局
- **AND** 主画布及可见缩略图完成绘制；尚未完成的缩略图可短暂保留占位
- **AND** 导入失败时保留下载原件的路径

### 从嵌入预览开始放映

- **WHEN** 用户从放映层显式选择进入全屏
- **THEN** 在可用的浏览器全屏 API 下进入全屏，按钮状态同步更新
- **AND** 用户退出后返回同一预览，不创建第二份内容

### 离开或替换预览

- **WHEN** 预览组件卸载或文件内容替换
- **THEN** 销毁 SDK 实例，取消待处理导入，并撤销 Blob URL
