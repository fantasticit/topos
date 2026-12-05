# 技术探针：playwright-core 驱动本机 Chrome 的持久 profile

实测日期 2026-12-02。只产出脚本与结论，没有写产品代码，没有往仓库加依赖。

## 0. 结论先行

设计稿第 3 节的「内核路线 C」**成立，但有四处必须调整**，不需要退到「自己启动 Chrome 加 `connectOverCDP`」。

| #   | 问题                          | 结论         | 一句话                                                                                                                                      |
| --- | ----------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 走管道、不开调试端口          | **成立**     | 参数里是 `--remote-debugging-pipe`，该 profile 的全部进程没有任何 TCP 监听                                                                  |
| 2   | 剔除自动化标志                | **部分成立** | 提示条能去掉；`navigator.webdriver` 去掉 `--enable-automation` 后**仍是 `true`**，要另加开关才变 `false`                                    |
| 3   | 启动不抢焦点                  | **部分成立** | 按 Playwright 默认用法不可行（超时）；改成「默认参数全不要、自拟参数表」后可行，且开标签页不能用 `newPage()`                                |
| 4   | 登录态落盘                    | **成立**     | 持久 Cookie 与 localStorage 正常关闭即保留；会话级 Cookie 必须带 `--restore-last-session`；**先发 SIGTERM 会丢掉刚写入的全部 Cookie**       |
| 5   | 快照加元素编号                | **成立**     | `page.ariaSnapshot({ mode: 'ai' })` 两个版本都可用；按编号定位的公开接口 `getByRef` 只有新版有                                              |
| 6   | 新标签页、新窗口、跨站 iframe | **成立**     | 三种方式开出的页面都被发现；跨站 iframe 的内容进快照并能按编号操作                                                                          |
| 7   | 体量                          | **成立**     | 安装 14 MB；esbuild 压缩后单文件 4.03 MB（gzip 1.02 MB），能打包，但要在旁边补两个共 2 KB 的 JSON 文件才能运行                              |
| 8   | 路线 C                        | **需要调整** | 见第 8 节                                                                                                                                   |
| 9   | 把后台开出的标签页带到前台    | **成立**     | `page.bringToFront()` 与 `Target.activateTarget` 都能把窗口抢到前台并选中那一页；页面内的可见性与焦点不能当判据（第 9 节，2026-12-03 补测） |
| 10  | 认出用户本人的输入            | **成立**     | 驱动库动作也是可信事件，只能按「最后一次调用结束之后」区分；指针移动会自己冒出来，不算（第 10 节，2026-12-03 补测）                         |

## 环境与复跑

- macOS（Darwin 27.3.0，arm64），Google Chrome 158.0.8127.91，Node v24.21.0。
- `playwright-core` 两个版本：仓库 `node_modules/.pnpm` 里的 **1.62.1**，以及探针目录单独安装的最新版 **1.65.2**。
- 脚本在本文件旁边的 `spike-playwright/`。临时 profile、`node_modules` 与原始输出不进仓库。

```sh
export SPIKE_ROOT=<任意临时目录>
(cd "$SPIKE_ROOT" && npm init -y && npm install playwright-core@latest)
PW=latest node spike-playwright/p1-pipe.mjs     # 最新版
PW=repo   node spike-playwright/p1-pipe.mjs     # 仓库里的 1.62.1
```

所有脚本只按 `--user-data-dir=<探针 profile>` 精确匹配进程，不会碰到用户日常的 Chrome；每个脚本结束时都打印「兜底清场」，本次全部为 `clean`（没有残留进程）。

## 1. 走管道、不监听调试端口 —— 成立

脚本：`spike-playwright/p1-pipe.mjs`。两个版本结果一致。

```
### 含 --remote-debugging-pipe
true
### 含 --remote-debugging-port / --remote-debugging-address
[]
### 该 profile 全部 7 个进程的 TCP 监听（lsof -iTCP -sTCP:LISTEN）
(空：没有任何监听端口)
### 主进程 fd 0-4（调试管道在 fd 3 与 fd 4）
Google    53265 <user>   3u  unix 0x27bf604a4e55e8ce      0t0            ->0x3c845c5b9ea306e7
Google    53265 <user>   4u  unix 0x87c753dec3d00586      0t0            ->0x9341c405fd9b4f89
### DevToolsActivePort 文件是否存在
false
```

