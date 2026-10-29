---
inclusion: always
---

# 代码规范和开发标准

本文档定义了项目的全局开发规范，所有代码修改和新增功能都必须遵循这些规则。

## 1. 文件命名规范

### 规则

所有文件命名必须使用 **kebab-case**（小写字母，单词之间用连字符 `-` 分隔）。

### 适用范围

- ✅ 前端代码文件
- ✅ 后端代码文件
- ✅ 测试文件
- ✅ 配置文件
- ✅ 文档文件

### 正确示例

```
✅ op-executor.service.ts
✅ metrics.controller.ts
✅ realtime-integration.ts
✅ op-queue.test.ts
✅ user-history.service.spec.ts
✅ coding-standards.md
```

### 错误示例

```
❌ OpExecutor.service.ts (PascalCase)
❌ metricsController.ts (camelCase)
❌ RealtimeIntegration.ts (PascalCase)
❌ OpQueue.test.ts (PascalCase)
❌ UserHistory.service.spec.ts (PascalCase)
❌ CodingStandards.md (PascalCase)
```

### 特殊情况

- 类型定义文件：`op-types.ts`（不是 `OpTypes.ts`）
- **React 组件文件**：使用 **PascalCase**，如 `GridCanvas.tsx`、`AddColumnForm.tsx`（这是 React 社区约定，是对一般 kebab-case 规则的例外）
- 配置文件：`vitest.config.ts`（不是 `VitestConfig.ts`）

### 迁移策略

对于现有的不符合规范的文件：

1. 新文件必须遵循规范
2. 修改现有文件时，建议同时重命名（使用 `git mv` 并更新所有 import 引用）

## 1.5. 函数圈复杂度与单函数行数（强制）

以下约束适用于**业务与库代码**（`*.ts` / `*.tsx` 中的实现）。其它仓库若复用本规范，应通过 ESLint 同步这两条，以便人审与机审一致。

### 规则 1.5.1：圈复杂度（Cyclomatic Complexity）

- **每个函数 / 方法的圈复杂度限制如下**：
  - **`.ts` 文件**：不得大于 20
  - **`.tsx` 文件（React 组件）**：不得大于 30
- 与 ESLint 规则 `complexity` 对齐。
- React 组件文件（`.tsx`）通常包含大量 JSX 条件渲染（`&&`、`||`、三元运算符等），这些会增加圈复杂度，因此给予更宽松的限制（30）。
- 超过阈值时，应通过提取私有函数、早返回、表驱动分支等方式拆分，**不得**为过关而关闭规则或随意降级类型。

### 规则 1.5.2：单函数有效代码行数

- **单个函数在去除注释、去除仅含空白字符的行之后，有效代码行数限制如下**：
  - **`.ts` 文件**：不得超过 100 行
  - **`.tsx` 文件（React 组件）**：不限制行数
- 与 ESLint 规则 `max-lines-per-function` 对齐，配置为：`max: 100`（`.ts`），`.tsx` 文件关闭此规则。
- React 组件文件（`.tsx`）通常包含 JSX 模板、多个 hooks、事件处理函数等，难以用固定行数限制。通过**圈复杂度限制（≤ 30）**来确保单个函数逻辑不会过于复杂。
- 若逻辑确需较长流程，应拆分为多个小函数或独立模块，保持单函数可读、可测。

### 规则 1.5.3：单文件有效代码行数（避免 god file，强制）

