# 交接

> 写给下一次会话。**全部未提交**，分支 `feat/agent-ux`，HEAD 是 `6098ac1`。
>
> 起手先跑一遍下面「怎么验」那一节，别信这份文档里的任何断言——它写于交接那一刻。

## 一、先读这三条，否则会重复踩

1. **这棵工作树里还有另一个 agent 在干活。** 它在改 `packages/topos-app/` 的资产编辑与
   mention 渲染那一线，未跟踪的新文件有 `MentionText.tsx`、`AssetPreview.tsx`、
   `AssetSourceEditor.tsx`、`asset-preview.*`、`asset-source-editor.module.css`，
   以及 `test/asset-preview.test.ts`、`test/markdown-mentions.test.tsx`。
   **别碰它们**，`pnpm lint` / `pnpm typecheck` 现在的红也来自那几个文件（见第四节）。

2. **改了 core 或 host，桌面端要走三跳才生效**：
   `src → dist（pnpm build）→ src-tauri/sidecar/（stageSidecar）→ 应用起的那一份`。
   `tauri dev` 的 `beforeDevCommand` 现在会自动走完这三跳（`ensure-app-dev.mjs`），
   但**手工验证时必须自己补**：

   ```
   pnpm --filter @topos/core --filter @topos/host build
   node -e "import('./packages/topos-desktop/scripts/build-sidecar.mjs').then(m=>m.stageSidecar())"
   ```

   用户连着三次报「还是选不到团队」，三次的根因分别是这条链上的三跳，一次一跳。

3. **`git stash` 在这棵树上是危险动作。** 工作树里有一条别人的
   `lint-staged automatic backup` stash。我用 `git stash push -- <路径>` 做对照时，
   其中一个路径是未跟踪文件 → pathspec 报错 → **stash 根本没建成** → 随后那句
   `git stash pop` 去弹了别人那一条（因冲突中止、原样留着，没有损失）。
   要做「撤掉我的改动跑一遍」这种对照，用 `cp` 备份 + `git checkout -- <file>` + `cp` 还原。

## 二、这一轮做完了什么（都有变异检验，除非注明）

用户最初报了 9 条实测问题，第 8 条（429）他说暂不考虑。其余全部落地，外加沿途挖出的若干条。

### 用户原始清单

| #   | 问题                               | 根因与处置                                                                                                                                                                                                                                                                                                              |
| --- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 派子代理时模型空转推理             | `prompts/34-subagent.md` 写着一条模型执行不了的并发约束（`subagent_start` 根本没有 `parentId`，容器由工具自己建）。删掉改写。                                                                                                                                                                                           |
| 2   | 界面渲染 id 不渲染名称、状态不翻译 | `tool-input.ts` 的摘要直接把入参摆进标题栏。改成按标识回查转录里的标题 / 专家名，状态过 `processState`；查不到退回标识。                                                                                                                                                                                                |
| 3   | powershell 因 native module 缺失   | 真相比报的更难看：**连 koffi 本体都从没进过包**。`build-sidecar.mjs` 从 `topos-core` 解析 koffi，而它是受限令牌启动器的依赖，pnpm 严格布局下必然失败，而 `optionalPackageDir` 对失败是静默返回 `undefined`。改成沿依赖链逐环解析，补上 `@koromix/koffi-<平台>-<架构>`（按**目标三元组**选），交叉打包缺原生包时当场抛。 |
| 4   | 思考过程用英文                     | `prompts/90-language.md` 只约束「回答」，reasoning 通道没人管。                                                                                                                                                                                                                                                         |
| 5   | 任务列表永远转圈                   | `subagents` 容器项建成 `pending` 且**全仓没有任何东西收尾它**。加 `closeSubagentContainer`，接在 `onSettled` 上；`ensureContainer` 相应地在容器已终态时 `reopen`。                                                                                                                                                      |
| 6   | 派不出专家团队                     | 见第三节，做了两刀。                                                                                                                                                                                                                                                                                                    |
| 7   | 渲染乱 + 上一轮莫名结束            | 两个独立根因，见下。                                                                                                                                                                                                                                                                                                    |
| 9   | 产物串                             | `artifact/collect.ts` 的「这份内容收过没有」多问了一句"是不是我这个会话收的"，而 `out/` 是**工作区级**目录。于是第二个会话一轮结束就把上个会话留在 `out/` 的每个文件当新产物重发。删掉会话判据。                                                                                                                        |

**第 7 条的两半**（另一路 agent 在帧流上坐实的，不是推测）：

- **渲染乱**：`transcript-model.ts` 的 `appendDelta` 把「这一段落在哪」理解成「转录里的
  **最后一行**」，而协议的不变式是「同一通道任一时刻至多一个未结束的文本段」——约束的是
  **通道**。真实帧流里 `tool.pending` 会夹在思考增量之间，思考与正文也会逐条交替
  （端点在同一条 SSE delta 里同时给 `content` 与 `reasoning_content` 时）。
  改成往回找该通道最后一段，**并以用户消息为墙**（不设墙的话会跨轮拼接，`turn-scope` 三条当场红）。