fd 3 与 fd 4 是 Node 给子进程建的匿名本地套接字对，没有文件系统路径，也不是网络端口。

对照组（`p2b-port-mode.mjs`，自己启动 Chrome 加 `--remote-debugging-port=0`）：

```
Google    82382 <user>  60u  IPv4 0x68fc94f54a1e58de      0t0  TCP 127.0.0.1:57602 (LISTEN)
```

## 2. 剔除自动化标志 —— 部分成立

脚本：`spike-playwright/p2-automation-flags.mjs`（十种组合）、`p2b-port-mode.mjs`（端口模式对照）。

提示条的判据是「窗口高度减页面可视高度」：有提示条时 143，没有时 87，差 56 像素。本机没有给 `osascript` 辅助功能权限，**读不到提示条的文字**，所以哪一条是「自动测试软件」、哪一条是「不受支持的命令行标记」是按参数增减推断的，不是读出来的。

`webdriver` 取的是页面第一段内联脚本执行时的值，主页面与 `target=_blank` 新标签页各取一次，两处结果在所有组合里都一致。

| 组合                                                             | `navigator.webdriver` | 高度差 | 解读                                |
| ---------------------------------------------------------------- | --------------------- | ------ | ----------------------------------- |
| A Playwright 默认参数                                            | true                  | 143    | 有提示条                            |
| B 只去掉 `--enable-automation`                                   | **true**              | 143    | 仍有提示条（默认带 `--no-sandbox`） |
| C 去掉 `--enable-automation`，`chromiumSandbox: true`            | **true**              | 87     | 提示条消失                          |
| D C 加 `--disable-blink-features=AutomationControlled`           | false                 | 143    | 这个开关自己又招来一条提示条        |
| F D 再加 `--test-type`                                           | false                 | 87     | 两样都干净                          |
| G C 加调试协议 `Emulation.setAutomationOverride {enabled:false}` | true                  | 87     | 协议覆盖无效                        |
| I 候选配置加注入脚本改写取值函数                                 | false                 | 87     | 有效，但页面能识破（非原生函数）    |
| 端口模式对照（不带任何自动化参数，`connectOverCDP`）             | **true**              | 87     | 端口模式同样是 true                 |

表里省略了三种与上面重复的组合：E（保留默认参数、按黑名单剔除的候选配置）是 true / 87，H（E 加协议覆盖）是 true / 87，J（E 加 D 的开关与 `--test-type`）是 false / 87。1.62.1 上抽测 A、E、J 三种，数值与 1.65.2 相同。

要点：

1. **`ignoreDefaultArgs: ['--enable-automation']` 不足以让 `navigator.webdriver` 变成 `false`**。在 Chrome 158 上，只要开了远程调试（管道或端口），这个值就是 `true`。这一点与内核路线无关：退到端口模式得到的是同一个结果。Cindy 的专用浏览器内核里没有处理这个值的代码（全仓只在另一个 vendored 包与输入交接模块里出现相关字样），所以它在这个 Chrome 版本上应当也是 `true`——这是按代码推断的，没有实跑 Cindy。
2. 让它变 `false` 且没有提示条的组合只有 F：`--disable-blink-features=AutomationControlled` 加 `--test-type`。`--test-type` 是给测试用的开关，它还改变了哪些行为**本次没有测**，采用前要单独评估。
3. 提示条本身可以去掉：不传 `--enable-automation`、不传 `--no-sandbox` 即可。

**是否接受 `navigator.webdriver === true`、是否上 F 组合，需要用户表态。**

### 最终采用的启动参数（候选）

第 3 节证明必须走「默认参数全不要」，所以候选是一张自拟的表（`spike-playwright/launch-options.mjs` 的 `explicitOptions`）：

