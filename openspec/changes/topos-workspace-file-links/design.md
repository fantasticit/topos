# 设计：正文里的工作区文件链接

## UX 初稿

| 屏幕 | 版本 | 日期 | 状态 | 图 |
| --- | --- | --- | --- | --- |
| UX-01 正文里的三类引用 · UX-02 点击后右栏预览 · UX-03 文件不存在 | v0.1 | 2026-10-30 | **初稿，待确认** | 亮：![亮](assets/workspace-file-links-light.png) 暗：![暗](assets/workspace-file-links-dark.png) |

设计源：`assets/workspace-file-links.html`（直接 `<link>` 真实 `tokens.css`，零颜色字面量；
`?scheme=dark` 切暗色档，暗色作用在 `:root`）。PNG 由无头 Chrome 截出，1300×1720。

## D1. 根因（实测）

复现脚本不在仓内（一次性探针）：用真实 `streamdown@2.5.0` 与 `react-dom/server` 渲染
`[看](X)` 与 `![图](X)`，组件表接管 `a` / `img` 只吐最终到达组件的 `href` / `src`。

| 输入 X | 链接现状 | 图片现状 |
| --- | --- | --- |
| `out/a.png`、`out/修仙美女-生图版.png`、`a.png`、`~/a.png`、`out/a.png#L10` | `<span title="Blocked URL: …">看 [blocked]</span>` | `[Image blocked: 图]` |
| `<out/a b.png>` | 同上（`out/a%20b.png`） | 同上 |
| `out/a b.png`（未加尖括号） | 不是链接，原文输出 | 原文输出 |
| `./a.png`、`../a.png` | `<a href="/a.png">`（被改写为根相对） | `<img src="/a.png">` |
| `../../etc/passwd` | `<a href="/etc/passwd">` | `<img src="/etc/passwd">` |
| `/Users/x/ws/a.png`、`/etc/passwd` | `<a href>` 原样 | `<img src>` 原样 |
| `file:///…`、`file:a.png`、`C:\ws\a.png`、`javascript:…`、`data:…` | sanitize 先剥掉 `href`，harden 再判拦截：`看 [blocked]` | `[Image blocked: 图]` |
| `https://…`、`http://127.0.0.1:8080/…`、`mailto:` | `<a>` 原样 | `https` 原样；`mailto` 拦截 |
| `#anchor` | `<a href="#anchor">` | 拦截 |

被放行的根相对 / 绝对路径点下去也不对：`MarkdownLink` 只有外链分支，桌面壳里交给
`open_external`，壳的协议白名单拒绝，界面无反应，只在控制台留一行。

`rehype-harden` 在 `allowedProtocols: ["*"]`、`allowedLinkPrefixes: ["*"]` 下实际提供的防护：
`blockedProtocols`（`javascript:` / `data:` / `file:` / `vbscript:`）、`data:image` 开关、`blob:`
校验、通配只放行 `http(s)`。前三项 sanitize 的协议白名单（`href`: http/https/mailto/xmpp/irc/ircs/tel，
`src`: http/https）已先挡了一遍；harden 是第二道。**两道都保留**，本 change 只把「本地引用」
从 harden 手里拿走。

## D2. 分层：`@topos/ui` 不认识工作区

`@topos/ui` 是共享组件包，插件页面也用它的 `MarkdownBody`。它只认识一个通用概念——
**本地引用**：没有协议、不以 `#` 或 `//` 开头的 URL。是不是工作区文件、怎么打开，由宿主
环境注入，形状与现有的 `ExternalLinkProvider` 相同。

1. **识别在 rehype 链里、sanitize 之后、harden 之前**。显式传入
   `rehypePlugins = [raw, sanitize, rehypeLocalReferences, [harden, {...缺省, linkBlockPolicy: 'text-only', imageBlockPolicy: 'text-only'}]]`
   （与现有 `REMARK_PLUGINS` 同一个做法：从 `defaultRehypePlugins` 摊开再插入，钉成模块常量）。
   插件把命中的 `a` / `img` 改成自定义元素 `local-ref`，属性带原始路径（百分号解码后）与
   种类（链接 / 图片，图片带替代文字）；harden 只看 `a` / `img`，于是不再碰它。
   - **为什么不在 remark 阶段**：sanitize 会删掉未知标签与 `data-*` 属性，标记活不过它。
   - **为什么不在 sanitize 之前**：那样要给 sanitize 放行新标签；而放在它之后，正文里手写的
     `<local-ref>` 原始 HTML 会先被 sanitize 删掉。实测：
     `<local-ref data-local-ref="../../etc/passwd">` 被删，同段的 `<a href="out/b.png">` 正常转成本地引用。
   - **为什么不靠组件层**：到组件时 `../a.png` 已被 harden 改写成 `/a.png`，越界信息已经丢了。
   - 方案已用同一探针实测（见 D1 那张表的同批输入）：本地引用全部到达 `local-ref`，
     `file:` / `javascript:` / `data:` / 盘符路径变成不带 `[blocked]` 的纯文本，外链与 `#anchor` 不变。