- **莫名结束**：三处缺口——留痕丢了 `cursor.reason`；`run.finished` 对中止只给一个状态词，
  「谁掐的」在中止信号的 `reason` 里而循环从没读过；界面对 `interrupted` 一律静默。
  协议次版本 12 → 13 加 `interruptedBy`；三条中止路径各给各的原因；界面按它分流
  （用户按停照旧静默，其余都说出口，**不知道是谁掐的也说出口**）。

### 沿途挖出并修掉的（不在原清单里）

- **子代理并发收尾会丢报告**：`settleEntry` 一进门就把自己从「在飞」名单划掉，而结局登记在
  几个 `await` 之后。两个同一拍回来时，等待方一看名单空了压根不进等待循环就返回。
  把 `running.delete` 挪进 `finally`、排在唤醒之前；重入由 `entry.settled` 挡。
- **`tauri dev` 让宿主悄悄跑旧代码**：见第一节第 2 条。
- **门禁时红时绿**：`@topos/app` 的默认 `testTimeout` 5000ms 对这一档太紧（用例渲染整个
  `App` 并逐字敲键盘，六包并行下最慢一条 4.9s）。抬到 20s 并写清理由。
- **`Invalid URL`**：`requireConfig` 只挡空串，挡不住"非空但解析不了"。传输层与保存表单
  两处都补了判定（出路不同：一处拒绝装配、一处禁用保存按钮）。
- **host / cli 的用例读的是 core 的 `dist` 不是 `src`**：在 core 的 `src` 改坏一处，
  host 315 条全绿。两个包的 vitest 配置都指到 `src`（**子路径必须排在裸包名前面**），
  各补一条结构审计。复现验证：改坏会话标识判据，cli 配别名前 0 红、配后 73 红。
- **工作区默认没落进 reducer**：`state.workspaceId` 在用户点过之前是空串，而启动路径算出的
  结论只灌进 `live.openedWorkspaceId`——两份真相分家。这是「选不到团队」第三跳的根因。
  改成一打开就落进 reducer，并删掉那处一次性回落。

### 交接之后又修掉的

- **沙箱根不在盘上，于是第一条命令必然杀掉整轮**（用户报「发起团队后报错」，与团队无关）。
  现场是他真实的会话日志：`Bash` → 「进程未能启动：spawn /usr/bin/env ENOENT」，
  `Glob` → 「查找进程未能启动：spawn /usr/bin/find ENOENT」，而这两个文件都好好在原地。
  真相是 `<ws>/files/` 这个目录不存在——它是**子进程的 cwd**，Node 在 cwd 不存在时报
  `ENOENT` 且把 `error.path` 指向可执行文件，于是错误信息在骗人。`launch-failed` →
  `never-ran` → 终止整轮，用户看见的是「刚说一句话就整轮停了」。
  命令行两处早就补了这句 mkdir（`runtime.ts` / `repl-session.ts`，都在**开跑之前**），
  桌面宿主只在 `createWorkspace` 补了一次，而每次启动走的是 `workspaceOf`——那条路不碰盘。
  修在 `sandbox-root.ts`：新建时 `ensureSandboxRoot`（建不出来就是没建成，照抛），
  打开时 `restoreSandboxRoot`（**机会性补齐，失败不阻断打开**——`listWorkspaces` 是挨个
  打开的，让它抛会让一个坏掉的工作空间把所有工作空间一起从界面上抹掉，那比不补更糟）。
  变异检验：目标换成 `scope.dir` 杀 5 条；去掉那个 `.catch` 杀 1 条（正是连坐那条）。

## 三、团队这条线的状态

`proposal.md` / `design.md` / `tasks.md` 三份文档在同目录。`tasks.md` 的 48 条**全部勾完**。

- **第一刀（入口）**：会话级团队（`TOPOS_TEAM` 降为初始值）、`team.select` / `team.current` /
  `team.list`（分开报工作区自己的与包自带的）、`+` 号与 `/` 两个入口、页脚常驻的团队一格、
  `team_start` / `team_create`、`work_create` 暴露 `parallelChildren`、提示词节 `33-team-admin.md`。
- **第二刀（执行）**：`work/executors.ts`（assignee → 执行体注册表）、
  `composition/work-dispatch.ts`（派发挂点，包在 `WorkStore.apply` 外面）、
  `composition/member.ts`（成员执行体）、`work/settle.ts`（结局写回工作项）、
  `protocol/member.ts`（三个事件）、宿主接线（`work-executors.ts` + `work-runtime.ts`）、
  TeamBoard 分开画子代理与成员。

**端到端已验**：`packages/topos-host/test/work-executors-wire.test.ts` 钉住
「推进到进行中 → 成员跑完 → 那条项进终态 → 结论上黑板（`by`=成员名、`topic`=工作项标识）」。

