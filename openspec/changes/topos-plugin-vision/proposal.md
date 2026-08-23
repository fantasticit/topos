> 状态：**新包已落地、接线未接**（2026-08-20）。
> `packages/topos-plugin-vision/` 已完整存在（50 条用例、lint 与覆盖率门禁全过），
> 但**两个组合根一行都没改，旧的子进程插件也一个字节都没删**——因此今天跑起来的
> 仍然是旧那条路。待办逐条在 `tasks.md`，未打勾的都还没做。
>
> 停在这里是**刻意的**：动手时另一个 agent 正在改 `topos-host/src/{main,control,
kernel-plugins,kernel-trust}.ts` 与多个 `topos-plugin-*` 包（20 分钟内仍在写），
> 而接线要动的正是那几个文件。新建目录撞不到人，接线会。

## Why

`packages/topos-host/plugins/vision/` 是 `topos-image-assist` 在 2026-08-18 落地的
**子进程插件**：宿主起 `node index.mjs --topos-tool image_describe`，入参放环境变量，
结果从 stdout 读一行。它能用，但带着三样东西：

1. **模型凭据要穿一次进程边界。** 宿主为此专门开了个特例——`pluginEnvFor` 里
   `pluginId === BUNDLED_VISION_ID` 才把 `TOPOS_VISION_API_KEY` 逐条塞进子进程的环境。
   一个「只给自带的那一个」的白名单，是一条将来必然有人来问「能不能也给我的插件」的路。
2. **边界判定有第二份。** `index.mjs` 里自己写了 `path.resolve` + `startsWith(root + sep)`，
   而工具面那一处是 `guardWorkspacePath`（先 realpath 再词法规范化，与沙箱策略同一个函数）。
   两套判定必然漂移，且这一处漂移的方向是**插件比工具面松**：`index.mjs` 那份不解软链。
3. **它是 `@topos/plugin-*` 里唯一不长成那个样子的。** memory / artifact / work / team /
   context / skill / subagent / workflow 都是「包 + `toolExtensions` + 自己那节提示词」，
   只有视觉是一个 `.mjs` 加一份清单躺在宿主包里面。

同时用户要一件新能力：**生图**（`image_generate`）。它不能加在旧那条路上——见 design 的
裁决二，生图是一次**写入**，而子进程那条路上的写入不受沙箱模式约束
（`topos-image-assist` 自己的「已知口子」第一条：插件工具走的是不穿沙箱的 runner，
`capabilities` 目前只声明不强制）。在那条路上加一个写文件的工具，等于给出一个
**绕过 `read-only` 的写入口**。

## What

把视觉提取成 `@topos/plugin-vision`，形态与其余八个插件包一致，并加上生图。

- **出网整个移到端口后面**（`VisionPort`）。本包 `src/` 里没有 `fetch`、没有端点、
  没有密钥，`test/public-surface.test.ts` 扫源码钉住这三条。端点与密钥留在宿主进程里，
  由组合根闭进端口——**`pluginEnvFor` 那个特例随之整条删除**，密钥再也不进任何子进程。
- **边界判定归一**：`guardWorkspacePath`，全仓唯一那一处。
- **生图是写入类工具**，因此先过 `guardWriteMode`（只读运行当场拒、**一次外发都不发**），
  再过路径闸，最后才写。
- **两件工具各自可缺省**，判据只有一个：端口上有没有那个方法。提示词也是两节
  （`54-vision.md` / `55-image-gen.md`），与工具表读同一个事实，因此不可能出现
  「教了却没有」或「有了却没教」。

## 与 `topos-image-assist` 那份裁决的关系

2026-08-17 的裁决有五条，本轮**四条照旧、一条推翻**：

| 裁决                     | 本轮       | 说明                                                       |
| ------------------------ | ---------- | ---------------------------------------------------------- |
| 不建多模态历史管线       | 照旧       | 结果仍以工具返回值进历史                                   |
| 识别交给插件、不进 core  | 照旧       | 换了个包，仍然不在 core                                    |
| 视觉模型由用户单独配置   | 照旧且扩展 | 生图**另配一个档案**（`imageGenId`），理由见 design 裁决一 |
| 凭据不经插件清单         | 照旧且更严 | 凭据现在连子进程都不进                                     |
| **插件要能当别人的样板** | **推翻**   | 见下                                                       |

**推翻那一条要付的代价，写清楚：** 视觉是子进程插件协议**唯一**的样板，也是它唯一的
真实消费者。搬走之后，`plugin/manifest.ts` 的 `parseTools`、`plugin/tool-call.ts`、
`topos-host/src/plugin-tools.ts` 连同 `plugin-vision-e2e.test.ts` 会一起变成
**零生产消费者的代码**——那正是本仓反复出事的形态（`orphanJobsOf`、`createPluginHost`、
以及本轮刚发现的 `visionSeamOf`）。

因此 `tasks.md` 里有一条**必须回答、不许跳过**的：那条协议留还是不留。留就得另给它一个
真样板，不留就得连同宿主那一侧一起删干净。**两样都不做**是最坏的结果：一条没人用、
没人测、却还在被维护的协议。

## 顺带挖出来的一条

`packages/topos-host/src/vision.ts` 的 `visionSeamOf` 是**死代码**——除了它自己的用例
（`test/vision-seam.test.ts`），全仓零调用者；真正在跑的是那个 `.mjs`。它的形状恰好就是
本包要的 `VisionPort.describe`，所以这次不是删它，是**把它接上**（`tasks.md` 2.1）。
它同时是「有实现、有用例、有导出，全仓零调用者」这条老毛病的第三个实例。
