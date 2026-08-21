> 打勾的都真跑过（命令与输出在每节末尾）。**没打勾的一件都没做**。
> 第 0 节是本轮停手的原因，先读它再动第 2 节以后的任何一条。

## 0. 停手线（动接线之前必须先确认）

- [ ] 0.1 **确认并发写入已经结束。** 落地本包时，另一个 agent 正在改
      `topos-host/src/{main,control,kernel-plugins,kernel-trust}.ts` 与
      `topos-plugin-{team,work}/`（20 分钟内仍在写），且全部 `packages/topos-plugin-*`
      当时都还是未跟踪状态、`topos-core` 有 245 个删除。**第 2 节以后每一条都要改那几个
      文件**，同时改会互相覆盖。判据不是「等一会儿」，是 `git status` 与文件 mtime。
- [ ] 0.2 **删掉临时软链** `packages/topos-plugin-vision/node_modules`
      （指向 `../topos-plugin-memory/node_modules`）。它是为了在不跑 `pnpm install`
      的前提下验证本包而临时接的——`pnpm install` 会重写根 lockfile，而当时不能动。
      **软链在，`pnpm install` 就可能把它当成真目录处理**：先 `rm` 再装。
- [ ] 0.3 `pnpm install`（根），确认 `@topos/plugin-vision` 进了工作区，
      `pnpm --filter @topos/plugin-vision test` 在真依赖下重跑一遍。

## 1. 包本体（已完成）

- [x] 1.1 `VisionPort`：`describe` / `generate` 各自可缺省，本包不认识 `fetch`
- [x] 1.2 `media.ts`：按文件头认格式；扩展名按实际字节校正（纯函数）
- [x] 1.3 `image_describe`：边界走 `guardWorkspacePath`，不再自带一份判定
- [x] 1.4 `image_generate`：**先 `guardWriteMode` 再外发**，只读运行下一次请求都不发
- [x] 1.5 装哪件工具、说哪节提示词由同一个 `port` 决定（`wiring.test.ts` 两面比对）
- [x] 1.6 两节提示词 `54-vision.md` / `55-image-gen.md`，order 落在 `[50, 89]`，
      `origin` 由 `visionPromptDir()` 声明成插件
- [x] 1.7 `public-surface.test.ts`：`src/` 里没有 `fetch`、没有 `process.env`、
      没有 `apiKey` / `baseUrl`；非相对 import 只有 core 的三个入口
- [x] 1.8 变异检验：把只读闸挪到外发之后 → 红 1 条（且红的是「端口没被调用」那条）；
      把扩展名校正退化成原样返回 → 红 1 条。两次都逐字节还原后复跑全绿

> 验证：`pnpm exec vitest run --coverage` → **50 passed**，
> 覆盖率 99.18 / 93.5 / 100 / 99.18（门槛 95 / 90 / 95 / 95）；
> `pnpm exec eslint src test --ext .ts --max-warnings=0` → 无输出；
> `pnpm exec tsc --noEmit` → 无输出。

## 2. 宿主端口：把 `visionSeamOf` 接上并扩成两个方法

> **2.1 的前提已经不成立了，处置如实记下。** `visionSeamOf` 在本轮动手之前就已经
> **被搬进 core 并改名 `visionPortOf`**（`topos-core/src/composition/vision-port.ts`），
> 而且**已经有两个产线调用者**：`topos-host/src/run-wiring.ts` 与
> `topos-cli/src/commands/runtime.ts`。按仓规那条判据核过——「删了它，谁会变成永远
> 到不了？」答案是**两个组合根的整块视觉**（删掉后两处编译不过、四条接线用例全红），
> 所以它不是死代码，是那条路本身。**这一节因此是在它上面加 `generate`，不是复活它。**
> `@topos/host/src/vision.ts` 里今天只剩「读写那两格档案 id + 把没有翻译成 RPC 错误」。

- [x] 2.1 处境已核实（见上）：`visionSeamOf` 这个名字**全仓已不存在**，取代它的
      `visionPortOf` 有两个产线调用者，钉住它的用例是四条接线用例
      （`topos-host/test/vision-wire.test.ts` + `topos-cli/test/commands/vision-wiring.test.ts`）
- [x] 2.2 `visionPortOf` 现在两半各自可缺省：`describe` 保持现状（chat completions +
      data URL），新增 `generate`；**两半都没配才返回 `undefined`**