P7 那条「专家团：配置，不是临时组队」的裁决**没被推翻**：`team_create` 写的是一份落盘的、
可 diff 可审计的 `TEAM.md`，产出 `TeamConfig` 的入口仍然只有 `parseTeamConfig(text)`。
`test/team/parse.test.ts` 三条审计原样通过；被换掉的只有 `node-team-source` 那条
「只读、没有写入口」，换成「写入口写的是文本」。

## 四、当前门禁状态（交接那一刻）

```
pnpm test        退出码 0    core 3041 / host 322 / cli 893 / desktop 27 / app 699
pnpm typecheck   退出码 2    ← 两条都在另一个 agent 的文件上
pnpm lint        退出码 1    ← 一条在另一个 agent 的文件上
```

红的三条，**都不是这一轮的改动**：

- `packages/topos-app/src/AssetEditor.tsx` — `SegmentedOptions` 的 readonly 类型
- `packages/topos-app/src/MarkdownBody.tsx` — `Components` 类型不匹配
- `packages/topos-app/src/MentionText.tsx` — `_node` 未使用

我碰过的所有文件 `eslint` 干净。**接手时先重跑一遍**：那位可能已经修完了。

## 五、还没做的

1. **用户第 8 条（429）**——他说暂不考虑。重试其实是接上的（`model/client.ts` → `model/retry.ts`，
   429 走指数退避 + 尊重 `Retry-After`，上限 5 次）；真要查需要他的原始报错与端点。

2. **`@topos/app` 的用例每条都拉起整个 `App`**。超时抬到 20s 让门禁稳住了，**没治本**——
   真正的问题是这些用例的粒度。

3. **原子写的变异杀不死**。`writeFile` 截断覆写与「临时文件 + fsync + rename」在单测里
   可见结果完全相同（原子性只在掉电时可观测）。只能靠 `test/store/atomic-write-single-source.test.ts`
   的结构审计挡住"有人另写一份"，挡不住"有人把 `atomic-write.ts` 本身改错"。

4. **「上一轮莫名结束」只补了可观测性，没有定位到那 5 个轮次的具体成因**。
   用户日志里 5 个轮次以 `stopped，1 步` 收场且没有 `assistant.message`。现在留痕会带上原因、
   `run.finished` 会带上 `interruptedBy` —— **要他复现一次新的**，然后读
   `~/.topos/users/local/workspaces/<ws>/sessions/<id>/events-*.jsonl` 里那条轮次留痕。

5. **本仓没有 CI**。所有门禁都是本地钩子，一个 `--no-verify` 就能绕过。这是 CLAUDE.md
   记着的既有欠账，本轮没动。

## 六、怎么验（起手就跑）

```bash
cd /Users/zhaoxu/Documents/topos
pnpm --filter @topos/core --filter @topos/host build          # host/cli 用例现在读 src，但桌面端读 dist
node -e "import('./packages/topos-desktop/scripts/build-sidecar.mjs').then(m=>m.stageSidecar())"
pnpm typecheck && pnpm lint && pnpm test
```

真机验团队（用户报的那条）：**重启应用** → `+` → 团队 → 应看到
「不带团队 / bug-hunt / research-brief / review-board」。看不到就先跑：

```bash
node -e "
import('./packages/topos-desktop/src-tauri/sidecar/dist/control.js').then(async ({dispatchControl}) => {
  const {ToposHost} = await import('./packages/topos-desktop/src-tauri/sidecar/dist/host.js');
  const os=await import('node:os'), fs=await import('node:fs/promises'), path=await import('node:path');
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'probe-'));
  const host=new ToposHost({home,homedir:home,env:{}});
  await host.createWorkspace('w1','w1'); host.selectWorkspace('w1');
  console.log(JSON.stringify(await dispatchControl(host,{jsonrpc:'2.0',id:1,method:'team.list',params:{workspaceId:'w1'}})));
  host.dispose(); await fs.rm(home,{recursive:true,force:true});
});"
```

回的 `builtin` 是空的 → 铺包旧了（回第一节第 2 条）。`builtin` 有三个而界面仍然空 →
问题在应用侧，看它发出去的 `workspaceId`（那正是第三跳的根因）。

## 七、规矩提醒（这一轮反复用到）

- **变异检验是标准动作**，杀不死要如实说，且正确反应是**把断言挪到有区分力的那一层**，
  不是放宽它。这一轮至少四次靠它发现"用例在'本来就没配'时也全绿"：
  `memberAgentConfig` 里两句多余的 `undefined`（删了）、成员那两条禁令（补了真配置）、
  保存按钮的地址判定（补了坏地址场景）、色调/图标（挪到纯函数层）。
- **禁止固定墙钟 sleep**。这一轮两处踩到竞态，都改成条件轮询：成员是异步跑的（团长那一轮
  落回 idle 时它才刚起来）、中止走 `Promise.race`（`runAgentLoop` 会在留痕写完之前返回）。
- **Wire 未完成不算完成**。这一轮新造了三个「有实现、有用例、零调用者」，全部接完并有
  端到端用例；`createJobManager` 那笔两个阶段前的旧账也一并还了。