2. **组件** `MarkdownLocalReference`（`@topos/ui`）读 `useLocalReferenceResolver()`：
   - 解析器回「可打开」→ 文件链接（UX-01 ①③④⑥）；
   - 解析器回「不可打开」或**没有注入解析器** → 纯文本 + 原路径（UX-01 ⑤）。
   插件页面、技能详情等没有工作区上下文的地方因此一律走降级档，不出现点了没反应的链接。
3. **解析器**由 `@topos/app` 在会话视图那一层注入（`ConversationWorkspace` 一带，那里同时拿得到
   `state.workspaceId` 与右栏），不挂在 `AppProviders`：同一个应用里可以同时有多个工作区，
   全局一份解析不出「哪个工作区」。

插件边界：「工作区」是平台概念（四层作用域的第二层），`@topos/ui` 与 `@topos/app` 都是平台包，
不涉及任何插件的 id 或领域词。

## D3. 判定规则：什么算工作区文件链接

输入：`local-ref` 带来的原始路径 `raw`。在 `@topos/app` 判定，纯函数、可单测。

1. 去掉 `?` 及其后、`#` 及其后（本期不支持行号锚点，只打开文件）。
2. 以下任一 → **越出工作区**（不可打开）：
   - 以 `/` 开头（绝对路径）；
   - 以 `~` 开头；
   - 含反斜杠 `\`；
   - 含空字节或控制字符；
   - 规范化后为空，或以目录结尾（`out/`）。
3. 按 `/` 切段，去掉空段与 `.`，遇 `..` 弹出上一段；**弹空栈即越界**（`../a.png`、`out/../../a.png`）。
   `out/../a.png` 规范化为 `a.png`，仍在工作区内。
4. 余下的段用 `/` 连接，即「工作区相对路径」，交给现有 `workspace.browser.*`。

**绝对路径即使恰好指向工作区内也判越界**（待确认）：界面不持有工作区根目录，是既有裁决
（`control.ts` 的 `workspace.reveal`：「路径由宿主自己算，客户端只说得出哪个工作区」）。要支持
它，需要宿主新增一条「绝对路径 → 工作区相对路径或拒绝」的解析，作为后续 change。

**安全的权威在宿主，不在界面。** 界面判定只决定画成什么；真正读文件时，宿主
`workspace-browser.ts` 的 `confinedPath` 仍逐段拒绝绝对路径、`.`、`..`、反斜杠，逐段 `lstat`
拒绝符号链接，最后 `realpath` 再验一次 `containsPath`。界面判定写错，最坏结果是一个
「无法打开」，不会读到工作区外的文件。

## D4. 点击：打开右栏「工作区文件」页签

「与点击文件列表里的文件一致」落在右栏现有的「工作区文件」页签（`ConversationInspector`
里的 `WorkspaceFileBrowser`）：点它目录里的文件，就是 `loadPreview` → `browser.read` →
`FilePreviewPane`。本 change 复用这整条：

- `useWorkspaceFileColumn` 的 `open` 增加一个可选的「要打开的路径」，带递增序号，同一路径
  连点两次也会重新打开；
- `WorkspaceFileBrowser` 收到这个请求后走与点击目录行相同的 `loadPreview`，状态栏显示路径，
  版本轮询、媒体令牌回收、错误与重试全部沿用；
- 目录树逐级展开到该文件并选中（目录分页每页 200 项，超出首页时只保证预览打开，不保证树里
  选中可见——待确认是否接受）；
- 焦点留在正文里被点的链接上；`Escape` 关闭右栏后焦点回到侧边栏开关，沿用现状。

**为什么不用「文件预览」页签**：那一格的条目身份是 `(owner, id)`，属于插件登记的文件来源；
工作区路径没有 owner，硬塞一个假 owner 会让「打开位置」「下载原件」这些按 owner 判的按钮
答错。

## D5. 图片语法：按文件链接显示，不内联

`![月下云海](out/a.png)` 显示为带图片字形的文件链接，文字取替代文字，替代文字为空时取文件名。
外链图片（`https://…`）保持现状内联。