- [x] 2.3 `generate` 按**用户配的那个模型名**选端点形状，**不做探测**：`CHAT_IMAGE_FAMILIES`
      这张表以外一律 `/images/generations`，表内（今天只有 `^gemini`）走 chat 里取图。
      表会过期，代价写在 `image-gen-port.ts` 头部：过期的现象是一条 404，而那条 404 里
      印着我们请求的完整地址——探测那条给不出这句话
- [x] 2.4 `run.signal` 由两个组合根闭进端口（`visionPortOf(doc, { signal })`），
      `describe` 与 `generate` 两次外发都带上它
- [x] 2.5 端点回的图**按字节认媒体类型**（`imageMediaTypeOf`），认不出来就抛、不猜。
      签名表**搬进了 core**（`composition/image-media.ts`），`@topos/plugin-vision` 的
      `media.ts` 从那里转出去——两处各一张表就是「同一件事两份实现然后漂移」

## 3. core：`imageGenId`

- [x] 3.1 `ModelProfileDoc` 加 `imageGenId?: string | null`，与 `visionId` 并列
- [x] 3.2 `imageGenProfileOf(doc)`；两格共用 `credentialsOf` 那一句判定
- [x] 3.3 `selectImageGenModel`，且 `removeModelProfile` 把指向它的 `imageGenId` 一并清掉
- [x] 3.4 `system-config.ts` 读侧显式列了一行（写侧是整份 `JSON.stringify`，跟着走）

## 4. 组合根接线（两个，各自决定装不装）

> 四样东西在本轮动手之前就已经接好了（前一位做的），本轮只把**生图那一半**灌进
> 同一条路：端口多一个方法，插件那侧按方法装工具、按方法声明提示词标志，两个组合根
> 一行都不用为生图单独判一次。

- [x] 4.1 `@topos/host`：四样齐全，且 `visionPortOf` 现在带 `signal`
- [x] 4.2 `@topos/cli`：**照装，不做特例**。理由写在 `runtime.ts` 那个调用点上——
      生图与看图共用同一条装配，刻意不装反而要在命令行侧加一条只有它才有的分支；
      写盘在这个宿主上受同一道 `guardWriteMode` / `guardWritePath`，`--read-only`
      跑起来的那一轮一次外发都不会发。**唯一的降级是明确的**：命令行今天对扩展事件
      静默丢弃，所以画完那张卡没人看，工具返回的落点照样印在转录里
- [x] 4.3 四种组合各有用例，两个宿主各一套：
      `topos-host/test/vision-wire.test.ts`、`topos-cli/test/commands/vision-wiring.test.ts`
- [x] 4.4 **真机形态的那一条**（本轮新增，它是这一刀存在的理由）：
      用户指定生图档案 → 模型调 `image_generate` → **图真的落在盘上**（扩展名按实际
      字节从 `.jpg` 校正成 `.png`）→ **转录里那张卡真的经帧管道发出来了**。
      在 `topos-host/test/vision-wire.test.ts` 末尾，替身只有网络与模型传输层

## 5. 删旧路（**做完 4 才能做，否则中间态没有视觉**）

> **这一节在本轮动手之前就已经全做完了**（前一位做的，且还在工作树里没提交）。
> 逐条核过：`packages/topos-host/plugins/` 两个文件都是 `D`；`plugin-tools.ts`、
> `BUNDLED_VISION_ID`、`pluginEnvFor`、`plugin-vision-e2e.test.ts` 全仓已不存在；
> `enabledPluginTools` 只剩注释里一句「这里曾经还有」。5.5 那个必须回答的问题也回答了
> ——**不留**：`plugin/` 目录现在只剩内核插件那一半（`loader` / `manifest` / `trust`），
> `tool-call.ts` / `entry.ts` / `node/plugin-source.ts` 一起删干净了。
> 唯一还带着 `TOPOS_VISION_API_KEY` 的 `index.mjs` 副本都在
> `packages/topos-desktop/src-tauri/{target,sidecar}/` 底下，**那两处都被 `.gitignore`
> 排除、`git ls-files` 零命中**：是旧打包中间物，下一次 `build-sidecar.mjs` 即覆盖。

- [ ] 5.1 删 `packages/topos-host/plugins/vision/`
- [ ] 5.2 删 `plugin-tools.ts` 里的 `BUNDLED_VISION_ID` 与 `pluginEnvFor` 整条特例
      ——**这是本轮最大的一项安全收益**：密钥不再进任何子进程的环境
