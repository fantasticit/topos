# 文档渲染（`render_document` 与 Office 派生预览）

界面初稿 v2（2026-10-16，状态：已经用户确认）；设计源 `../../assets/document-render-v2.html`。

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
- 那么 探测缓存过期（30 秒）后的下一次运行里工具出现；在配置页点「重新检测」则立即生效

### 场景：最低支持线的预发布版

- 假如 已安装的 LibreOffice 属于最低支持线 26.2 的开发或预发布版
- 那么 不把它当作已达到 26.2 正式版要求，`render_document` 不进入工具表
- 并且 「插件」页沿用 S-DR-01 既有卡片状态行，以准确的正式版要求说明原因及下一步

以下是状态文案的亮暗初稿，**尚待用户确认，确认前不进入实现**；设计源为
`assets/document-render-v2.html` 与 `assets/render-soffice-prerelease-draft.mjs`。

![S-DR-01 预发布版提示（亮）](../../assets/ux-document-render-v2.1-prerelease-light.png)
![S-DR-01 预发布版提示（暗）](../../assets/ux-document-render-v2.1-prerelease-dark.png)

## 需求：渲染器由插件自建，平台不认识它

### 场景：同一个实例

- 假如 插件在某个进程上下文里被问到（运行装配、就绪自报、配置页）
- 那么 三者问的是插件为这个进程上下文造的同一个渲染器实例
- 并且 平台包（core / host / cli / app 与插件公共 API）不依赖渲染库

### 场景：卡片状态

- 假如 渲染器不可用
- 那么 插件经 `declares.readiness` 自报那句话，平台并进「插件」页卡片的 `needsConfig`

## 需求：页图不落工作区

### 场景：只读运行

- 假如 运行处于只读模式
- 那么 `render_document` 仍可用，页图写在 `<home>/cache/document-render/` 下
- 并且 `Read` 能读回工具返回的页图路径

### 场景：检测到满足最低版本门槛的 LibreOffice 开发版

S-DR-02 沿用 2026-10-16 已确认的 v2 可用态。开发版的原样版本号（如
`26.8.0.0.alpha0`）进入现有「已找到 LibreOffice」状态行，实际执行文件路径照常显示；
就绪自报不得把它判作未安装。下图是基于 v2 的动态数据示意，**不是新 UI 方案或已获确认的
新初稿**；设计源为 `assets/document-render-v2.html` 与 `assets/render-soffice-dev-draft.mjs`。

![S-DR-02 开发版版本数据（亮）](../../assets/ux-document-render-v2.1-dev-light.png)
![S-DR-02 开发版版本数据（暗）](../../assets/ux-document-render-v2.1-dev-dark.png)

验收映射：亮/暗主题读取相同状态数据；窄窗口沿用 v2 的换行规则；键盘焦点、
保存/清空、重新检测、返回路径及加载/失败态均无新行为。

## 需求：配置二级页

![S-DR-02 未安装（亮）](../../assets/ux-document-render-v2-sub-missing-light.png)
![S-DR-02 路径无效（亮）](../../assets/ux-document-render-v2-sub-invalid-light.png)

### 场景：保存路径

- 假如 用户在配置页填写路径并保存
- 那么 相对路径或不可执行的路径不落盘、原值不变、输入框下说明原因
- 并且 可用的完整路径写进 `extensions["topos.document-render"].sofficePath`，卡片缺口随即更新

### 场景：重新检测

- 假如 用户装好 LibreOffice 后点「重新检测」
- 那么 不等 30 秒缓存过期，状态块与卡片即反映新结论

## 需求：预览降级说明（待「插件贡献预览提供方」原语）

![S-DR-03 预览降级（亮）](../../assets/ux-document-render-v1-preview-light.png)