理由：

1. **同一份内容同一时刻只出现一次**（`ux-design-principles.md` §4.1）。触发这次报告的那一轮，
   交付工具已经在转录里摆了一张带缩略图的文件卡；正文再内联一张，同一张图出现两次。
2. **内联要按需取件**：工作区图片只能经宿主读出（base64 分块，单块 3 MB），一段历史里每个
   引用都要发一次读取；历史会话回放时一次性打出一串请求。
3. **会误导**：文件在会话之后可能被改写，内联显示的是「现在的文件」，却摆在「当时的回复」里。
   点开预览时右栏底栏写着路径与当前内容，语义是清楚的；内联则没有任何地方说明这一点。

## D6. 文件不存在

现状：`confinedPath` 对不存在的路径 `lstat` 抛 Node 原生 `ENOENT`，不是 `HostError`，`control.ts`
的 `failure` 把原文（含本机绝对路径，如 `ENOENT: no such file or directory, lstat '/Users/…'`）
原样回给界面；`WorkspaceFileBrowser` 的 `messageOf` 再原样显示。这在目录里点一个刚被删的文件
时就已经会发生，本 change 一并修掉：

- 宿主：`confinedPath` 把 `ENOENT` / `ENOTDIR` 转成 `HostError('WORKSPACE_BROWSER_NOT_FOUND', …)`；
- 界面：按错误码给出三段式（UX-03）：
  - 发生了什么：「未找到文件 out/分镜-03.png」
  - 为什么：「它可能已被移动、重命名或删除。」
  - 下一步：「请在左侧目录中查找该文件；若刚刚生成，可刷新目录后重试。」
  「重试」是预览区现有按钮，「刷新目录」是面板头部现有按钮。
- 不弹全局提示：右栏已经打开到这一处，提示放在用户视线落下的地方。

越界路径不会走到这里：它们不渲染成可点的链接。

## D7. 外观（UX-01）

| 档 | 形状 | 颜色 | 交互 |
| --- | --- | --- | --- |
| 外链（现状不变） | 实线下划线 | `--tone-blue` | 交给系统浏览器 / 本机网页预览 |
| 文件链接 | **前置文件字形 + 虚线下划线** | `--tone-blue` | 悬停：实线下划线 + `--hover-bg` 浅底；聚焦：`--focus-ring` |
| 越出工作区 / 无解析器 | 不是链接：原文字 + 降一档的等宽原路径 | 正文色；路径 `--foreground` 0.62 | 无指针手势；悬停提示三段式 |

- 区分不只靠颜色：字形（形状）与线型两处，颜色只是第三重。
- 字形只分两种（图片 / 其余），不按扩展名细分；一行十个链接时不变成十种图标。
- 文件链接用 `<button type="button">`，不是 `<a>`：它没有地址，`href` 写什么都会让中键、
  「复制链接地址」、浏览器开发环境里的默认导航给出错误结果。读屏读作按钮，可访问名为
  「在侧边栏中预览 {路径}」。
- 悬停提示（`title`，也是可访问描述）：文件链接「在侧边栏中预览 out/…」；越界「无法在应用内预览：
  此路径不在当前工作区内。可在文件管理器中按此路径查找。」
- 动效：不新增。右栏开合、页签切换沿用现有；悬停的下划线与浅底过渡用 `--motion`，减少动态效果档
  下 `--motion` 已为 0.01ms，形状变化（虚线变实线）本身仍可辨。

## D8. 流式与边角

- 流式中半截的 `[文字](out/a` 由 Streamdown 的未完成补全处理，补全前不是链接，不会出现可点的半截路径。
- 链接里包图片 `[![图](a.png)](b.png)`：外层按 `b.png` 判定，内层图片按本地引用降为文字（推断，未实测；实现时补用例确认，按钮内不得再嵌按钮）。
- 邮件纯文本那一档（`plainEmailLinks`）不受影响：它只替换 `a`。
