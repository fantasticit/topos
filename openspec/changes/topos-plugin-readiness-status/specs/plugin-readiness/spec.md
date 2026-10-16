# 插件自报就绪状态

## 需求：插件可以在「插件」页说出自己还差什么

### 场景：开着但还差一件事

- 假如 插件清单登记了 `declares.readiness.status`，且插件处于启用状态
- 并且 那个 control 答 `{ ready: false, needsConfig: "<一句话>" }`
- 那么 `plugin.list` 中该插件那一行的 `needsConfig` 含这句话（排在模型槽缺口之后）
- 并且 界面在「已启用，但……」一行逐字显示

### 场景：就绪

- 假如 control 答 `{ ready: true }`
- 那么 自报这一来源不往 `needsConfig` 里写任何东西

### 场景：停用

- 假如 插件被停用
- 那么 平台不调用它的就绪 control，`needsConfig` 缺省

### 场景：答不上来

- 假如 control 抛错、答复形状认不出、或 3 秒内没有答复
- 那么 平台当作不知道：不写 `needsConfig`、列表照常返回，超时的那次调用被中止

## 需求：登记不合法时整份清单拒收

### 场景：借别家方法或标成仅限插件间调用

- 假如 `readiness.status` 不在本插件 `declares.controls` 里，或出现在 `declares.peerOnlyControls` 里
- 那么 清单解析失败（`PluginManifestError`）