- **单个文件在去除注释、去除仅含空白字符的行之后，有效代码行数不得超过 500 行**（`.ts` 与 `.tsx` 同标准——巨型 React 组件正是要防的对象）。
- 与 ESLint 规则 `max-lines` 对齐，配置为：`['error', { max: 500, skipBlankLines: true, skipComments: true }]`，位于 `.eslintrc.base.cjs`。
- 一个文件逼近 500 行，通常意味着它承担了过多职责。应**按关注点拆成多个内聚模块**（各自单一职责、清晰接口、可独立理解与测试），必要时保留原文件为入口 `re-export`，保持对外 API 不变。
- **测试文件**关闭本限制（长用例常见，与 `max-lines-per-function` 一致）。
- **存量豁免（ratchet，仅缩不增）**：规则引入时已超阈的文件，在对应包的 `.eslintrc.cjs` `overrides` 里按**具体文件路径**列出并 `'max-lines': 'off'`。这是一份**技术债登记表**，约束是单向的：
  - **只允许缩小**——文件重构到 500 行以内后，**必须删除**其豁免条目；
  - **禁止新增**——任何新文件、任何新增的超阈文件都不得进入该清单，一律受 500 行上限约束；
  - 已有拆分 PR 的存量文件，其豁免条目在文件缩小后即为无害空操作，合并后清理。
- 桶文件（如 `packages/sdk/src/index.ts`，纯 `re-export` 聚合）可长期豁免，但仍应避免在其中写业务逻辑。

### ESLint 与例外

- **backend**、**cli** 包内对 `.ts` 文件的行数限制（≤ 100）和圈复杂度限制（≤ 20）默认开启为 **error**。
- **frontend** 包内：
  - `.ts` 文件：行数限制 ≤ 100，圈复杂度 ≤ 20
  - `.tsx` 文件：关闭行数限制，圈复杂度 ≤ 30
- **测试文件**（`*.test.ts`、`*.test.tsx`、`*.spec.ts` 等）关闭 `max-lines-per-function`（测试用例常故意写长）；**圈复杂度**在测试中默认不单独放宽，仍鼓励保持清晰；若确有需要可在单文件用注释按需关闭并注明原因。
- 其它工程复制本规范时，请复制相同 ESLint 片段或等价配置。

## 1.6. 代码风格（强制，ESLint + Prettier 落地）

以下 11 条由根目录 `eslint.style-rules.cjs` + `.eslintrc.base.cjs` + `.prettierrc` **机器强制**，是唯一来源；提交前由 husky pre-commit 的 lint-staged（`eslint --fix --max-warnings=0` + `prettier --write`）拦截，校验不通过不允许提交。

| #   | 规则          | 要点                                                                           | ESLint                                                        |
| --- | ------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| 1   | 单引号        | 字符串用 `'...'`；插值/换行用模板字符串                                        | `quotes` / Prettier `singleQuote`                             |
| 2   | 空格          | 关键字、运算符、对象花括号内侧按规则留空                                       | `keyword-spacing` `space-infix-ops` `object-curly-spacing` 等 |
| 3   | 花括号        | `if`/`for`/`do`/`while` 体必须 `{ }`，禁止单行省略                             | `curly: ['error','all']`                                      |
| 4   | 模板字符串    | 拼接用 `` `${a}${b}` ``，禁止 `+` 拼串                                         | `prefer-template`                                             |
| 5   | `else if` 链  | 用 `else if`，禁止 `else { if }`；多分支末位用最终 `else` 兜底                 | `no-lonely-if`                                                |
| 6   | 三元          | 禁止嵌套三元；多层分支用 `if`/`else if`                                        | `no-nested-ternary`                                           |
| 7   | `const`/`let` | 禁止 `var`                                                                     | `no-var` `prefer-const`                                       |
| 8   | 显式转换      | `Boolean()`/`Number()`/`String()`，禁止 `!!`/`+str` 等隐式强制                 | `no-implicit-coercion`                                        |
| 9   | 无 `console`  | 业务代码用 Logger；脚本优先 `process.stderr.write`                             | `no-console`（测试/脚本/CLI 关闭）                            |
| 10  | 箭头函数      | 匿名回调优先 `() => {}`，禁止仅为保 `this` 而 `const self = this` + `function` | `prefer-arrow-callback`                                       |
| 11  | 复杂条件      | `&&`/`\|\|` 并列 >2 或谓词 >3 时提取具名函数或 `const` 布尔变量                | 人审（配合 §1.5 复杂度阈值）                                  |

