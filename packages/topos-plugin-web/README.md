# @topos/plugin-web

网页搜索（`web_search`）与网页抓取（`web_fetch`）。设计与裁决见
[`topos-prompt-hygiene-and-web-access`](../../openspec/changes/topos-prompt-hygiene-and-web-access/design.md) §三。

## 开发环境

**需要 Node ≥ 22.18。** HTML 转换在 worker 线程里跑，worker 按文件地址加载转换模块；用例跑的是
源码，加载的是 `src/convert-core.ts`，靠 Node 原生剥类型（22.18 起缺省开启）。产物里加载的是
`dist/convert-core.js`，运行时没有这条要求；`test/convert-dist.test.ts` 会现编一份产物验这条路。

## 配置

用户配置 `config.json` 的 `extensions["topos.web"]`。除 `search.provider` 外，各项都可在「插件」页「网页访问」的「配置」中修改
（`openspec/changes/topos-web-config-ui`）：

```json
{
  "proxy": { "url": "http://127.0.0.1:7890", "noProxy": ["localhost"] },
  "search": { "provider": "deepseek", "baseUrl": "https://…", "allowNonDeepseekChannel": false },
  "fetch": { "allowFakeIp": false }
}
```

代理优先级：插件配置 > 环境变量（`HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`）> 系统设置
（macOS `scutil --proxy`、Windows 注册表）。自动代理配置脚本（PAC）不支持。**网页搜索与网页抓取走同一套代理与地址
校验**（同一个 `routeFor`）。唯一的例外：用户填写的搜索端点可以解析到企业内网私网段（RFC 1918 与 IPv6 ULA，
`src/search-gateway.ts`）；回环、链路本地等仍拒，`web_fetch` 不受影响。
