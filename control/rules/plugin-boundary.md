# 插件与平台的边界

**这是唯一真相来源。** 插件是独立的：平台不认识任何一个具体插件，插件也不得反向侵入平台。两个方向都要守，守卫是机检（`@topos/plugin-acceptance`），不靠自觉。**尚未机检、靠评审的**：下面「插件不反向侵入」第 2 条的 `@topos/core` 子路径、第 7、8 条。

> **门禁绿了不等于没越界。** 门禁只能拦住「词」和「路径」，拦不住「这段代码是不是只因为某个插件才存在」。设计与评审时先问这一句（见下「判别方法」）。守卫拦下来的时候，**不许改守卫去放行**——那是在告诉你设计错了。

## 平台与插件各指什么

- **平台**：`@topos/core`、`@topos/host`、`@topos/app`、`@topos/cli`、`topos-desktop`、`@topos/doctor`、`@topos/ui`，以及四个插件基础设施包（`plugin-contract` / `plugin-runtime` / `plugin-node-api` / `plugin-ui-api`）。门禁里这张名单是 `PLATFORM_PACKAGES`（`test/package/support/workspace.ts`）。
- **插件**：所有 `package.json` 里带 `toposPlugin` manifest 的包——业务插件、连接器、消息通道一视同仁。**以 manifest 为准，不按包名前缀猜，不读迁移台账**。新插件进仓的那一刻起，所有门禁就覆盖它，不需要有人记得去登记。

## 一、平台不含插件知识

平台的 src、test、注释、CSS、md、gallery、配置里，不得出现：

1. **插件标识**：包名、能力键、工具 / control / surface / 事件 id、存储键前缀。
2. **插件的显示名与领域词**：manifest 里的 `capability.title`、界面 / 工具 / 模型槽的标题、`internalTerms`、品牌图标 id（`claude`、`codex` 一类）。
3. **同义改写**：把插件概念换个说法写进平台（「记忆」改成「持久背景」、「产物」改成「交付面」）指的仍是同一批插件概念，算同一种越界。
4. **按插件分支**：`if (pluginId === …)`、CSS 里 `[data-provider='…']` 这类特判、按插件名取图标 / 文案的表。
5. **注释与测试名里的点名**：注释同样算（用户裁决）。describe / it 的名字、夹具里的标题同样算。

怎么写才对：**写机制，不写清单**。「各类注入式拦截器」「各类派生运行」，而不是把它们对应的插件一个个列出来；夹具一律用「示例插件甲 / 乙」，工具用「示例工具甲 / 乙」。

## 二、插件不反向侵入

插件的 src、test、包根配置里，不得：

1. **读平台内部**：按路径字面量伸进平台包（`../topos-core/src/…`、`topos-ui/src`、`topos-doctor`……），或引用仓库级目录（`../../tools`、`openspec`、`rules`、`distribution`）。允许的只有两种既定写法：配置文件里把**已声明的依赖**别名到它的 `src`（及 tsconfig 工程引用、覆盖率排除项），以及构建链共享脚本（vite 配置、`package.json` 的 `scripts`）。
2. **依赖宿主包**：`@topos/app|host|cli|desktop` 不得出现在 `package.json` 与代码里；`@topos/core` 只许走 `exports` 里列出的入口。
3. **深引用界面包内部**：不得 `@topos/ui/(features|platform|app)/…`。公开面是 `@topos/plugin-ui-api` 与 `@topos/ui` 的 `shared` / `surface` / `agent` / `rpc`。
4. **自拼平台存储布局**：不得写 `users/<uid>`、`workspaces/<id>`、`sessions-v2`，不得 `join(home, '<名字>')` 直接在家目录根下占目录，不得 `docs.list('users')` 一类跨用户枚举，不得以 `.topos-…` 在家目录根下放隐藏目录。用户级、工作区级的数据只经 `userDataDocKey` / `dataDir` / 作用域句柄取得。
5. **直写别的插件的键空间**：同一个 `userDataDocKey(uid, 'x', …)` / `.dataDir('x')` 命名空间只能有一个插件占用。
6. **绕过声明去调别的插件**：插件间调用必须把对方写进 `package.json` 依赖（`import` 的）与 manifest `capability.dependencies`（`peers.call` 的），并走 `peers`。可选依赖缺席时要能降级。
7. **自 `new` 接缝实现**：接缝只由组合根具体化。
8. **跨用户**：插件的用户级数据只作用于当前用户。