落地结构（唯一来源，不要在别处复制规则）：

- `eslint.style-rules.cjs`：上述风格规则片段（`styleRules` / `quoteRule` / `consoleOff`）
- `.eslintrc.base.cjs`：共享基础配置（含 §1.5 复杂度/行数 + 本节风格 + `.tsx`/测试/脚本 override），各包 `.eslintrc.cjs` 仅 `extends` 它并补 parser/env/插件差异
- `.prettierrc`：格式化（`singleQuote` / `semi` / `printWidth: 100` 等），与上述风格一致
- 提交拦截：`.husky/pre-commit` → `lint-staged`（仅检查暂存文件，`--fix` 自动修可修项，剩余违规阻断提交）

## 1.7. 强制执行层（机器强制 + 上下文 / 人审兜底）

**机器强制的有两类**：ESLint、占位内容校验（禁占位域名 / 邮箱 / 非环回 IP:端口，见 §1.8）。
ESLint 一层涵盖三组规则：代码风格 11 条 + 圈复杂度 / 行数（见 §1.5、§1.6），以及**测试质量规则**
（自定义插件 `eslint-plugin-topos`，见下「测试质量 lint」）；§1.8 的占位内容兼由同插件规则
`topos/no-placeholder-domain` 与脚本 `tools/check-no-placeholder.mjs` 双重落地。共享校验脚本
`tools/verify-files.mjs` 封装这些，各层都调用它或等价命令：

| 层               | 触发                               | 机制                                                                                                                                                                                  | 覆盖                             |
| ---------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Git 提交         | `git commit`                       | `.husky/pre-commit` → `lint-staged`（`eslint --fix` + `prettier --write` + `check-no-placeholder`，仅暂存文件）                                                                       | **所有人，工具无关（最终防线）** |
| Claude Code      | 每次 Edit/Write 后                 | `PostToolUse` hook 跑 `tools/verify-hook.mjs`（从负载取被编辑文件，**仅校验该文件**再委托 `verify-files.mjs`），失败 `exit 2` 把错误回灌给模型                                        | Claude                           |
| Claude Code      | 每次 Bash 执行前                   | `PreToolUse` hook 跑 `tools/guard-git-branch.mjs`，拦截「在 main 上 commit / push」（`ALLOW_MAIN_GIT=1` 放行），`exit 2` 回灌原因                                                     | Claude                           |
| Codex            | 每次 Bash 执行前                   | `.codex/hooks.json` 复用 `guard-git-branch.mjs` 与 `guard-push-review.mjs`                                                                                                            | Codex                            |
| Codex            | 每次 apply_patch / Edit / Write 后 | `.codex/hooks.json` 的 `PostToolUse` 跑 `tools/verify-hook.mjs`                                                                                                                       | Codex                            |
| 回归门禁（本地） | `git push`                         | `.husky/pre-push` 先打印执行计划；Windows 原生环境执行受影响包类型检查（无该脚本则跑包测试）与本次行为用例，不启动 POSIX/WSL 套件；其他平台保留包级契约。漏分类时在任何命令启动前阻断 | 所有人                           |
| 人工             | 随时                               | `pnpm verify`（改动文件）/ `pnpm lint` / `pnpm check:no-placeholder`                                                                                                                  | 所有人                           |

**服务器上只有一层**：`.github/workflows/pr-report-gate.yml` 核对 PR 报告评论与真机附件
（`tools/check-pr-report.mjs`），**不跑上面那张表里的任何一行**——`pre-commit` 与 `pre-push`
仍是本地钩子，绕过它们只要一个 `--no-verify`。受影响测试的回执（`pnpm verify:affected`，
`tools/affected-tests-receipt.mjs`）让 Sumi 评审能引用本机测试结果，但它证明的也只是本机跑过。
这些门禁的强制力仍依赖「没有人绕过本地钩子」这条纪律。**这不是可以默认的假设，是一笔明知的欠账。**

