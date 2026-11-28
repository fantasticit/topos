# 腾讯来源下载重定向热修回执

## 完成范围与根因

- 关联场景：037（公开目录）、041（来源失败）、043（公开阅读与安装前预览）。本片修复下载链路和错误分类，未重新实施这些场景的布局。
- 已在开工第一步执行 `boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，登记用户已确认边界。
- 根因复核：`createPluginNetwork` 手动跟随 302，每跳用 `network.hosts` 精确校验；原清单缺少腾讯实际下载桶，拒绝后返回 `NETWORK_HOST_DENIED`，技能插件又将其包装为 `HUB_UNREACHABLE`。
- 清单增加精确域 `skillhub-1388575217.cos.accelerate.myqcloud.com`。沿用端口已有精确域机制，比整个 COS 加速域通配范围更小；未引入任意域或通配能力。平台代码没有来源专有知识。
- 逐跳未声明域返回 `NETWORK_REDIRECT_BLOCKED`；首次请求未声明域仍返回 `NETWORK_HOST_DENIED`。技能插件保留独立错误码，映射为“下载地址不在允许范围内”，附可信来源恢复建议。现有预览控制入口把网络失败交给抽屉，预览未就绪仍禁用安装。
- 保留 HTTPS、白名单请求头、跨 origin 剥离 Authorization、响应大小与超时限制。

## ClawHub 文档核实

依据用户指定的只读 `clawhub-http-api.md`：

- `GET /api/v1/download`（1688 行起）对托管技能版本直接流式返回 ZIP，未声明外部 CDN 重定向；当前适配器正使用此接口。
- `GET /api/v1/packages/{name}/download`（1628 行起）中的技能下载可重定向到同站 `/api/v1/download`，既有精确域声明已覆盖。
- GitHub 来源通过 JSON 返回 `archiveUrl` 等交接信息，文档明确不代理或镜像内容；它不是托管 ZIP 的 HTTP 跨域重定向。本片不新增 GitHub 交接下载，也不据此授权 GitHub/CDN 域。
- 未进行在线下载实测，不把文档核实当成当前服务响应验证。

## 公共接口与设计对照

- 无新增方法、字段、协议版本或依赖；公开端口新增可观察错误分类 `NETWORK_REDIRECT_BLOCKED`，区别直接访问拒绝和重定向拒绝。
- 插件 manifest 扩充一个精确主机声明；测试用公开 `@topos/plugin-node-api/node` 入口连接真实端口，Vitest 明确指向源码，避免误测旧 dist。
- 已查看设计包亮暗 043 图，对照既有 R12d 阅读/安装设计；未搬运样本数据，未修改组件、主题、布局或运动。错误文案由后端映射进入现有失败区域，无新增界面结构。

## 验证证据

- Red：原实现的出网端口用例 1 条失败（错误码错误），腾讯重定向夹具 2 条失败（COS 下载被拒、插件错误分类丢失）。修复后三条均转绿。
- `pnpm --filter @topos/plugin-node-api test test/node/network.test.ts`：6 条通过，覆盖声明域放行、未声明域拒绝及错误码、跨域授权头剥离、有界响应和超时。
- `pnpm --filter @topos/host test test/plugin-network.test.ts`：1 条通过，覆盖宿主真实控制入口和授权作用域接线。
- `pnpm --filter @topos/plugin-skill test`：61 个文件、388 条通过，含真实端口 + 清单 + 腾讯适配器的 302 → 精确 COS 桶完整 ZIP 字节夹具；未声明的其他桶只发起首跳请求即拒绝。
- `pnpm --filter @topos/plugin-skill test test/hub-download-redirect.test.ts`：最终夹具改为 DOM 类型兼容的 ArrayBuffer 后，2 条再次通过。
- 三包 `@topos/plugin-node-api`、`@topos/host`、`@topos/plugin-skill` 的 `typecheck` 与 `lint` 均已执行。首次技能 typecheck 揭示测试 Buffer 与 DOM BodyInit 类型不匹配，修正为 ArrayBuffer 后重跑通过。
- 变异检验：将重定向错误码改回 `NETWORK_HOST_DENIED`，网络用例失败 1 条；随后逐字节还原，重新执行网络用例 6 条通过。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS，退出码 0；运行号 `check#r20261128151956280-caa272`，档位 delta，无 next。简报仅列出相对检查基线的 5 条既有 control 变更信息，未为此修改无关文件。

## 未完成与真机验证

- 沙箱内未访问公网；需指挥在真实网页版/桌面宿主中重新打开腾讯技能预览，确认 COS 包能展示正文与文件清单，确认安装后本地可读并可卸载。
- 真机需核对未声明重定向显示准确原因、安装仍禁用、其他来源继续可用；亮暗主题、窄窗与键盘沿现有抽屉验证。
- 本片无待裁决的接口阻塞；若上游更换下载桶，需要依据实际证据更新精确声明。未提交、未推送、未改 lockfile。