```js
chromium.launchPersistentContext(userDataDir, {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: false,
  viewport: null, // 不做视口仿真
  ignoreDefaultArgs: true, // Playwright 的默认参数一个都不要
  args: [
    `--user-data-dir=${userDataDir}`, // 默认参数全去掉后要自己给
    '--remote-debugging-pipe', // 同上
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-crash-restore-bubble',
    '--disable-session-crashed-bubble',
    '--disable-search-engine-choice-screen',
    '--disable-background-timer-throttling', // 窗口在后台时页面照常跑
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--restore-last-session', // 第 4 节：保住会话级 Cookie
    '--silent-launch', // 第 3 节：macOS 启动不开窗口
    '--profile-directory=Default', // 第 3 节：与上一条配套
  ],
});
```

这张表不含 `--enable-automation`、`--no-sandbox`、`--disable-extensions`、`--use-mock-keychain`、`--disable-component-update`、`--disable-popup-blocking` 等 Playwright 默认会加的测试向开关。不带 `--use-mock-keychain` 时 Cookie 用系统钥匙串里的密钥加密；本次所有用例都没有因此卡住，Cookie 读写往返正常，但探针无法看到屏幕，**不能排除某些机器上会弹钥匙串授权框**。

## 3. 启动不抢焦点（macOS）—— 部分成立

脚本：`spike-playwright/p3-focus.mjs`。全程用 `lsappinfo` 采样前台应用（不需要辅助功能权限），按步骤输出每一步出现过的前台应用序列。

| 变体                                                                          | 启动                    | 协议后台开页并导航、点击 | `ctx.newPage()` |
| ----------------------------------------------------------------------------- | ----------------------- | ------------------------ | --------------- |
| `baseline`：保留默认参数                                                      | **抢焦点**              | —                        | —               |
| `silent`：保留默认参数，加 `--silent-launch --profile-directory`              | **启动失败，20 秒超时** | —                        | —               |
| `explicit-baseline`：自拟参数，不加静默                                       | **抢焦点**              | —                        | —               |
| `explicit-silent`：自拟参数，加 `--silent-launch --profile-directory=Default` | 不抢                    | 不抢                     | **抢焦点**      |
| `explicit-nowindow`：自拟参数，加 `--no-startup-window`                       | 不抢                    | 不抢                     | **抢焦点**      |

`explicit-silent` 的原始输出（1.65.2；1.62.1 结果相同）：

```
"启动前":                       ["ChatGPT, 3577"],
"启动":                         ["ChatGPT, 3577"],
"协议后台开页并在其中导航点击": ["ChatGPT, 3577"],
"newPage":                      ["Google Chrome, 12095"],
```

`silent` 的原始输出：

```
browserType.launchPersistentContext: Timeout 20000ms exceeded.
```

原因与做法：

1. **超时的原因**：Playwright 启动持久上下文后会等「第一个页面」出现（`loadDefaultContext`）。静默启动没有窗口，就一直等到超时。源码里这一步的条件是 `persistent && !options.ignoreAllDefaultArgs`，所以传 `ignoreDefaultArgs: true`（公开选项）就跳过等待。代价是参数表要自己写全，包括 `--user-data-dir` 与 `--remote-debugging-pipe`。
2. **开标签页不能用 `ctx.newPage()`**，它会把 Chrome 带到前台。替代办法是从浏览器级会话发 `Target.createTarget({ url, background: true })`，再从 `ctx.waitForEvent('page')` 拿到页面对象。持久上下文下 `ctx.browser()` 在两个版本都非空，`browser.newBrowserCDPSession()` 可用。这样开出的页面里导航与点击都正常（点击后标题变化、`visibilityState` 为 `visible`），前台应用不变。
3. `page.bringToFront()` 会抢焦点，这是它的本意，留给「用户要接管」那一下用。
4. `--no-startup-window` 在管道模式下也能正常启动与退出（退出 273 毫秒）。Cindy 维护记录里「它会让进程不退出」说的是端口模式，本次没有复现也没有专门去测；两者都可用时仍建议用 `--silent-launch`，与 Cindy 的长期实践一致。

未验证：后台开出的窗口在屏幕上是否可见、叠在哪一层。探针只能查前台应用，看不到屏幕。

## 4. 登录态落盘 —— 成立

脚本：`spike-playwright/p4-persistence.mjs`。本机静态页同时写入四个 Cookie（服务端 `Set-Cookie` 的会话级与持久各一个、页面脚本写的会话级与持久各一个）和一个 localStorage 值，按指定方式关闭后用同样的参数重启读取。

