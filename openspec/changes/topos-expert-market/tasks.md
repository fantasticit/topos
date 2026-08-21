# 任务与已知口子

## 已落地

- [x] **0** 提示词层可覆盖 id 白名单（`prompt/override.ts`，今天只放 `persona`）
- [x] **1** `PromptDirectory.origin` 改成必填，漏标即装配失败
- [x] **2** `registers` 加 `experts` / `ui` 两档 + 接上注册面 + 两个组合根叠进 `overlaySource`
- [x] **3** agent 定义带正文（`expert/agent-file.ts`，闭集六键、产出三样）
- [x] **4** 主 agent / subagent 按**三处点名**分派（`agents` 字段不参与）
- [x] **5** 自带技能 `<插件id>/<技能名>` 命名空间 + 只认 `skills[]` 声明
- [x] **6** 专家展示面 schema（`displayName` / `profession` / `displayDescription` / `tags` / `quickPrompts` / `category`）
- [x] **7** 专家团成员展示面
- [x] **—** 一次资源请求只摘要被请求的那个包（17× → 1×）
- [x] **—** 预制专家换成 workbuddy 那套角色（8 位能力专家 + 3 个团）

## 未做

- [ ] **8 召唤**——**这是整条链上唯一还缺的那一步，而缺了它下面一整批东西是死的**
- [ ] **9** 目录页（卡片 / 分类 / 详情弹窗）
- [ ] **D3** 头像的宿主文件服务凭据（内置专家走纯 SVG 就用不到，等真有第三方专家插件）

## 已知口子

### ① 覆盖机制与自带技能今天**产线零调用者**——缺的是「召唤」那个动作

独立评审逐条 `grep` 确认，这几个符号今天没有任何产线路径走到：

| 符号                            | 处境                                                                                                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AgentConfig.promptOverrides`   | **零产线写入方**。`grep -rn "promptOverrides:" packages/*/src` 为空                                                                                                                         |
| `AgentConfig.expert.definition` | 全仓只有两处设 `expert`（`plugin-subagent/child.ts`、`plugin-team/member.ts`），两处都只填 `toolNames`                                                                                      |
| `roster.persona`                | `loadExpertRoster` 算得出来，**零消费者**                                                                                                                                                   |
| `skillsFollowingSummon`         | 它按 `namespace === summoned` 过滤，而 `summoned` 来自 `readSessionTeam`（**团队名**），`namespace` 是**插件包 id**——两个不同的名字空间，那个 filter 永远为空，函数恒走早返回、原样吐回入参 |

**链条断在最上游：全仓没有「召唤」这个动作**（`grep -rni "summon" packages/*/src` 只命中注释）。

也就是说「自带技能跟着主人走」这条**在产线上一次都不会发生**。机制、判据、闸门都立住了，供给方没接。

**这不是本轮的失职**（第 8 步本来就没排进这一批），但**必须写在这里**——否则下一个人会以为它在跑。

### ② `@topos/cli` 上专家包不生效

`topos-cli/src/commands/runtime.ts` 只交出 `registry.expertSources`（插件自己 `addExpertSource` 的那条），**没有 `collectExpertPackages`**；桌面那边两条都收。

CLAUDE.md 说「两个组合根装的东西本来就不一样，这不是缺陷」——但**同一批改动里刚刚为「命令行与桌面必须给同一个答案」专门造了一个共享模块**（`node/writable-roots.ts`）并写了三段理由。同一批里对同一类问题两个相反的处置，**至少要有一句话说清为什么这次不一样**。今天没有那句话。

### ③ `plugin-team/assets/teams/` 没有领域无关跳闸用例

`DOMAIN_WORDS` 那张表在四处（core 三处、plugin-skill 一处），**`plugin-team` 没有**。这一批往它的 `assets/teams/` 里新写了三份 TEAM.md，一份都没过闸。

### ④ core 的「领域无关」被拉紧了一格，而机检拦不住

旧的八位是**过程动词**（调研 / 拆解 / 审阅 / 实现）——任何领域都有这四个动作。新的八位有三位是**软件职业**（架构师 / 开发工程师 / 交付总监），`engineer.json` 的描述逐字是本仓的 TDD 规则，`category` 直接叫「工程」。

`DOMAIN_WORDS` 过得去，只是因为那张表从头到尾针对的是宿主的幻灯片业务（`ppt` / `slide` / `母版`），**它从来没问过「这份资产偏向某个行业吗」**。

CLAUDE.md 写着「领域无关，有三条跳闸用例守着」——守着的是一个具体域，不是这条性质。两条出路，**都要有人决定**：把裁决写下来（「core 的预制资产接受偏向软件开发，理由是 X」），或者把这批角色挪到一个插件包里。

### ⑤ `model/cache.ts` 被 git 当二进制，脱离评审

文件里有两个真 NUL（`join('\0')` 写法），于是 `git show` / `git diff` 对它**一个字都不显示**——任何 reviewer 都看不见它的改动。本轮 `3361671` 改过它（10333→10986 字节），评审是 `tr -d '\000'` 之后手工比出来的。

修法：改 `join('�')` 转义写法，或加 `.gitattributes: *.ts diff`。**不修的话这个文件永远脱离评审。**

### ⑥ `.svg` 不过 `registers.ui` 那道闸

`plugin-assets.ts` 的 `CONTENT_TYPES` 里 `.svg` 走 `image/svg+xml`，不受 ui 闸管（图片那条路要活着）。SVG 内嵌 `<script>` 在同源 iframe / 直接导航下会执行。

**今天不可达**（`pluginAssetUrl` 全仓只有一个消费者，只探固定的 `ui/index.js`），但头像那条路一旦接上，**接的方式必须是 `<img>` / `background-image`，不能是 iframe / object**。

### ⑦ 预制专家没有 agent 正文，`displayName` 此刻没有所指

`agent-file.ts` 落地了，但内置资产接不上它（那要第 8 步）。所以 8 位仍然只有配置、没有人格正文，卡片上那个人名只是一行字。

### ⑧ 成员的人格正文没有传给子代理

`plugin-subagent` 的 `childAgentConfig` 不接 `expert.definition`，一个成员被派出去时用的仍是宿主的 persona，而不是它自己 md 里的正文。

### ⑨ 专家包仍必须是内核插件

`package.json` + `toposKernel` + 一个 `entry`。`third/` 那种纯数据包装不进来。这是**刻意的**：主 agent 的正文会替换 persona、自带技能会进 `system.prompt` 事件，那些字节必须过同一本授信账。代价是专家包作者得放一个空的 `index.mjs`。
