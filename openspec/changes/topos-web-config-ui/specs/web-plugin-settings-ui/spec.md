# 规格：网页访问插件的配置页与搜索结果卡

> **初稿待用户确认**。屏幕 S-WEB-01 ～ S-WEB-08（v1，2026-10-16，状态：初稿／待确认），设计源与裁决见
> `../../design.md`。用户确认前不进入界面实现；确认后如有改动，先改图与本文件再实现。

![S-WEB-01 「插件」页卡片（亮）](../../assets/ux-web-config-v1-card-light.png)
![S-WEB-02 配置页缺省态（亮）](../../assets/ux-web-config-v1-sub-default-light.png)
![S-WEB-05a 待确认 + 校验失败（亮）](../../assets/ux-web-config-v1-sub-other-light.png)
![S-WEB-05b 已确认 + 校验失败（暗）](../../assets/ux-web-config-v1-sub-confirmed-dark.png)
![S-WEB-08a 搜索结果卡（亮）](../../assets/ux-web-config-v1-chat-light.png)
![S-WEB-08b 搜索结果卡其余状态（亮）](../../assets/ux-web-config-v1-chat-states-light.png)

## 需求 R1：配置页读写本插件的配置命名空间

- **场景 1.1** 插件清单声明一个 `slot: "settings"`、`settingsPlacement: "plugin"` 的 surface；卡片上出现平台既有的「配置」，
  二级页顶部是平台「模型」一节（「网页搜索」槽，自带保存），其下是本插件的「搜索服务」「网络连接」两节（S-WEB-02）。
- **场景 1.2** 读取 control 返回已保存的代理地址（userinfo 脱敏为 `***@`）、不经代理的地址、fake-ip 兼容开关、搜索端点、
  发送密钥确认，以及两行状态的判定；**返回值里没有任何密钥字段，也没有未脱敏的代理口令**。
- **场景 1.3** 保存只写用户级 `config.json` 的 `extensions["topos.web"]`，经 `mutateSystemConfig` 一次写入；其余命名空间不变。
  代理地址仍为脱敏值（用户未改）时保留原值。
- **场景 1.4** 代理地址不是 `http://` / `https://` 地址、搜索端点不是 `https://` 地址、或填了不经代理的地址却没填代理地址时，
  保存被拒，**整页不落盘**，对应输入项标出错误（S-WEB-05）。
- **场景 1.5** 清空代理地址即删除该键，回落到环境变量与系统设置；清空搜索端点即删除覆盖值。
- **场景 1.6** 「允许将该渠道的密钥发送到搜索端点」只在所绑档案的渠道不是 DeepSeek 时出现；端点说明按渠道换写法。
- **场景 1.7** 保存后下一轮对话起生效，无需重启应用；插件保存成功后重读一次状态。上方模型一节保存后状态行不自动重算（已知口子）。

## 需求 R2：状态行判据只有一处、穷举

- **场景 2.1** 「搜索服务」状态由一个十档枚举表达（`design.md` §2.2），端点判档复用 `deepSeekSearchEndpoint`，
  绑定判档复用 `boundModelProfile`，不另写一份；`unbound` 与宿主卡片「未指定」对拍一致。
- **场景 2.2** 「网络连接」状态读运行时同一个 `webSettingsOf` 的 `proxySource` + `pacOnly`，再判地址协议，六档。
- **场景 2.3** 缺省档（直接连接、DeepSeek 缺省端点可用）不摆任何标记；不可用档、仅 PAC 档与代理地址无效档带图形 + 文字，不只靠颜色。
- **场景 2.4** 界面任何位置（含 `title`、`aria-label`）不出现配置键名、环境变量名与 `WEB_*` 错误码。

## 需求 R3：卡片上的就绪自报

- **场景 3.1** 清单声明 `declares.readiness` 指向本插件一个 control；它读 R2 的同一个枚举。
- **场景 3.2** 除 `unbound` 与三档可用外的各档答 `{ ready: false, needsConfig }`，句子含原因与指向「配置」的下一步。
- **场景 3.3** `unbound` 与可用各档答 `{ ready: true }`（未指定模型由宿主的模型槽缺口报，不重复）；代理状态不上卡片。

## 需求 R4：搜索结果卡

- **场景 4.1** `web_search` 收尾后，插件经 `TOOLS_POST_EXECUTE` 写一条会话扩展事件：`modelProjection: none`，
  `uiPresentation` 为封存描述符，带 `key: tool:<callId>` 与 `absorbsToolCallId`；同时发一帧实时帧。只处理本运行、本插件的 `web_search`。
- **场景 4.2** 卡片数据来自插件内的侧通道（`design.md` §3.1），不解析工具输出正文；侧通道没有数据时不发卡，保留原工具卡。
- **场景 4.3** 成功：标题「搜索网页」，摘要为查询词与来源数，缺省收起；正文是 markdown 来源列表（标题链接 + 域名 · 日期）；
  不含服务商摘要回答、外部内容前缀与引用要求。截断时列表末尾说明只保留了前 N 条；无结果时摘要写明、无正文。
- **场景 4.4** 失败：卡级状态 `failed`，正文是 `callout` 三段式说明，按插件内部失败类别给出面向用户的句子，不含错误码；
  「回包无法识别」是失败不是空；取消为 `stopped`。
- **场景 4.5** 卡片写不出来时保留原工具卡，不改变工具结果。
- **场景 4.6** 重开会话、插件停用后，卡片由封存描述符原样回放。
- **场景 4.7** 平台包（`@topos/core` / `@topos/app` / `@topos/host` / `@topos/cli` 及四个插件接口包）零改动。