```
"1 自拟参数，不带会话恢复，正常关闭":           "cookie=[http_persistent,js_persistent] localStorage=L 恢复标签页=1",
"2 自拟参数，带会话恢复，正常关闭":             "cookie=[http_persistent,http_session,js_persistent,js_session] localStorage=L 恢复标签页=1",
"3 自拟参数，带会话恢复，写完立刻强杀":         "cookie=[] localStorage=null 恢复标签页=1",
"4 自拟参数，带会话恢复，静默启动，正常关闭":   "cookie=[http_persistent,http_session,js_persistent,js_session] localStorage=L 恢复标签页=0",
"5 保留默认参数（黑名单），带会话恢复，正常关闭": "cookie=[http_persistent,http_session,js_persistent,js_session] localStorage=L 恢复标签页=2",
"6 自拟参数，带会话恢复，先关标签页再关闭":     "cookie=[http_persistent,http_session,js_persistent,js_session] localStorage=L 恢复标签页=1",
"7 自拟参数，带会话恢复，SIGTERM 后等退出":     "cookie=[] localStorage=L 恢复标签页=1",
"8 自拟参数，不带会话恢复，静默启动，正常关闭": "cookie=[http_persistent,js_persistent] localStorage=L 恢复标签页=0"
"9 自拟参数，带会话恢复，写入 35 秒后 SIGTERM": "cookie=[http_persistent,http_session,js_persistent,js_session] localStorage=L 恢复标签页=1",
"10 自拟参数，带会话恢复，写入 35 秒后强杀":    "cookie=[http_persistent,http_session,js_persistent,js_session] localStorage=L 恢复标签页=1"
```

用例 1 到 8 是一次运行的汇总，9 与 10 是另一次单独运行（`ONLY=9,10`）。用例 2 与 7 另外各重复三次，结果每次相同。

对照 Cindy 维护记录的两条说法：

1. **「必须带会话恢复参数」——成立**。用例 1 对 2、8 对 4：不带 `--restore-last-session`，会话级 Cookie 在正常关闭后丢失；带上就保留。持久 Cookie 与 localStorage 不受这个参数影响。
2. **「必须等进程真正退出」——成立，而且还要更严**。
   - 正常关闭的做法是 `await context.close()`。它经管道发 `Browser.close`，实测 270 到 800 毫秒返回，之后 80 到 300 毫秒内该 profile 的进程全部消失。重启前要轮询到进程数为零。
   - **不要把 SIGTERM 当作第一步**。用例 7：写入后立刻 SIGTERM 并等进程自己退出，四个 Cookie 全部丢失（3 次全中），只有 localStorage 留下。Cindy 记录里「POSIX 保留 SIGTERM」是端口模式下的结论，本次只测了管道模式，端口模式没有测。
   - Chrome 的 Cookie 库大约每 30 秒落一次盘：写入 35 秒后无论 SIGTERM 还是强杀，Cookie 都在（用例 9、10）；写入后立刻强杀则全丢（用例 3）。所以「刚登录完就被强杀」是会丢登录态的窗口。
3. 带会话恢复时，上次的标签页会被重新打开（用例 2、5）；配合静默启动则不开（用例 4），Cookie 照样保留。用例 5 说明保留 Playwright 默认参数时还会多出一个 `about:blank`。

补充（`spike-playwright/p8-host-death.mjs`）：宿主进程被 SIGKILL 时管道随之关闭，Chrome 在约 300 毫秒内**自己退出**，并且刚写入的会话级与持久 Cookie 都落了盘（2 次全中）。

```
### 宿主被强杀后浏览器全部退出耗时(ms，-1 表示 15 秒内没退)
325
### 重启后读到的 Cookie
["http_persistent", "http_session"]
```

这意味着管道模式下浏览器的寿命绑在宿主上：宿主崩溃不会留下孤儿浏览器，也不能像 Cindy 的端口模式那样在宿主重启后接回原来的浏览器。

推荐的关闭顺序：`await context.close()` → 轮询到该 profile 的进程全部退出 → 超过宽限期才 SIGKILL。

## 5. 快照加元素编号 —— 成立

脚本：`spike-playwright/p5-snapshot-refs.mjs`。公开页面用的是维基百科首页。

