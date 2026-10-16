# 文档渲染（`render_document` 与 Office 派生预览）

界面初稿 v1（2026-10-15，状态：初稿，待用户确认）；设计源 `../../assets/document-render-v1.html`。

## 需求：没有 LibreOffice 时是明确降级

### 场景：未安装

- 假如 本机探测不到 LibreOffice
- 那么 `render_document` 不在模型的工具表上，系统提示词不提它
- 并且 「插件」页「文档渲染」卡片在「已启用，但……」一行说明尚未找到 LibreOffice 与下一步，且写明无需重启

![S-DR-01 插件卡片四种状态（亮）](../../assets/ux-document-render-v1-list-light.png)

### 场景：显式配置的路径无效

- 假如 用户级配置给了 `sofficePath`，而该路径不存在或不可执行
- 那么 不再往下找其他位置
- 并且 卡片指出是哪个路径、怎么改

### 场景：装完无需重启

- 假如 用户在后台服务运行期间装好 LibreOffice
- 那么 探测缓存过期（30 秒）后的下一次运行里工具出现，Office 文件预览可用

## 需求：预览与工具共用同一个转换器实例

### 场景：桌面端

- 假如 桌面宿主启动
- 那么 `libreoffice-pdf@1` 预览提供方与插件拿到的平台资源背后是同一个渲染器实例

## 需求：页图不落工作区

### 场景：只读运行

- 假如 运行处于只读模式
- 那么 `render_document` 仍可用，页图写在 `<home>/cache/document-render/` 下
- 并且 `Read` 能读回工具返回的页图路径

## 需求：配置二级页（后续实现）

![S-DR-02 未安装（亮）](../../assets/ux-document-render-v1-sub-missing-light.png)
![S-DR-02 路径无效（亮）](../../assets/ux-document-render-v1-sub-invalid-light.png)

## 需求：预览降级说明（后续实现）

![S-DR-03 预览降级（亮）](../../assets/ux-document-render-v1-preview-light.png)
