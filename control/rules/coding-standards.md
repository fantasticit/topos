# 代码规范和开发标准

本文档定义了项目的全局开发规范，所有代码修改和新增功能都必须遵循这些规则。

## 1. 文件命名规范

### 规则

所有文件命名必须使用 **kebab-case**（小写字母，单词之间用连字符 `-` 分隔），适用于源代码、测试、配置与文档文件。

### 正确示例

```
✅ desktop-config.ts
✅ seams.ts
✅ cleanup.test.ts
✅ conversation-switch.test.tsx
✅ coding-standards.md
```

### 错误示例

```
❌ DesktopConfig.ts (PascalCase)
❌ desktopConfig.ts (camelCase)
❌ Cleanup.test.ts (PascalCase)
❌ CodingStandards.md (PascalCase)
```

### 特殊情况

- **React 组件文件**：使用 **PascalCase**，如 `CapabilityPane.tsx`、`AppSidebar.tsx`（这是 React 社区约定，是对一般 kebab-case 规则的例外）
- 配置文件：`vitest.config.ts`（不是 `VitestConfig.ts`）

### 迁移策略

对于现有的不符合规范的文件：

1. 新文件必须遵循规范
2. 修改现有文件时，建议同时重命名（使用 `git mv` 并更新所有 import 引用）

## 1.5. 函数圈复杂度与行数（强制）

以下约束适用于**业务与库代码**（`*.ts` / `*.tsx` 中的实现），由 `.eslintrc.base.cjs` 按文件类型落地。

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
- **存量豁免（ratchet，仅缩不增）**：规则引入时已超阈的文件，在对应包的 `.eslintrc.cjs` `overrides` 里按**具体文件路径**列出并 `'max-lines': 'off'`。这是一份**技术债登记表**，约束是单向的：
  - **只允许缩小**——文件重构到 500 行以内后，**必须删除**其豁免条目；
  - **禁止新增**——任何新文件、任何新增的超阈文件都不得进入该清单，一律受 500 行上限约束；
  - 已有拆分 PR 的存量文件，其豁免条目在文件缩小后即为无害空操作，合并后清理。
- 桶文件（如 `packages/topos-core/src/index.ts`，纯 `re-export` 聚合）可长期豁免，但仍应避免在其中写业务逻辑。

### 测试文件的例外

- **测试文件**（`*.test.ts`、`*.test.tsx`、`test/` 下的文件等）关闭 `max-lines-per-function` 与 `max-lines`（测试用例常故意写长）；**圈复杂度**在测试中不单独放宽，仍鼓励保持清晰；若确有需要可在单文件用注释按需关闭并注明原因。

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

## 1.7. 机器强制的规则组

机器强制的有两类：ESLint 与占位内容校验（§1.8）。ESLint 一层除代码风格 11 条与复杂度 / 行数（§1.5、§1.6）外，还有以下规则组，完整配置以 `.eslintrc.base.cjs` 与各包 `.eslintrc.cjs` 为准：

- **测试质量 lint**（自定义插件 `tools/eslint-plugin-topos`，自带 RuleTester 行为测试 `index.test.cjs`，由各包 `.eslintrc.cjs` 对测试文件启用）：`topos/no-weak-test`（整条测试的断言全是 `toBeDefined` / `toBeTruthy` / `toBeFalsy`）、`topos/no-presentation-assertion`（断言 `toHaveStyle` / `toHaveClass` / `toHaveTextContent`）。为什么与仍靠人审的部分见 `tdd-workflow.md`「测试质量要求」。
- **模型可见文本禁内部词**：`topos/no-internal-jargon-in-model-text`，扫各包 `src/`，词表在 `tools/eslint-plugin-topos/internal-jargon-patterns.cjs`。
- **产线禁引测试夹具**：`src/` 不得引用 `@topos/core/testing`（`no-restricted-imports`）。
- **占位内容**：`topos/no-placeholder-domain`，见 §1.8。

这些规则在哪一层、由哪个钩子触发，见 `git-workflow.md`「提交 / 推送前的自动校验」。插件与平台边界另有一组门禁，见 `plugin-boundary.md`。

**机器管不到的部分（靠上下文加载 + 人审）**，**不要误以为「hook 没报错 = 合规」**：

- 核心 TDD 流程与行为验收、测试放 `test/` 子目录、测试 import 用 `@/` 别名。
- **设计不变量**：四层作用域的生命周期、能力接缝只在组合根被具体化、「模型可见即已记录」、
  协议主版本冻结。这些各有跳闸用例守着，但用例本身可以被改松——改松是人的决定，得有人看见。
- **固定墙钟 sleep 不算等待**：测试里 `setTimeout` 只允许当轮询的 tick 或刻意制造交错，
  不允许「睡 N 毫秒然后直接断言」。这条踩过两次，两次都是并行跑才现形。
- **前端主题适配**：组件样式里的颜色必须来自集中 token，禁止未经主题判断的颜色字面量。
  细则见 `frontend-theming.md`。

## 1.8. 禁止占位内容（占位域名 / 邮箱 / 非环回 IP:端口，强制）