**插件边界门禁（`@topos/plugin-acceptance` 的 `test/package/`）**：平台不含插件知识、插件不反向侵入平台，
两个方向都由这一组用例机检——平台标识与显示名词表从全部 `toposPlugin` manifest 自动抽取、插件路径与存储布局与
插件间引用扫描覆盖全部 manifest 包（含连接器与消息通道）。逐条门禁、通用词白名单、豁免表的写法与「只许缩短、
必须仍命中」的规矩见 `control/rules/plugin-boundary.md`；它们随 `pnpm --filter @topos/plugin-acceptance exec vitest run test/package` 运行。

**变异测试**：本仓库**不跑 Stryker**，用的是**手工变异检验**——改坏一处实现、跑用例、看红了几条、
逐字节还原。它比 Stryker 慢，但能针对性地问「这条断言到底守着什么」，而 Stryker 只给一个分数。
判据不变：**测试有效性看变异分数不看行覆盖率**（见 §3）。落地方式是纪律，不是机器。

**测试质量 lint（机器强制，随 ESLint 落地）**：自定义插件 `tools/eslint-plugin-topos` 把
「禁止垃圾测试」从散文变成机检，对测试文件生效（自带 RuleTester 行为测试 `index.test.cjs`）：

- `no-weak-test`：整条测试的断言**全是弱断言**（`toBeDefined` / `toBeTruthy` / `toBeFalsy`）即报错。当前生效：**两个包全覆盖**。
- `no-presentation-assertion`：断言**表现层**（`toHaveStyle` / `toHaveClass` / `toHaveTextContent`）即报错。当前生效：**两个包全覆盖**。
- 仍靠人审（机检误报率高、刻意不纳入）：断言是否**充分约束业务行为**、只验 `toHaveBeenCalled`（无参）、断言动态计算值的渲染文本。

**机器管不到的部分（靠上下文加载 + 人审）**，**不要误以为「hook 没报错 = 合规」**：

- TDD 流程、新功能必须有测试、测试放 `test/` 子目录、测试 import 用 `@/` 别名。
- **设计不变量**：四层作用域的生命周期、能力接缝只在组合根被具体化、「模型可见即已记录」、
  协议主版本冻结。这些各有跳闸用例守着，但用例本身可以被改松——改松是人的决定，得有人看见。
- **固定墙钟 sleep 不算等待**：测试里 `setTimeout` 只允许当轮询的 tick 或刻意制造交错，
  不允许「睡 N 毫秒然后直接断言」。这条踩过两次，两次都是并行跑才现形。
- **前端主题适配**：组件样式里的颜色必须来自集中 token，禁止未经主题判断的颜色字面量。
  细则见 `frontend-theming.md`。

## 1.8. 禁止占位内容（占位域名 / 邮箱 / 非环回 IP:端口，强制）

正式代码（`packages/topos-core` 与 `packages/topos-cli` 的 `src/` 与 `test/` 下的 `.ts` / `.tsx`，**含注释与字符串字面量**）中，**禁止**出现可能被误读为真实域名或邮箱的占位符，例如：

- 域名：`example.com`、`example.org`、`wa.example.com`、`https://example.com` 等
- 邮箱：`admin@example.com`、`user@foo.com`、`zhangsan@example.com` 等

需要表达「类似域名 / URL / 邮箱」的示例或测试数据时，**必须**使用下列占位形式：

