# 浏览器内核：对工具层的接口

状态：P1 前半已实现（包骨架、浏览器侦测、内核）。工具层、站点授权与界面由后续任务接上。
源码在 `packages/topos-plugin-browser-automation/src/kernel/`，公开面是 `src/kernel/index.ts`。

## 1. 取得内核

```ts
import { createLocalBrowserKernel, type BrowserKernel } from './kernel/index.js';
import { browserKernels } from './kernel-registry.js';

// 每个用户一份：一个浏览器进程、一份资料目录。创建时不启动浏览器。
const kernel: BrowserKernel = browserKernels.acquire(userId, () =>
  createLocalBrowserKernel({ executable, profileDir, gate }),
);
```

| 入参         | 说明                                                                                |
| ------------ | ----------------------------------------------------------------------------------- |
| `executable` | 浏览器程序的绝对路径，由 `createBrowserDetector().status()` 给出                    |
| `profileDir` | 资料目录。**必须由调用方从插件运行时给的 `dataDir` 之下取**，内核不自己决定存储位置 |
| `dataDir`    | 插件自己的数据目录。清除浏览数据前据此核对资料目录确实在它之下（第 8 节）           |
| `gate`       | 站点闸门，见第 4 节；缺省全部放行                                                   |

`browserKernels.closeUser(userId)` 关掉该用户的浏览器；`src/plugin.ts` 已在用户作用域失效与生命周期资源关闭时调用它。
内核关闭是终态，之后 `acquire` 会另建一个。

测试或需要自带驱动时用 `createBrowserKernel({ launch, gate?, actionTimeoutMs?, navigationTimeoutMs?, settleTimeoutMs?, pollMs? })`，
`launch` 返回 `driver.ts` 里的窄接口 `DriverBrowser`。

## 2. 方法

所有方法的第一个参数都是 `sessionId`。同一个 `sessionId` 的调用串行排队，不同 `sessionId` 互不阻塞。

**取消**：`open`、`navigate`、`list`、`closeTab`、`snapshot`、`act`、`read`、`wait` 都可以在末位再带一个
`signal?: AbortSignal`（下面的签名里省略）。信号中止时这次调用立刻以 `BROWSER_CANCELLED` 失败：

- 还没轮到的调用不必等前面的调用，轮到时也不执行。
- 已经在进行的调用不再做后续步骤（动作还没发到页面的不发，不再取后置快照，`wait` 不再探测）；已经交给浏览器的
  那一步撤不回来，它落地或到自己的时限（导航 30 秒、按编号的动作 5 秒）之前，本会话的下一次调用排在它后面。
- `open` 途中被取消不留下标签页。取消不影响内核与其余标签页之后的使用。

```ts
interface BrowserKernel {
  isRunning(): boolean;
  open(sessionId: string, url: string): Promise<TabResult>;
  navigate(sessionId: string, tabId: string, url: string): Promise<TabResult>;
  list(sessionId: string): Promise<readonly TabView[]>;
  closeTab(sessionId: string, tabId: string): Promise<void>;
  snapshot(
    sessionId: string,
    tabId: string,
    options?: { maxChars?: number },
  ): Promise<SnapshotResult>;
  act(
    sessionId: string,
    tabId: string,
    action: BrowserAction,
    options?: { snapshot?: { maxChars?: number } },
  ): Promise<SnapshotResult>;
  read(
    sessionId: string,
    tabId: string,
    options?: { maxChars?: number; offset?: number },
  ): Promise<ReadResult>;
  wait(
    sessionId: string,
    tabId: string,
    condition: WaitCondition,
    options?: { timeoutMs?: number },
  ): Promise<TabResult>;
  endSession(sessionId: string): Promise<void>;
  close(): Promise<void>;
}
```