| 接口                                | 1.62.1           | 1.65.2 | 是否公开                                                |
| ----------------------------------- | ---------------- | ------ | ------------------------------------------------------- |
| `page.ariaSnapshot({ mode: 'ai' })` | 可用             | 可用   | 两个版本的 `types.d.ts` 都有文档                        |
| `page.locator('aria-ref=e53')`      | 可用             | 可用   | 类型文档里没有这个选择器，属于内部写法                  |
| `page.getByRef('e53')`              | **没有这个方法** | 可用   | 1.65.2 的 `types.d.ts` 有文档；从哪个版本开始有没有核实 |

快照节选（两个版本逐字相同，117 个编号，10159 字符，取快照 26 到 38 毫秒）：

```
- generic [ref=e1]:
  - main [ref=e2]:
    - heading "Wikipedia The Free Encyclopedia" [level=1] [ref=e4]:
    - navigation "Top languages" [ref=e7]:
      - link "English 7,267,000+ articles" [ref=e9] [cursor=pointer]:
        - /url: //en.wikipedia.org/
...
- searchbox "Search Wikipedia" [active] [ref=e53]
```

最小示例（脚本里的 `publicPageDemo`）：

```js
await page.goto('https://www.wikipedia.org/');
const snapshot = await page.ariaSnapshot({ mode: 'ai' });
// 从快照文本里取编号：输入框是 e53，链接是 e9
await page.getByRef('e53').fill('Playwright'); // 1.62.1 写成 page.locator('aria-ref=e53')
await page.getByRef('e9').click();
```

```
### 按编号填字后输入框的值
Playwright
### 按编号点击链接后的地址
https://en.wikipedia.org/wiki/Main_Page
### 页面换了以后继续用旧编号
旧编号失效：locator.fill: Timeout 3000ms exceeded.
### 新页面重新快照后的输入框节点
{ "line": "- searchbox \"Search Wikipedia\" [ref=f1e23]", "ref": "f1e23" }
### 新页面按编号填字后的值
Chromium
```

实现时要注意的两点：

1. **编号只对所在页面最近一次快照有效**。页面换了以后旧编号不会立刻报「编号失效」，而是一直等到超时。工具层要给按编号的动作设短超时，并把超时翻译成「请重新取快照」。
2. 编号的写法不固定：`e53`、`f1e23`、`f3e2` 都出现过，两个版本对同一页面给出的前缀也不同（第 6 节）。只能当不透明字符串原样传回，不要解析。

### 只用调试协议自己编号的可行性 —— 可行

同一个脚本的 `protocolOnlyDemo`，在本机静态页上不调用 `ariaSnapshot`：

```
### 协议取到的树
{ "totalNodes": 11, "nonIgnored": 8 }
### 自己编号的可操作节点
[ { "ref": "n1", "role": "link",    "name": "go next",    "backendDOMNodeId": 6 },
  { "ref": "n2", "role": "textbox", "name": "name field", "backendDOMNodeId": 3 },
  { "ref": "n3", "role": "button",  "name": "press me",   "backendDOMNodeId": 9 } ]
### 协议填字后输入框的值
typed via protocol
### 协议点击链接后的地址
http://127.0.0.1:63175/next
```

路径是 `Accessibility.getFullAXTree` → 节点的 `backendDOMNodeId` → `DOM.focus` 加键盘输入，或 `DOM.getBoxModel` 取中心点加鼠标点击。这只证明了「能拿到树、能映射回元素」。跨进程 iframe 要逐个目标各取一次树再拼，滚动进视口、遮挡判断、等待可操作这些 Playwright 已经做了的事要自己补。现有接口可用，没有理由走这条路，把它留作退路即可。

## 6. 多标签页、新窗口与跨站 iframe —— 成立

脚本：`spike-playwright/p6-tabs-iframes.mjs`。主页面在 `127.0.0.1`，iframe 在 `localhost`，两者跨站。两个版本结果一致（只有编号前缀不同）。