| 语义                                     | 允许写法                                                                                   | 禁止写法（示例）                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 本机地址（仅当示例语义是「连本机服务」） | `127.0.0.1`、`127.0.0.1:8080`、`localhost`、`localhost:3000`、`http://127.0.0.1:8080/path` | —                                                                             |
| 非本机的域名 / 网址 / 端点配置           | 字面量 `ip:port`；可带协议或路径，如 `http://ip:port`、`http://ip:port/api`                | `example.com`、`192.168.1.1:3000`、`10.0.0.1:8080`、`https://foo.example.com` |
| 邮箱                                     | `***@***`（可带前后缀展示大小写，如 `ADMIN@***` → `***@***`，但 `@` 后不得为可解析域名）   | `admin@example.com`、`a@b.com`                                                |

- **非本机**场景下，`ip:port` 是固定占位 token，**不得**写成具体 IP 或具体端口数字（除本机 `127.0.0.1` / `localhost` 外）。
- **注释、文档字符串、UI 示例文案、公式元数据 `result` 字段** 同样遵守，不得例外。
- **测试文件** 与产线代码同一标准；历史 spec / 归档文档中的反例可在修订时逐步替换，新增内容不得再引入 `*.example.*`、`@*.com` 或非公网本机的具体 `x.x.x.x:port` 占位。测试 fixture 需要「像域名 / 邮箱」时，推荐用 IANA 保留测试 TLD `.test`（如 `example.test`、`a@b.test`，不可解析、不被规则命中）或 `***@***`。
- Code review / Agent 自检：对 `example\.(com|org|net)`、`@[a-z0-9.-]+\.(com|org|net)`、非公网本机的 `\d+\.\d+\.\d+\.\d+:\d+` 做 grep，命中须改为上表允许形式。

**为何只拦 `example.*` 与 `@<域名>`（而非所有域名）**：源码里有真实的模型端点域名与文档链接，它们**不带 `@`、且非 `example.*`**，刻意放行以零误报；规则只精确狙击「占位味」最重的三类。

**落地（机器强制，唯一事实源）**：检测正则集中在 `tools/eslint-plugin-topos/placeholder-patterns.cjs`，由两处共用，避免漂移——

- ESLint 规则 `topos/no-placeholder-domain`（扫字符串字面量 / 模板 / JSX 文本 / 注释），随 `pnpm run lint`、lint-staged 的 `eslint --fix`、各端保存 hook 生效；自带 RuleTester 行为测试（`tools/eslint-plugin-topos/index.test.cjs`）。
- 脚本 `tools/check-no-placeholder.mjs`（按行扫源码文本，捕获 `eslint-disable` 绕过场景）：挂 root `pnpm check:no-placeholder`、lint-staged 业务源码 glob、CI 一个 step，并并入统一入口 `tools/verify-files.mjs`。

> 注意：ESLint 行内 `// eslint-disable-next-line topos/no-placeholder-domain` 可压制规则，但 `check-no-placeholder.mjs` 不认该指令——提交 / CI 仍会拦截，不要用 disable 绕过本规则。

## 2. 测试文件规范

### 规则 2.1：测试文件位置

**两个包统一**：测试放 `test/` 子目录，目录结构**镜像** `src/`。

```
packages/topos-core/
  ├── src/work/tree.ts
  └── test/work/tree.test.ts            ✅ 镜像 src/ 的位置
```

镜像而不是就近的理由：`src/` 是要发布的，`test/` 不是（`package.json` 的 `files` 只列 `dist`）。
两者混在一起时，「哪些文件会进包」这个问题就得逐个文件去看。

### 测试文件的 import 规范

测试文件在 `test/` 子目录中，import 被测模块时**必须使用 `@/` 别名**，不要使用相对路径：

```typescript
// ✅ 正确：使用 @/ 别名（路径与文件位置无关）
import { applyWorkOperation } from '@/work/tree';
import { createMemoryStore } from '@/memory/store';

// ❌ 错误：使用相对路径（文件移动后会断）
import { applyWorkOperation } from '../../src/work/tree';
```

### 错误示例