- [ ] 5.3 `run-driver.ts` 的 `enabledPluginTools` 不再需要 `vision`
- [ ] 5.4 删 `plugin-vision-e2e.test.ts`，或把它改成新路径的端到端
- [ ] 5.5 **回答那个必须回答的问题**：子进程插件协议留还是不留？
      视觉是它唯一的真实消费者。留 → 另给一个真样板（`topos-image-assist` 的
      「已知口子」里点名的 OCR / 元数据两档正好合适）；不留 → 连 `parseTools`、
      `plugin/tool-call.ts`、`plugin-tools.ts` 一起删干净。
      **两样都不做是最坏的**：一条没人用、没人测、却还在被维护的协议

## 6. 界面

- [x] 6.1 设置 → 模型：每个档案旁边**两枚图标**——眼睛（看图）与 `ImagePlus`（生图），
      共用一个 `PointerAction`（行为必须逐字相同：点当前那个就是取消、宿主没给这条
      能力就不摆入口），但**标记名、当前标记、回调三样都是参数**。
      色跟着工具身份走：看图 rose（`image_describe`）、生图 violet（`image_generate`）
      ——两枚都亮成同一色的话，同时配了两格的档案上会并排出现两枚一样的亮图标
- [x] 6.2 `model.image-gen` / `model.set-image-gen` 两条控制面命令；宿主侧
      `readImageGenId` / `setImageGenModel`，与视觉那两个共用一次 `writePointer`
      （**core 说不成立就当场报错**，不许悄悄写进去）
- [x] 6.3 生成的图在转录里怎么呈现——**上一轮已经做了**（`plugin-vision` 的扩展事件 +
      通用呈现层 L0）。本轮补的是喂它的那一半：在此之前那张卡在真机上永远发不出来，
      因为 `image_generate` 这件工具在两个组合根上都装不出来

## 已知口子（**没解决，别当解决了**）

- **`@topos/plugin-app-theme` 的提示词无条件提到 `image_generate`。**
  `prompts/58-app-theme.md:19` 写着「想要一张现成没有的图，先用 `image_generate` 画一张」，
  而那一节只跟着 `appTheme` 标志走，与生图配没配无关。于是**没配生图的机器上，模型
  仍然被教了一件它手上没有的工具**——正是这一整刀要消灭的形态（那次「十四次调用」）。
  修法是一行：那句话跟着 `imageGen` 标志走，或者整句去掉。本轮**没改**，因为那个包
  当时由另一位交付且明确不许动。`topos-host/test/vision-wire.test.ts` 里那条
  `not.toContain('image_generate')` 因此**没有写进用例**，理由就记在它旁边。
- **端点形状那张表会过期。** `CHAT_IMAGE_FAMILIES` 今天只有 `^gemini` 一条；新出一个
  在 chat 里出图的模型族，在有人往表里加一行之前会被当成专用端点那一档，第一次生图
  收到一条 404。这是**刻意选的**代价（design 裁决一否掉了探测），且那条 404 里印着
  完整地址，看一眼就知道走错了路。
- **生图的 `size` 在 chat 那一档是并进描述里的**，不是一个真参数——那条路上没有这个
  参数。端点听不听那句话，本端管不着，也不假装管得着。
- **两格都没有速率与花销的闸**（见下条），而生图比看图贵一到两个数量级。
- **生成的图不进资料库。** 用户拍板落点是「写工作区文件、返回路径」，因此它不是
  `artifact`，跨会话找不回来，也不受保留策略管。要收录得由模型自己再调一次
  `artifact_publish`——而提示词里没教它这么做。
- **没有速率与花销的闸。** 生图比看图贵一到两个数量级，而本包对「一轮里连生二十张」
  没有任何约束。`ModelProfile.rpmLimit` 那条闸只在模型传输层上，工具这条路不经过它。
- **`image_describe` 的 8 MiB 上限是本端硬编码的**，与用户配的那个端点的真实上限无关。
  端点上限更小时，仍然要等一次失败的往返才知道。
- **本包不认识「这张图是用户刚上传的」**。模型只能靠 `uploads/` 这个约定目录去猜，
  这与 `topos-image-assist` 落地时的状态相同，本轮没有改善。