| 方法         | 行为                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `open`       | 只接受 http / https。浏览器未启动时在这里启动（并发调用只启动一次）。在后台开标签页，不把浏览器带到前台。导航失败不留下标签页 |
| `navigate`   | 等到文档就绪（不等全部资源）                                                                                                  |
| `list`       | 只列本会话的标签页。浏览器未启动时返回空，不会为此启动浏览器                                                                  |
| `snapshot`   | 可访问性树文本，每个可操作节点带 `[ref=<编号>]`。`maxChars` 缺省 4000，超长按整行截断                                         |
| `act`        | 六种动作，按编号定位；给了 `options.snapshot` 就在动作之后取一份新快照一并返回                                                |
| `read`       | 页面可见文字。`maxChars` 缺省 8000、上限 20000；`offset` 缺省 0；没读完时给 `nextOffset`                                      |
| `wait`       | 等文字或元素出现 / 消失，轮询实现。`timeoutMs` 缺省 10000、上限 30000。等待期间本会话的其他调用排在它后面                     |
| `endSession` | 关掉本会话的全部标签页；浏览器继续运行                                                                                        |
| `close`      | 正常关闭浏览器并等进程真正退出。终态：之后需要页面的调用以 `BROWSER_CLOSED` 失败                                              |

### 结果

```ts
interface TabView {
  id: string;
  url: string;
  origin: string | null; // 协议://主机[:端口]；非 http(s) 页面为 null
  title?: string; // 站点未放行时不给
}
interface TabResult {
  tab: TabView;
  blocked: boolean; // 为真时结果里没有任何页面内容
}
interface SnapshotResult extends TabResult {
  snapshot?: { text: string; truncated: boolean; totalChars: number };
}
interface ReadResult extends TabResult {
  content?: { text: string; offset: number; nextOffset?: number; totalChars: number };
}
```

**每个带标签页的调用都返回 `tab.origin`，这就是该标签页此刻所在的站点**，工具层据此做站点授权与结果整形。

### 动作与等待条件

```ts
type BrowserAction =
  | { kind: 'click'; ref: string }
  | { kind: 'type'; ref: string; text: string } // 整体替换输入框内容
  | { kind: 'press'; ref: string; key: string } // 键名如 Enter、Tab、a、Shift+A
  | { kind: 'select'; ref: string; values: readonly string[] } // 按选项的值或文字
  | { kind: 'hover'; ref: string }
  | { kind: 'scroll'; ref?: string; deltaY?: number } // 给编号则滚进视口；不给则整页滚 deltaY 像素（缺省 600）
  | { kind: 'upload'; ref: string; file: string }; // 把一个本机文件设到 input[type=file] 上；file 是绝对路径，调用方已限定在工作区内

type WaitCondition =
  { text: string; state?: 'visible' | 'hidden' } | { ref: string; state?: 'visible' | 'hidden' };
```

`press` 必须带编号：不提供「对当前焦点按键」，否则敏感字段的拦截可以被「先点击再按键」绕过。

## 3. 编号

- 对外编号形如 `<快照序号>.<原始编号>`，例如 `12.e53`。**整串当不透明字符串原样传回**，不要解析。
- 快照序号在一个内核内全局单调递增。
- 一个标签页只认它**最近一次**快照的编号。下列情况旧编号立即报 `BROWSER_REF_STALE`，不会去碰页面：
  主框架发生导航（含同文档的地址变化）；对同一标签页取了新快照（含 `act` 的后置快照）；把编号拿到别的标签页用。
- 写法不对，或序号对但该快照里没有这个原始编号，报 `BROWSER_REF_INVALID`。
- 页面没有导航但元素已经不在（页面自己重绘），内核无从预知：动作等到时限（缺省 5 秒）后报 `BROWSER_ACTION_TIMEOUT`。
  工具层应把这两种错误都翻译成「请重新取快照」。
- 截断后没有给出的编号仍然有效，但模型没见过它们，不会用到。

## 4. 给工具层的钩子：站点闸门

内核本身不做授权判断，只在两个时刻问闸门：

```ts
interface OriginVisit {
  sessionId: string;
  tabId: string | undefined; // open 时还没有标签页
  url: string;
  origin: string | null;
  phase: 'navigate' | 'content';
}
type OriginGate = (visit: OriginVisit) => boolean | Promise<boolean>;
```

| 时刻       | 何时问                                                                     | 答否的后果                                                                                                     |
| ---------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `navigate` | `open` / `navigate` 即将把标签页导航到 `url` 之前                          | 导航不发生，`open` 不开标签页也不启动浏览器，调用以 `BROWSER_ORIGIN_BLOCKED` 失败                              |
| `content`  | 每次即将返回或操作页面内容时，按标签页**此刻**的地址问；取内容前后各问一次 | 读类调用（`open`、`navigate`、`snapshot`、`read`、`wait`、`list`）返回 `blocked: true`，不带快照、文字与标题   |
|            |                                                                            | `act` 在动作之前被拦则以 `BROWSER_ORIGIN_BLOCKED` 失败且不执行；动作把页面带到未放行站点则返回 `blocked: true` |