```
### 主页面快照（含 iframe 内容）
- generic [active] [ref=f2e1]:
  - link "blank link" [ref=f2e3] [cursor=pointer]:
  - link "noopener link" [ref=f2e4] [cursor=pointer]:
  - button "open window" [ref=f2e5]
  - iframe [ref=f2e6]:
    - generic [ref=f3e1]:
      - button "inner button" [ref=f3e2]
      - textbox "inner field" [ref=f3e3]
### 浏览器里的目标（iframe 独立成目标说明它在另一个渲染进程）
"page http://127.0.0.1:63575/",
"iframe http://localhost:63575/frame"
### 操作后 iframe 内的状态
{ "frameUrl": "http://localhost:63575/frame", "clicked": "clicked", "inputValue": "typed in iframe" }
### context 的 page 事件次数
3
### ctx.pages() 里的全部页面
["http://127.0.0.1:63575/", "http://127.0.0.1:63575/pop", "http://127.0.0.1:63575/pop?window", "http://127.0.0.1:63575/pop?noopener"]
### 新标签页里按编号填字后的值
typed in new tab
```

- `target=_blank` 链接、`window.open` 开的独立小窗、`rel="noopener"` 链接，三种都触发 `context` 的 `page` 事件并进入 `ctx.pages()`；`page.opener()` 三种都能拿到来源页。
- 跨站 iframe 确实在独立渲染进程里，它的按钮与输入框带着自己的编号出现在主页面的快照里，直接用主页面的 `getByRef` 就能点击、填字，不需要先切到 iframe。
- 自拟参数表不带 `--disable-extensions`，目标列表里能看到 Chrome 自带的三个组件扩展的后台脚本。它们不是用户装的扩展，但做标签页管理时要按类型过滤，只管 `page`。

没有测：网页弹窗被 Chrome 拦截时的表现（自拟参数表保留了弹窗拦截，探针里的新窗口都由真实点击触发，没有被拦）。

## 7. 体量 —— 成立

脚本：`spike-playwright/p7-bundle.sh`（入口 `p7-bundle-entry.mjs`），esbuild 0.28.2（仓库里现有的）。

| 项目                              | 数字                                                              |
| --------------------------------- | ----------------------------------------------------------------- |
| `playwright-core@1.65.2` 安装体积 | 14 MB（`du -sh`），116 个文件；npm 登记的解包大小 13,973,206 字节 |
| 其中 `lib/`                       | 11.9 MB                                                           |
| `playwright-core@1.62.1` 安装体积 | 13 MB                                                             |
| esbuild 单文件，不压缩            | 7,624,713 字节，gzip 后 1,370,844                                 |
| esbuild 单文件，`--minify`        | **4,027,037 字节**，gzip 后 **1,022,030**                         |

能否打包：**能打出来，直接运行会失败，补两个文件后成功。**

```
Error: Cannot find module '<产物目录的上一级>/package.json'
    at packages/playwright-core/src/package.ts
```

`playwright-core` 启动时按「自身所在目录的上一级」去读 `package.json` 与 `browsers.json`（路径是运行时拼出来的，esbuild 打不进去）。把产物放进 `lib/`，在它的上一级摆上这两个文件（合计 2,011 字节）后，在没有 `node_modules` 的目录里运行成功：

```
title=bundled
snapshot=- button "ok" [ref=f2e2]
```

这只验证了「启动持久上下文、导航、取快照」这一条路径。源码里还有十几处按路径取文件的地方（录制器、追踪查看器、Electron、命令行等），本需求用不到，没有逐个验证。更省事的做法是不打包，把 `playwright-core` 作为插件的运行时依赖原样带上，代价是 14 MB 对 4 MB。

## 8. 对设计稿第 3 节「内核路线 C」的结论 —— 需要调整，不需要退

路线 C 成立。四处调整：

1. **启动方式写死为「默认参数全不要、自拟参数表」**（`ignoreDefaultArgs: true`）。这不是可选优化：不这样做，静默启动直接超时，启动必抢焦点。设计稿 3.3 的「未核实（P0）」可以改成已核实，参数表见第 2 节。
2. **「剔除自动化标志」要降低预期**。提示条能去掉；`navigator.webdriver` 在 Chrome 158 上只要开调试通道就是 `true`，管道与端口一样。要它为 `false` 得加 `--disable-blink-features=AutomationControlled` 与 `--test-type`，后者的副作用没有测。这一条需要用户表态，建议记进设计稿 10.3。
3. **梅莉开标签页一律走 `Target.createTarget({ background: true })`**，不用 `newPage()`；`bringToFront()` 只在用户接管时调用。设计稿第 5 节「后台启动不抢焦点」要补上「开页也不抢」的做法。
4. **关闭只走 `context.close()` 加等进程退出，不先发 SIGTERM；参数里带 `--restore-last-session`**。另外要知道管道模式的两个后果：宿主一死浏览器跟着退（Cookie 会落盘）；刚写入的 Cookie 在约 30 秒内遇到强杀会丢。

