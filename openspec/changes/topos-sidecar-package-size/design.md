# 后台服务依赖体积

## 根因

main 07ff1213 的 macOS 应用解压后为 1,132,586,417 字节、214,677 个文件。
知识库和定时任务插件的 dependencies 同时包含浏览器与 Node 依赖；打包脚本不区分
入口职责，把 Ant Design、Streamdown 等前端依赖也放进后台服务。递归复制以目标
路径去重，同一真实依赖经过不同引用链会得到不同路径，产生数百份重复副本。

## 裁决

插件在自己的 package.json 中用 topos.runtimeDependencies 声明需要进入 Node
后台服务的外部依赖；未声明时仍采用完整 dependencies，避免既有插件静默漏包。
清单只能引用 dependencies 中已有的键，不改变前端构建及插件归属。workspace
依赖仍由现有 SIDECAR_PACKAGES 管理，不通过这里改变装配。

外部依赖先按 Node 实际解析结果建立完整图，再统一铺设。顶层共享相同来源的包，
不同版本或不同 pnpm 解析环境只在需要它的消费者下放局部副本。顶层位置先固定，
每层直接依赖全部安排完才展开下一层，避免后续提升改变已有消费者的解析。
生产包使用实际文件，不依赖 symlink 或构建机的 pnpm 仓库。

MCP 客户端统一经过这条通用外部依赖装配，不再先用一套扁平逻辑重复铺设。
Windows ACL、koffi 及目标平台原生模块仍由现有目标平台装配处理。

## 验证

共享依赖复制次数与隔离目录下的 Node 实际 require 同时检查；多版本隔离、受限
导出、Node 内置模块同名 npm 包、浏览器依赖排除分别覆盖。完整后台服务还需要
完成启动、连接引导与关闭测试，最终 macOS / Windows 产物另做平台与完整性校验。

## 补充裁决：发行插件必须显式声明

「未声明时采用完整 dependencies」只适合作为过渡。产物、记忆、技能、主题、助手渠道等
插件长期未声明，Ant Design、图标库与 `@topos/ui` 随之进入插件目录的后台依赖闭包：
desktop 插件目录由 50,198 个文件降到 20,661 个，单个含产物插件的验收用例从 18–30 秒
降到 4–8 秒。既有声明里也有漏项（知识库、定时任务漏 `@topos/plugin-node-api`，协作
中心漏 `@topos/plugin-contract` 与 `@topos/plugin-node-api`），只因其它插件把同名包
提升到目录顶层才没有暴露。

因此发行策略中带 `runtime.entry` 的插件一律显式声明 `topos.runtimeDependencies`，
没有外部依赖的写空数组。清单按三类实际用法列出：入口闭包的静态导入；dist 中
`require.resolve` 等按需解析的包（例如被拉起的 `mcp-remote`、`lark-mcp`，以及
`@topos/skills` 素材根）；随包分发、在 dist 之外运行的脚本的依赖（例如内置技能脚本
使用的 `sharp`）。

验收在 `plugin-acceptance/test/catalog/runtime-dependency-closure.test.ts`：门禁检查
声明是否存在；每个发行插件只连同必需依赖插件单独铺装，由不带测试别名的 Node 进程
加载入口并解析上述按需依赖，同时检查目录任意层级都不含浏览器依赖。