由此覆盖三种「页面去了没授权的地方」：导航被重定向、点击后跳转、页面自己跳转。三种情况工具层拿到的都是
`{ blocked: true, tab: { id, url, origin } }`，可以直接据 `origin` 向用户发起授权，或告知模型内容未返回。

约定：

- 闸门可能被频繁调用（一次 `snapshot` 两次、`wait` 每轮一次），应当是一次内存查表，不要在里面弹审批。
  审批放在工具的 `security` 声明与平台闸门上；内核闸门只回答「这个会话此刻是否已获准访问这个站点」。
- `origin` 为 `null`（空白页、浏览器内部页）时同样会问，由工具层决定。
- 闸门抛错会让本次调用以同一个错误失败。

闸门裁决的是顶层页面的站点，页面里的内嵌框架由内核自己按同一个站点过滤，不另问闸门：

- 只有与顶层页面同一个站点的框架，以及内联文档框架（`srcdoc`），内容才进快照、其中的编号才可用。
- 其余框架（别的站点、空白文档、`data:` / `blob:` 等非网页地址、查不到地址的）整棵从快照里拿掉，原处留一行
  不带编号的占位，写明它来自哪个站点。这些框架里的编号，以及框架元素自己的编号，一律报 `BROWSER_FRAME_BLOCKED`。
- 取快照途中任何一级框架换了文档，这一份快照里所有内嵌框架的内容都不给。
- `read` 与按文字的 `wait` 取的是顶层文档的可见文字，本来就不含任何内嵌框架的内容。

## 5. 敏感字段

内核在最底层强制，工具层不需要也不应该再放行：

- 目标是密码、一次性验证码、银行卡号或安全码字段时，`type` 一律拒绝，`press` 拒绝可打印字符与空格
  （功能键如 Enter、Tab、Backspace，以及带 Control / Meta / Alt 的组合键不拦）。错误码 `BROWSER_FIELD_SENSITIVE`，
  `error.detail` 是 `password` / `otp` / `card`。点击与悬停不拦。
- 快照里这类字段已有的值替换成 `********`。判不出字段性质时按敏感处理。
- 判定函数对外导出，供工具层判断「这次提交是否涉及敏感表单」：

```ts
classifySensitiveField(facts: FieldFacts): 'password' | 'otp' | 'card' | undefined;
isPrintableKey(key: string): boolean;
```

判定是启发式（输入类型、自动填充用途、名字 / 标识 / 占位文字 / 标签里的常见字样），有漏判与误判。
`read` 返回的是页面可见文字，本来就不含输入框的值。

## 6. 错误码

内核抛 `BrowserKernelError`，`error.code` 是下表之一；`error.detail` 是给日志看的技术细节，不稳定，不要给用户或据此分支。
内核不产生任何给用户看的句子。

| 错误码                      | 含义                                                 | 工具层建议                 |
| --------------------------- | ---------------------------------------------------- | -------------------------- |
| `BROWSER_LAUNCH_FAILED`     | 浏览器起不来。下一次调用会重新尝试                   | 提示检查浏览器设置         |
| `BROWSER_CLOSED`            | 内核已关闭                                           | 重新 `acquire` 后重试      |
| `BROWSER_OPEN_FAILED`       | 浏览器没有按时交出新标签页                           | 可重试                     |
| `BROWSER_URL_INVALID`       | 地址不是 http / https                                | 应在 `precheck` 先行拒绝   |
| `BROWSER_INPUT_INVALID`     | 长度、偏移、超时等入参不合法                         | 入参校验                   |
| `BROWSER_TAB_NOT_FOUND`     | 标签页不存在或不属于本会话（两者不区分）             | 让模型先列出标签页         |
| `BROWSER_REF_INVALID`       | 编号写法不对或当前快照里没有                         | 重新取快照                 |
| `BROWSER_REF_STALE`         | 编号所属快照已作废                                   | 重新取快照                 |
| `BROWSER_FRAME_BLOCKED`     | 编号落在未获准站点的内嵌框架里，拒绝操作             | 如实告知，不要重试         |
| `BROWSER_FIELD_SENSITIVE`   | 目标是敏感字段，拒绝代填                             | 已批文字第 14 条；转接管   |
| `BROWSER_NOT_FILE_INPUT`    | 上传的目标不是文件输入框本身，文件没有设上           | 重新取快照，找文件输入框   |
| `BROWSER_ORIGIN_BLOCKED`    | 闸门不放行：导航未发生，或拒绝在未放行站点上执行动作 | 已批文字第 15 条或发起授权 |
| `BROWSER_NAVIGATION_FAILED` | 连不上、超时等                                       | 如实告知                   |
| `BROWSER_ACTION_TIMEOUT`    | 动作在时限内没完成：元素不在、被遮挡或不可操作       | 重新取快照                 |
| `BROWSER_ACTION_FAILED`     | 动作、快照或读取出错（非超时），含浏览器中途退出     | 如实告知                   |
| `BROWSER_WAIT_TIMEOUT`      | 等待的条件在时限内没有满足                           | 如实告知                   |
| `BROWSER_CANCELLED`         | 调用方的取消信号已中止：没有执行，或在中途放弃       | 以失败结果返回，只带码     |