版本：`ariaSnapshot({ mode: 'ai' })` 在 1.62.1 就有，但公开的 `getByRef` 只有新版有，加上 Cindy 记录的坑 15 要求不低于 1.63.0，建议直接用 1.65.x。坑 15 与坑 16 本次没有去复现。

### 为什么不退到「自己启动 Chrome 加 `connectOverCDP`」

退路的代价与收益都测了（`p2b-port-mode.mjs`）：

- **代价**：Chrome 在回环地址上监听一个调试端口（实测 `127.0.0.1:57602`）。本机任何进程，包括用户装的其他软件，只要连上这个端口就能完全控制这个已登录的浏览器、读走全部 Cookie。还要自己写启动、就绪探测、端口分配、存活判定与退出，这正是 Cindy 维护记录里踩坑最多的部分（坑 3、5、9，以及第 4.1 节一整段）。
- **收益**：`navigator.webdriver` 没有变化（同样是 `true`）；唯一多出来的能力是宿主重启后能接回还活着的浏览器。

管道模式下没有发现必须靠端口才能解决的问题，所以不退。

## 9. 把后台开出的标签页带到前台（P3 接管的前置）—— 成立

实测日期 2026-12-03，P3 方案 `research/p3-plan.md` §3.4 的前置探针。脚本：`spike-playwright/p9-reveal.mjs`。环境同上（macOS 27.3、Chrome 158.0.8127.91、Node v24.21.0），`playwright-core` 用仓库里产品所用的 1.65.2（`PW=repo PW_REPO_DIR=<仓库>/node_modules/.pnpm/playwright-core@1.65.2/node_modules/playwright-core`）。

做法：用产品的启动参数（自拟参数表加 `--restore-last-session --silent-launch --profile-directory=Default`，与 `src/kernel/launch-args.ts` 一致）起浏览器，照产品的做法用浏览器级协议 `Target.createTarget({ background: true })` 开 A、B 两个标签页（A 整页红底、B 整页蓝底），然后：带 A 到前台 → 用 `open -a Finder` 切走 → 再带 A 到前台 → 带 B 到前台。全程采样前台应用，每一步截一张全屏。

| 变体       | 调用                                                    | 静默启动、后台开页之后 | 带 A 到前台                                    | 切走后再带 A                    | 带 B                     |
| ---------- | ------------------------------------------------------- | ---------------------- | ---------------------------------------------- | ------------------------------- | ------------------------ |
| `bring`    | `page.bringToFront()`（页面级协议 `Page.bringToFront`） | 前台不变               | 前台变为探针 Chrome；窗口在最前，选中的是 A 页 | 同左，从访达抢回前台，选中 A 页 | 窗口仍在最前，选中切到 B |
| `activate` | 浏览器级协议 `Target.activateTarget({ targetId })`      | 前台不变               | 同上                                           | 同上                            | 同上                     |

结论：

1. **可行，两种调用都成立，产品用 `page.bringToFront()`**。它是驱动库的公开接口，驱动层只做薄适配；静默启动、没有窗口的浏览器里后台开出的标签页本就在一个已建好但不在前台的窗口里（`Browser.getWindowForTarget` 给出同一个窗口、状态 `normal`），带到前台时既激活窗口、也把那个标签页选中，不用先另开窗口。
2. **会抢到前台**：从终端和访达都抢得到（macOS 上不需要辅助功能权限）。这正是「打开浏览器」按钮要的效果，只在用户点按钮时调用。
3. **页面内的可见性与焦点不能当判据**：驱动库给每个页面开了焦点仿真，A、B 在任何时刻都报 `visibilityState: 'visible'`、`hasFocus(): true`。所以本探针只能靠截屏看哪个标签页在前，产品用例也无法在真实浏览器里断言「选中的是哪个标签页」，只能断言调用到了对的那个页面。
4. 两次前台序列里偶尔夹着终端：那是探针运行期间用户自己在终端里操作，不是浏览器把焦点让回去。