## 判别方法

只问一句：

> **这个词 / 这段代码，在没装这个插件的时候还成立吗？**

- 成立（「选择流程」「凭记忆改写」「整个客户端的外观」）——它是通用词，按下面「通用词」处理。
- 不成立（它指的就是那个插件的能力）——不许出现在平台里。要么改措辞，要么这件事其实该由插件通过 manifest 声明出来。
- 反方向同理：这段插件代码，**换一个宿主（比如没有桌面端）还成立吗**？依赖了平台的内部目录或布局就不成立。

## 正确出口

需要让平台「知道」插件的某个事实时，走声明，不走硬编码：

| 要表达的事                                     | 出口                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| 插件有哪些工具 / 界面 / 控制面 / 事件 / 拦截器 | manifest `declares.*`，平台只读声明                                      |
| 插件内部的叫法，别端给用户                     | `declares.internalTerms`（`protocol >= 1.8`），平台经提示词变量带出      |
| 品牌图标                                       | `declares.brandIcons`，图标随插件走，平台不认品牌                        |
| 插件的数据放哪                                 | `declares.storage[].dataDir` + `dataDir` / `userDataDocKey` / 作用域句柄 |
| 访问工作区文件                                 | 宿主提供的工作区端口，不自己拼路径                                       |
| 调用另一个插件                                 | 声明依赖 + `peers.call`，缺席降级                                        |
| 给模型的提示                                   | 插件自己贡献的提示词节，不写进平台提示词                                 |
| 平台需要一个新能力                             | **平台中性原语**：领域无关、至少两个消费者、没装任何插件也成立           |

插件的需求不得为了「方便」去改平台包；先证明这个口子确有多个消费者或本就是平台概念。

## 平台通用词

下面这些词在平台里是通用词，不计越界：

- **用户已裁定**：产物、视觉、主题包、连接器。
- **登记在案**：`test/package/support/neutral-vocabulary-generic.ts` 里的 `GENERIC_TERMS`（外观、任务列表、流程、记忆、团队、智能体、授权范围、模型家族名等），每条都写了理由。

加一条通用词要论证「没装对应插件它依然成立」，而不是「门禁红了」。

## 例外怎么申请

所有放行都是**显式的表**，写在验收包里，**每一条都写理由、每一条都必须仍然命中**：

- 中性词：`GENERIC_TERMS`（通用词）与 `neutral-vocabulary-debt.json`（存量，按词按文件）。
- 存储布局：`support/layout-debt.ts`。
- 路径、深引用、命名空间：`support/boundary-debt.ts`。
- 存储布局的「旧布局迁移」：见下节，不走存量表，走命名与结构约束。
- 稳定标识：`platform-plugin-ownership.test.ts` 的 `GENERIC_WORD_EXEMPTIONS` / `GENERIC_WORDS_ANYWHERE`。

规矩：

1. **只许缩短，不许增长。** 新增一条存量要在 PR 里说明为什么现在改不掉、缺平台的哪个原语。
2. **不再命中就删**：文件改了、词没了，这一条就是失效项，门禁会红——留着它，以后有人在同一路径写下同一个词会被静默放行。
3. **不许放宽判据**来让门禁变绿；也不许把词换个门禁认不出的拼法（那是藏匿）。

## 旧布局迁移怎么申请（用户裁决 2026-10-17）