浏览器侦测与设置沿用搬入代码里的四个普通 `Error` 文本码：`BROWSER_SETTINGS_INVALID`、`BROWSER_SETTINGS_CONFLICT`、
`BROWSER_LOCK_UNAVAILABLE`、`BROWSER_EXECUTABLE_INVALID`。

## 7. 标签页归属

- 标签页归发起 `open` 的会话。别的会话看不见（`list`）、也操作不了（一律 `BROWSER_TAB_NOT_FOUND`）。
- 页面打开的新标签页（`target=_blank`、`window.open`）归来源页所属的会话。它不会出现在 `act` 的返回里，
  模型要用 `list` 发现它。实测带 `rel="noopener"` 的链接同样带有来源标识，同样归来源会话。
- 没有来源的页面（用户自己在这个浏览器里开的、上次会话恢复出来的）不登记，对任何会话都不可见，内核也不会关它。
- 用户手动关掉标签页后，它从登记里消失。

## 8. 启动、关闭与进程

- 启动参数表在 `launch-args.ts`，依据是 `spike-playwright.md`：驱动库默认参数全不要；带 `--user-data-dir`、
  `--remote-debugging-pipe`、`--silent-launch`、`--restore-last-session`；不带 `--enable-automation`、`--no-sandbox`、
  `--no-startup-window`、`--test-type`。不监听任何调试端口。P1 不隐藏 `navigator.webdriver`。
- 关闭：正常关闭 → 按 `--user-data-dir` 匹配进程轮询到零 → 超过 8 秒宽限期才强杀。不先发终止信号。
- 宿主进程退出：调试管道随宿主关闭，浏览器自己退出，不留孤儿（探针 `p8-host-death.mjs` 的结论；本包没有为此另写自动化用例）。
- 浏览器自己退出（用户关掉、崩溃）后登记清空，下一次 `open` 重新启动。
- 空闲回收（`idle-recycle.ts`，时限常量 `IDLE_RECYCLE_MS`，10 分钟）：
  - 判据：没有在途的调用，且距最后一次调用结束满时限。按会话的各方法与 `show`、`reveal` 都算调用；在途指已经轮到、
    真正在跑的那一段（取消之后还没收场的遗留工作也算）。有调用在途时不挂定时器，最后一个结束时重新起算。
  - `hold(work)`（P3 接管）把一段与浏览器无关的等待记为在途：工具层等用户在接管卡上作答的那一段包在里面，
    用户在浏览器里操作时内核看不到任何调用，不这样做就可能在用户登录到一半时回收浏览器。
  - 到点时先看页面上最近一次用户输入：距今不满时限就推迟到「那次输入 + 时限」再判。用户输入是任何页面（含内嵌
    框架）上可信的键盘按下、指针按下、滚轮，驱动层经初始化脚本加暴露的回调报给内核，只报「发生过」、不带内容，
    每份文档每秒至多一次；内核按收到的时刻记。指针移动不算（没人操作时浏览器也会补发）。驱动库自己的动作同样
    产生可信事件，但都早于调用结束，而到点时离调用结束已满时限，所以不起作用。依据见 `spike-playwright.md` 第 10 节。
  - 到点时有无归属的页面（没有来源、或来源不归任何会话的页面，含 `show` 开出的那一个）就不回收，顺延一个时限再查。
  - 回收走与 `close` 相同的正常关闭（等进程退出，宽限期逻辑不变），但不是终态：登记清空，旧标签页此后报
    `BROWSER_TAB_NOT_FOUND`，下一次 `open` 或 `show` 等被回收的那一份退完再重新启动。
  - 浏览器没在运行时不挂定时器；`close` 撤掉定时器。时钟与定时器经 `BrowserKernelOptions.timers` 注入（`now`、
    `set`、`clear`，同一个时间尺度），缺省是不拖住宿主退出的真实定时器。