正式代码（`packages/*/src` 与 `packages/*/test` 下的 `.ts` / `.tsx`，**含注释与字符串字面量**）中，**禁止**出现可能被误读为真实域名或邮箱的占位符，例如：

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

- ESLint 规则 `topos/no-placeholder-domain`（扫字符串字面量 / 模板 / JSX 文本 / 注释），随 `pnpm run lint`、lint-staged 的 `eslint --fix`、编辑后校验钩子生效；自带 RuleTester 行为测试（`tools/eslint-plugin-topos/index.test.cjs`）。
- 脚本 `tools/check-no-placeholder.mjs`（按行扫源码文本，捕获 `eslint-disable` 绕过场景）：挂 root `pnpm check:no-placeholder`、lint-staged 业务源码 glob、Sumi 项目插件 `topos/no-placeholder`，并并入统一入口 `tools/verify-files.mjs`。

> 注意：ESLint 行内 `// eslint-disable-next-line topos/no-placeholder-domain` 可压制规则，但 `check-no-placeholder.mjs` 不认该指令——提交时仍会拦截，不要用 disable 绕过本规则。

## 2. 测试文件规范

### 规则 2.1：测试文件位置

**所有包统一**：测试放 `test/` 子目录，目录结构**镜像** `src/`。

```
packages/topos-core/
  ├── src/composition/cleanup.ts
  └── test/composition/cleanup.test.ts   ✅ 镜像 src/ 的位置
```

镜像而不是就近的理由：`src/` 是要发布的，`test/` 不是（`package.json` 的 `files` 只列 `dist`）。
两者混在一起时，「哪些文件会进包」这个问题就得逐个文件去看。

### 测试文件的 import 规范

测试文件在 `test/` 子目录中，import 被测模块时**必须使用 `@/` 别名**，不要使用相对路径：

```typescript
// ✅ 正确：使用 @/ 别名（路径与文件位置无关）
import { settleCleanup } from '@/composition/cleanup.js';

// ❌ 错误：使用相对路径（文件移动后会断）
import { settleCleanup } from '../../src/composition/cleanup.js';
```

### 错误示例

```
❌ 测试与源文件平级
packages/topos-core/src/composition/
  ├── cleanup.ts
  └── cleanup.test.ts                  ❌ 应放在 test/composition/cleanup.test.ts

❌ 单独的 __tests__ 目录
packages/topos-core/src/composition/__tests__/
  └── cleanup.spec.ts                  ❌ 统一用 test/ 镜像目录 + *.test.ts

❌ 测试用相对路径 import
packages/topos-core/test/composition/cleanup.test.ts
  import { settleCleanup } from '../../src/composition/cleanup.js'   ❌ 应使用 @/composition/cleanup.js
```

### 规则 2.2：何时新增测试

是否新增测试由 [测试看护](testing.md) 决定。**创建 / 实现时机、Red → Green → Refactor → Wire 流程见 `tdd-workflow.md`**，本节只规定测试的命名、框架与位置，不重复 TDD 流程。

### 测试文件命名与框架

- **所有测试**：统一使用 `*.test.ts` 或 `*.test.tsx`，统一使用 Vitest
  - 示例：`cleanup.test.ts`、`conversation-switch.test.tsx`

### 规则 2.3：修改功能必须确保测试通过

改动功能代码后必须验证受影响行为；禁止提交导致测试失败的代码，禁止注释 / skip 失败测试。**回归影响范围如何判定、要跑哪些测试见 `testing.md`**，本节不重复。

## 3. 测试有效性

测试有效性以手工变异检验与能否识别失败判定，覆盖率只作诊断，不作合并门禁，不得为凑数字补测试。细则见 `testing.md` 与 `tdd-workflow.md`「变异测试」。

## 4. 违规处理

### 违规类型

1. **文件命名不规范**：必须重命名
2. **核心范围内缺少测试**（按 `testing.md`）：必须补充测试
3. **测试未通过**：必须修复
4. **测试无效**（存在存活变异 / 垃圾断言）：补能杀死变异的断言；删除只验文案 / 颜色 / `toBeDefined` 的无效测试（见 §3）
5. **圈复杂度或单函数有效代码行超过 §1.5 的阈值**：必须拆分或重构

### 处理流程

1. 发现违规 → 立即通知开发者
2. 开发者修复 → 重新审查
3. 修复完成 → 合并代码
4. 未修复 → 拒绝合并

## 5. 核心原则速记

1. **文件命名**：kebab-case（React 组件 PascalCase 例外）
2. **测试位置**：`test/` 镜像 `src/`，import 一律 `@/` 别名
3. **测试框架**：统一 Vitest
4. **测试有效性**：看目标变异能否被识别，不追覆盖率数字（细则见 `tdd-workflow.md`）
5. **复杂度 / 行数 / 风格**：由 ESLint + Prettier 机器强制（§1.5 / §1.6 / §1.7）
6. **前端主题**：颜色只能来自集中 token，禁止组件里写未经主题判断的颜色字面量（细则见 `frontend-theming.md`）