```
❌ 测试与源文件平级
packages/topos-core/src/work/
  ├── tree.ts
  └── tree.test.ts                     ❌ 应放在 test/work/tree.test.ts

❌ 单独的 __tests__ 目录
packages/topos-core/src/work/__tests__/
  └── tree.spec.ts                     ❌ 统一用 test/ 镜像目录 + *.test.ts

❌ 测试用相对路径 import
packages/topos-core/test/work/tree.test.ts
  import { applyWorkOperation } from '../../src/work/tree'   ❌ 应使用 @/work/tree
```

### 规则 2.2：新功能必须有测试

任何新增功能文件都必须有对应测试。**创建 / 实现时机、Red → Green → Refactor → Wire 流程见 `tdd-workflow.md`**，本节只规定测试的命名、框架与位置，不重复 TDD 流程。

### 测试文件命名规范

- **所有测试**：统一使用 `*.test.ts` 或 `*.test.tsx`（使用 Vitest）
  - 运行时示例：`tree.test.ts`
  - 命令行渲染示例：`repl-app.test.tsx`

### 测试框架规范

- **统一使用 Vitest**：前后端、共享代码都使用 Vitest 作为测试框架
- **原因**：
  - 统一的测试体验和 API
  - 更快的测试执行速度
  - 更好的 TypeScript 支持
  - 与 Vite 生态系统集成
- **迁移策略**：
  - 新测试文件必须使用 Vitest（`*.test.ts`）
  - 现有 Jest 测试（`*.spec.ts`）逐步迁移到 Vitest
  - 迁移时重命名：`*.spec.ts` → `*.test.ts`

### 规则 2.3：修改功能必须确保测试通过

改动功能代码后必须运行相关测试并全部通过；禁止提交导致测试失败的代码，禁止注释 / skip 失败测试。**回归影响范围如何判定、要跑哪些调用方的测试见 `tdd-workflow.md`「回归防护」**，本节不重复。

## 3. 测试有效性：变异分数 > 行覆盖率

**行覆盖率只证明「这行被执行过」，不证明「测试约束了它的行为」。** 本项目以**变异分数（mutation score）**为测试有效性的主门禁；行覆盖率仅作参考、用于发现「整段没测到」的盲区，**不作合并门禁，不得为凑数字补测试**。

变异测试的工具 / 命令 / CI 门禁 / 当前生效范围，以及「别测表现层、禁止垃圾测试」的具体清单，统一见 `tdd-workflow.md`「测试质量要求」与「变异测试」两节。各功能应覆盖正常路径、边界条件、错误处理、异步 / 并发（如适用）四类场景（前端测试设计细则见 `frontend-testing-guidelines.md`）。

## 4. 违规处理

### 违规类型

1. **文件命名不规范**：必须重命名
2. **缺少测试文件**：必须补充测试
3. **测试未通过**：必须修复
4. **测试无效**（存在存活变异 / 垃圾断言）：补能杀死变异的断言；删除只验文案 / 颜色 / `toBeDefined` 的无效测试（见 §3）
5. **圈复杂度大于 20** 或 **单函数有效代码行超过 100**：必须拆分或重构（见「1.5. 函数圈复杂度与单函数行数」）

### 处理流程

1. 发现违规 → 立即通知开发者
2. 开发者修复 → 重新审查
3. 修复完成 → 合并代码
4. 未修复 → 拒绝合并

## 5. 核心原则速记

1. **文件命名**：kebab-case（React 组件 PascalCase 例外）
2. **测试位置**：后端就近平级、前端同目录 `test/` 子目录，import 一律 `@/` 别名
3. **测试框架**：统一 Vitest
4. **测试有效性**：以变异分数为准，不追覆盖率数字（细则见 `tdd-workflow.md`）
5. **复杂度 / 行数 / 风格**：由 ESLint + Prettier 机器强制（§1.5 / §1.6 / §1.7）
6. **前端主题**：颜色只能来自集中 token，禁止组件里写未经主题判断的颜色字面量（细则见 `frontend-theming.md`）