- 交给用户（P3 接管卡上的「打开浏览器」，`reveal(sessionId, tabId): Promise<void>`）：按会话归属取标签页（不属于
  该会话或已不在报 `BROWSER_TAB_NOT_FOUND`），驱动页面的 `bringToFront` 激活它所在的窗口并选中它，带不到前台报
  `BROWSER_OPEN_FAILED`。不排在会话队列里（接管时会话里可能正有调用在途），不过站点闸门，浏览器没在运行时不启动。
  会抢焦点，只在用户点按钮时调用。做法的依据是 `spike-playwright.md` 第 9 节。
- 清除浏览数据（`clearData(): Promise<void>`，不带 `sessionId`，设置页用）：
  - 顺序：走与 `close` 相同的正常关闭（等进程退出，宽限期逻辑不变）→ 清空资料目录。正在启动的浏览器等它起来再关；
    被空闲回收的那一份还在退出的等它退完。浏览器没在运行时直接清空，不为此启动。期间记为在途，不做空闲回收。
  - 不是终态：登记清空，旧标签页此后报 `BROWSER_TAB_NOT_FOUND`，下一次 `open` 或 `show` 重新启动，资料是全新的。
  - 并发：从调用那一刻起，`open` 与 `show` 一律排在清除之后才启动浏览器，清空资料时没有浏览器在用它。清除开始时
    已经在进行的调用随浏览器关闭而失败（错误码取决于它停在哪一步，没有专门的码）。
  - 清空（`profile-wipe.ts` 的 `wipeProfile`）：删掉资料目录里的全部内容，目录本身留着；目录里的符号链接只删链接。
    动手前三道检查，任何一道不过就什么都不删：资料目录在 `dataDir` 之下（按字面路径）；按真实路径再比一次
    （资料目录是指向别处的符号链接也拒绝）；按 `--user-data-dir` 查不到还在用它的进程。两条路径都来自创建内核时的
    入参，不接受别的来源。
  - 失败：浏览器关不掉时不清空；关闭或清空失败时 `clearData` 以原始错误拒绝（没有错误码），不影响之后的启动。
    清到一半失败时，已删掉的不会回来，剩下的留在原处。内核已关闭时报 `BROWSER_CLOSED`。
  - 自带驱动的内核经 `BrowserKernelOptions.wipeProfile` 注入清空这一步，缺省什么都不删。
  - **Windows 未验证**：那里查不到进程（按没有进程处理），文件被占用时删除会失败。

## 9. 浏览器侦测

| 导出                                  | 用途                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------------- |
| `createBrowserDetector().status(p,v)` | 定位本机浏览器；`v` 为真时无界面启动一次确认能被驱动并取版本，结果按路径记在进程内 |
| `createBrowserSettings(docs)`         | 读写 `settings.json`（`{ revision, executable }`），乐观并发                       |
| `probeBrowser(executable)`            | 启动检测本身：走内核同一条启动路径，临时资料目录，结束后删除                       |

## 10. 本期没有做的

- 按会话回收闲置的标签页：只有整个浏览器的空闲回收（第 8 节），别的会话还在用时，闲置会话的标签页留着。
- 撤回已经交给浏览器的那一步：取消只让调用方立刻结算，在途的导航或动作仍跑到落地或超时（见第 2 节）。
- 等导航（`wait` 只支持文字与元素）。
- 截图、坐标点击、下载、对话框、拖拽。
- 经「点了才弹文件选择器」的按钮上传：上传只认文件输入框本身。
- 接管时把窗口带到前台。
- Windows 与 Linux 的真机验证；Windows 上关闭后不核对进程是否退出。