插件要把用户留在旧位置的数据搬到 `dataDir` / `userDataDocKey` / 作用域句柄时，需要读旧布局（`users` / `workspaces` / `sessions-v2` 字面量、对家目录根的旧路径拼接）。这是 `plugin-no-platform-layout` 唯一的显式放行类别，**申请方式就是照下面四条写，不改门禁、不登记存量表**：

1. **命名**：把读旧布局的代码单独放进插件 `src` 下文件名匹配 `*legacy-migration*.ts` 的模块（例如 `src/node/user-data-legacy-migration.ts`）。只有这类文件免于布局判据；别的文件里出现旧布局字面量照旧判红，用 `layout.root` 或任意变量名拼 `users` / `workspaces` / `sessions-v2` 同样判红（判据看字面量，不看根叫什么）。
2. **头注释**：模块开头的块注释必须写明迁移的「来源」（旧位置）与「目标」（新落点）。
3. **入口与引用**：同包必须有迁移入口，**限定为 `src/migrate.ts` 或 `src/node/migrate.ts`**（按相对插件包根的完整路径匹配，`src/ui/migrate.ts` 一类不算），且入口确实 import 了该模块（孤儿模块判红）。入口不得 re-export 它（`export * from` / `export { … } from`）。除入口与迁移测试外任何文件不得引用该模块。
4. **测试**：同包 `test/` 下必须有 `<模块名>.test.ts`，引用该模块，且至少有一条 `it(` / `test(` 含 `expect`（空壳测试判红）。

四条缺任何一条，门禁红。迁移完成、不再需要读旧布局时，删掉这个模块即可。

## 测试归属

- **跨包的归属断言放 `@topos/plugin-acceptance`**。vitest 按包跑，平台测试读不了插件 manifest；而「平台里不许出现某个插件词」的**反向守卫词表本身就是插件知识**，不能住在平台测试树里。
- **平台测试用中性夹具**（「示例插件甲 / 乙」「示例工具甲 / 乙」），对「任意插件」的保证在平台侧测，不借用真插件。平台测试树不得 import 任何带 manifest 的包（`platform-test-tree-isolation`）。
- 插件只测自己的行为与样式，不读平台包的文件。

## 门禁一览

下表只列核心门禁，不穷举；全集见 `packages/topos-plugin-acceptance/test/package/`。

| 门禁（`packages/topos-plugin-acceptance/test/package/`） | 守什么                                                                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `platform-plugin-ownership`                              | 平台包不复制任何插件的 manifest 稳定标识（按 manifest 枚举，不读台账）                                                    |
| `platform-neutral-vocabulary`                            | 平台包不含插件显示名、领域词、品牌词与登记的同义改写词（含注释、CSS、md）                                                 |
| `plugin-no-platform-path`                                | 插件不按路径伸进 core / app / host / cli / desktop，不依赖宿主包                                                          |
| `plugin-cross-package-boundary`                          | 插件间引用必须声明；不伸进 `topos-ui` / `topos-doctor` / 其他插件 / 仓库级目录；不深引用 `@topos/ui` 内部；命名空间不重叠 |
| `plugin-no-platform-layout`                              | 插件不自拼 `users` / `workspaces` / `sessions-v2` / 家目录根路径；`*legacy-migration*.ts` 是唯一放行类，受四条约束        |
| `bundled-manifest-contract`                              | 清单可解析；`protocol >= 1.8` 的插件必须声明 `internalTerms`（可为空）                                                    |
| `platform-test-tree-isolation`                           | 平台测试树不依赖官方插件                                                                                                  |

## 审查清单

评审任何涉及插件或平台的改动，逐条过：

1. 平台侧新增的每个名词，没装对应插件时还成立吗？
2. 注释、测试名、夹具标题、gallery、PRODUCT / README 里有没有点名插件或其同义说法？
3. 这段平台代码是不是**只因为某个插件才存在**？是的话它该住在插件包里。
4. 插件有没有按路径、按布局、按键空间摸平台或别的插件？
5. 新增的豁免是否写了理由、是否仍命中、是否只是在放宽判据？