未覆盖：Windows、Linux 没有测；窗口被最小化、被移到别的桌面空间时的表现没有测；用户手动把那个标签页拖成独立窗口后的表现没有测。

## 10. 空闲回收前认出用户本人的输入 —— 成立（指针移动除外）

实测日期 2026-12-03，`playwright-core` 1.65.2，脚本 `p9-user-input.mjs`，跑两遍结果一致。

问题：空闲回收只看工具调用时，用户正在会话标签页里登录、输入，到点浏览器照样被关。要在页面里记下用户的真实输入时间。做法：上下文级暴露一个回调（`exposeBinding`），初始化脚本（`addInitScript`）在每份文档里挂捕获阶段的监听，只认 `isTrusted` 的事件，每份文档每秒至多回报一次，回报不带任何输入内容；宿主收到回报时按自己的时钟记时间。

| 情形                                            | 回报次数          | 回报相对动作返回的到达时差（ms） |
| ----------------------------------------------- | ----------------- | -------------------------------- |
| 驱动库 `click`                                  | 1                 | -3 / -4                          |
| 驱动库 `press`、`keyboard.type`                 | 1                 | -2 ~ 0                           |
| 驱动库 `mouse.wheel`                            | 1                 | +5 / +5                          |
| 驱动库 `fill`（整段插入文字，没有按键事件）     | 0                 | —                                |
| 驱动库 `hover`、`mouse.move`（只有指针移动）    | 0                 | —                                |
| 页面脚本 `dispatchEvent` 的合成键盘、指针、滚轮 | 0                 | —                                |
| `page.evaluate` 里滚动、取快照                  | 0                 | —                                |
| 跨站内嵌框架里点击                              | 1（来自框架文档） | -1 / -2                          |
| 跨站导航之后点击                                | 1                 | -1 / -2                          |
| 页面经 `target=_blank` 弹出的新标签页里点击     | 1                 | -2 / -4                          |

结论：

1. **驱动库的动作产生的是可信事件**，`isTrusted` 分不出驱动与用户。能分的只有时间：回收只在没有在途调用时发生，驱动库动作引起的回报最晚在动作返回后 5 毫秒内到达，而一次调用在动作之后还要等页面就绪、取快照才结束，所以「最后一次调用结束之后」到达的回报只可能来自用户。即使有一条驱动的回报晚于调用结束到达，代价也只是把回收推迟几毫秒。
2. **指针移动不能算**：弹出的新标签页静置 3 秒、没有任何人动鼠标也没有驱动动作，文档仍收到 1 次与 10 次可信的 `pointermove`（浏览器在内容变化时自己补发的指针移动）。所以只认键盘按下、指针按下与滚轮三种；只移动鼠标看页面不算在用。
3. 页面脚本的合成事件、脚本滚动、取快照都不产生回报。
4. 后台开的标签页、跨站导航之后、跨站内嵌框架里、弹出的新标签页里，回调都在、回报都到。宿主一收到就记时间，所以文档被换掉不丢之前的记录。
5. 页面看得到这个回调（`typeof` 为 `function`），页面脚本可以自己调用它；后果只是推迟回收，不是安全面。这里没有做任何隐藏自动化特征的处理，`navigator.webdriver` 仍是 `true`（见第 2 节）。

## 没有覆盖的范围

- 只在 macOS 加 Chrome 158 上测过。Windows、Linux、Chromium、Edge 都没有测；`--silent-launch` 是 macOS 的做法，其他平台按 Cindy 的记录用 `--no-startup-window`，未经本次验证。
- 提示条靠窗口高度差判断，没有读到文字；后台窗口在屏幕上的实际样子没有看到。
- `--test-type` 的副作用、钥匙串授权框、弹窗拦截、Cindy 记录的坑 15 与坑 16，都没有测。
- 端口模式下 SIGTERM 是否同样丢 Cookie，没有测。
- 探针页面都很小。大页面上快照的耗时与字符数没有测。
