# R37：处理记录展开闪烁诊断

日期：2026-12-01。源码基线：`ce4376a6ef3e79f7cd55ca06325ad6c51992fe7f`。

## 状态与结论

**已证实静态历史内容增高会触发虚拟器强制贴底；尚未完成 Chromium / WebKit 画面复现，不能把它认定为用户所述闪烁的唯一根因。**

根因候选位于 `packages/topos-app/src/features/conversation/ui/transcript/use-transcript-virtualizer.ts:184`：高度测量更新后的 effect 仅根据旧视口是否位于底部判断是否跟随，并在第 191 行设置 `pane.scrollTop = pane.scrollHeight`。该路径没有区分用户展开历史内容与运行中的追加内容。没有新消息帧、动画或网络请求时，也能触发滚动。

本次没有修改产品代码、提交或主动写入 `.git` / Sumi 状态目录。临时实验通过标准输入执行，在内存中转译现有源码；没有把实验替代代码写回产品文件。浏览器尝试使用独立临时缓存。

## 任务边界

### 支持

- 仅诊断已完成历史助手回复的外层处理记录、内层思考和工具行展开。来源：用户选择。
- 使用合成数据、只读源码实验与诊断文档；不读取真实会话。来源：用户选择。

### 不处理

- 不修复产品，不改外观、文字、依赖、守卫，不提交，不写 `.git` 或 Sumi 状态目录。来源：用户选择。

### 可接受的异常

- 环境不能运行浏览器时，分别报告已证实的源码机制、模拟实验结果与尚未验证的画面行为。来源：默认假定。

### 兼容范围

- 目标验证引擎为 Chromium 与 WebKit；包含普通和减少动态效果模式。两者画面验证均未完成。来源：用户选择。

### 人工兜底

- 需要允许启动浏览器并监听本地端口的执行环境；无需真实会话或凭据。来源：默认假定。

## 复现尝试与环境证据

使用应用包现有 Playwright 1.62.1 和 Vite，计划以虚拟入口加载真实 `TranscriptPane`，只传 `phase: 'idle'`、`historicalStatuses: ['ok']` 和合成思考、工具、正文数据。

1. 本地夹具服务监听失败：`listen EPERM: operation not permitted 127.0.0.1`。
2. 单独尝试 Chromium：`mach_port_rendezvous_mac.cc:159`，`bootstrap_check_in ... Permission denied (1100)`，进程以 `SIGTRAP` 退出。
3. 单独尝试 WebKit：`pw_run.sh` 中原生进程 `Abort trap: 6`，退出码 134，尚未创建页面。
4. Ego 浏览器入口同样无法启动，出现系统 XPC 服务连接无效并返回 `Failed to start ego lite`。

因此没有逐帧截图、真实布局高度序列或绘制时间线；没有使用其它浏览器的结果冒充 WebKit 结果。

诊断夹具文件创建也被 Sumi 编辑钩子拦截：要求先执行 `sumi boundary confirm`。该命令写状态，与本次用户约束冲突，未执行。会话已询问是否允许最小例外；未获回答不能视为批准。本报告不使用已有的其它修复边界文件冒充本次诊断授权。

## 第一个假设及实验

首个假设：外层展开后，子组件因重复挂载而重放入场动画，造成闪烁。

### 生命周期隔离实验

通过 esbuild `write: false` 在内存中打包真实 `TurnProcessSummary.tsx`，React 19 / jsdom 挂载合成子组件，以 effect 计数挂卸载、比较 DOM 引用。没有 StrictMode 双调用；CSS 在此实验中被忽略，因此不能由它推断绘制或动画。

| 操作       | 挂载累计 | 卸载累计 | 节点情况        |
| ---------- | -------: | -------: | --------------- |
| 首次展开   |        1 |        0 | 子节点存在      |
| 父级重渲染 |        1 |        0 | 同一个 DOM 节点 |
| 收起       |        1 |        1 | 原节点离开文档  |
| 再次展开   |        2 |        1 | 新 DOM 节点     |

实验退出码 0。它证伪了“该组件的一次展开或普通父级重渲染必然反复挂卸载”的子假设；没有证伪真实虚拟化窗口变更造成的卸载，也没有完成动画禁用对照。首个完整假设仍未获浏览器实验证实或完全证伪。

源码对应：`TurnProcessSummary.tsx:42` 条件挂载外层内容；`packages/topos-ui/src/shared/ui/ProcessShell.tsx:157` 条件挂载内层详情。开合触发的正常首次挂载本身不等同于闪烁。

`turn-process-summary.module.css:60` 的内容区没有高度/透明度动画；`packages/topos-ui/src/shared/ui/process-card.module.css:142` 是箭头旋转过渡，第 153 行的内容区同样没有高度动画。`ProcessCard.tsx` 给思考正文传 `live = !row.frozen`；定稿内容不传流式动画标志。以上只是局部源码排查，不能代替实际 computed style 检查。

## 强制滚动机制实验

通过 esbuild 在内存中转译真实 `use-transcript-virtualizer.ts`，使用 React `act`、jsdom、可控 ResizeObserver。模拟浏览器滚动范围截断；没有复制该 Hook 的算法。

初始条件：一个静态轮次，已测总高 1000px，视口高 600px，贴底位置为 400px。随后只把滚动内容高度变成 1400px，向真实 ResizeObserver 回调输入该轮次新的 `borderBoxSize.blockSize: 1400`。

实际输出（退出码 0）：

```json
{
  "initial": { "top": 400, "size": 1000 },
  "after": { "top": 800, "size": 1400 },
  "writes": [{ "assigned": 1400, "from": 400, "to": 800 }]
}
```

调用链：

1. `use-transcript-virtualizer.ts:250` 的 ResizeObserver 收到轮次高度。
2. 第 230 行保存测量，第 240 行更新版本，重算布局总高。
3. 第 184–185 行根据旧总高及旧视口判定之前贴底。
4. 第 191 行强制写滚动位置；模拟滚动范围把 1400 截到最大可滚位置 800。

本实验能证明“单纯历史内容增高也会强制滚动”，不能证明浏览器实际绘制发生先出现再消失、全块重挂载或 ResizeObserver 回环。输入高度是控制变量，并非浏览器实测值。

追加单变量对照（下方归档探针已实际运行，4 组断言通过，退出码 0）：

| 实现与位置                           | 增高前 scrollTop | 增高后 scrollTop | 增高后滚动写入 |
| ------------------------------------ | ---------------: | ---------------: | -------------- |
| 原实现、贴底                         |              400 |              800 | 1 次           |
| 原实现、离底阅读                     |              100 |              100 | 0 次           |
| 仅在内存禁止初始化后的贴底写入、贴底 |              400 |              400 | 0 次           |
| 同一内存对照、离底阅读               |              100 |              100 | 0 次           |

这将隔离实验中的 400px 跳动归因到第 191 行的滚动写入，而不是测量本身；不外推为真实浏览器已复现闪烁。

### 可重复的内存探针

在仓库根执行 `node --input-type=module`，将下列代码送入标准输入。只读产品源码；对照变异仅改变内存字符串，不写源文件。`suppress` 只用于归因实验，不是可直接采用的产品修复：它会同时关闭正常内容追加跟随。

```javascript
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
const req = createRequire(path.resolve('packages/topos-app/package.json'));
const es = createRequire(req.resolve('vite'))('esbuild');
const { JSDOM } = req('jsdom');
const React = req('react');
const { createRoot } = req('react-dom/client');
const { act } = React;
const source = await readFile(
  'packages/topos-app/src/features/conversation/ui/transcript/use-transcript-virtualizer.ts',
  'utf8',
);
for (const suppress of [false, true]) {
  for (const history of [false, true]) {
    const needle = 'initializedRef.current = true;\n    pane.scrollTop = pane.scrollHeight;';
    assert.ok(source.includes(needle));
    const input = suppress
      ? source.replace(
          needle,
          'if (!initializedRef.current) pane.scrollTop = pane.scrollHeight;\n    initializedRef.current = true;',
        )
      : source;
    const output = await es.transform(input, { loader: 'ts', format: 'cjs' });
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', output.code)(req, mod, mod.exports);
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://127.0.0.1' });
    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      HTMLElement: dom.window.HTMLElement,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    const observers = [];
    globalThis.ResizeObserver = class {
      constructor(cb) {
        this.cb = cb;
        observers.push(this);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    let api,
      height = 1000,
      top = 0;
    const writes = [];
    const pane = document.createElement('div');
    Object.defineProperties(pane, {
      clientHeight: { get: () => 600 },
      scrollHeight: { get: () => height },
      scrollTop: {
        get: () => top,
        set: (value) => {
          const previous = top;
          top = Math.max(0, Math.min(value, height - 600));
          writes.push({ assigned: value, from: previous, to: top });
        },
      },
    });
    pane.getBoundingClientRect = () => ({ top: 0 });
    const canvas = document.createElement('div');
    canvas.getBoundingClientRect = () => ({ top: -top });
    const keys = ['fixture'];
    const estimateSize = () => 1000;
    function Fixture() {
      api = mod.exports.useTranscriptVirtualizer({ keys, estimateSize });
      api.setPane(pane);
      api.setCanvas(canvas);
      return null;
    }
    const root = createRoot(document.getElementById('root'));
    await act(async () => root.render(React.createElement(Fixture)));
    assert.equal(top, 400);
    if (history) {
      top = 100;
      await act(async () => observers[1].cb([]));
    }
    const before = top;
    writes.length = 0;
    height = 1400;
    await act(async () =>
      observers[0].cb([
        { target: { dataset: { virtualIndex: '0' } }, borderBoxSize: [{ blockSize: 1400 }] },
      ]),
    );
    assert.equal(api.totalSize, 1400);
    assert.equal(top, history ? 100 : suppress ? 400 : 800);
    console.log(JSON.stringify({ suppress, history, before, after: top, writes }));
    await act(async () => root.unmount());
    dom.window.close();
  }
}
```

## 真实入口与其它待排查路径

- `AppTranscript.tsx:742` 挂载处理记录；展开只更新组件本地 state，没有直接请求轮次详情的代码。
- `ProcessShell.tsx:129` 更新内层本地展开选择；第 157 行渲染内容。思考和工具行共用此折叠壳。
- `AppTranscript.tsx:356` 的虚拟轮次容器使用按轮次身份组织的 key 和位移。是否因滚动后离开可见窗口而真正卸载，需要 MutationObserver / DOM 身份记录验证，不能由稳定 key 直接排除。
- 真实工作区还有第二套跟随：`ConversationWorkspace.tsx:544` 挂 `ScrollToLatest`；`scroll-pin.ts:50` 的 ResizeObserver 观察滚动容器及其首个子元素，回调第 39 行调用 `followPinned`。第 3–5 行最终写 `scrollTop`。这条路径也不读取会话运行相位；尚未与虚拟器组合实验。
- `wallpaper-surfaces.css:94–103` 在壁纸开启时给带 `data-wallpaper-surface` 的元素设置 backdrop blur；`AppTranscript.tsx:739` 给助手正文挂该属性。尺寸变化涉及滤镜表面重绘，但没有 GPU/像素证据，不能排除或归责于滤镜。
- 本次未实际执行高度过渡/减少动态效果对照、懒加载回落观察、网络请求计数及滚动锚定开关对照。

## 下一轮判别实验

在允许浏览器运行的环境中用真实 `TranscriptPane` 加 `ScrollToLatest`、真实壁纸样式，合成至少两条已结束回复，不注入真实插件标识或真实内容。

1. 分别打开外层处理记录、第一条思考、工具、第二条思考；每次操作前确认目标在视口内，避免自动化点击自带滚动污染证据。
2. 单独覆盖刚好贴底、有滚动条贴底、离底阅读三种位置；记录操作前状态与相位。
3. 在点击前安装 MutationObserver；为 DOM 节点分配 WeakMap 身份，记录新增/移除、`aria-expanded`、内容节点存在性。
4. 每个 requestAnimationFrame 记录内容高度、滚动高度、`scrollTop`、折叠头视口坐标、computed opacity/display/visibility，以及 `document.getAnimations()`；同时记录 ResizeObserver 回调与滚动写入栈。
5. 逐帧截图/录制，比较正常与减少动态效果；只禁用动画一次，再只禁用两套自动跟随一次，再只关闭 backdrop-filter 一次。每轮只改变一个变量，不改源文件，可在夹具内拦截或在 Vite 内存转换中实施。
6. 记录 fetch/XHR 与动态模块请求；有代码块的冷加载独立于纯段落场景，防止把高亮重排误当折叠闪烁。
7. Chromium / WebKit 各跑同样输入；浏览器 WebKit 通过后仍需 WKWebView 真机核对半透明背景。

## 建议修复方向（以浏览器确认结果为前提）

若强制贴底与画面跳动对应，应在滚动策略中区分用户展开历史内容与新内容追加：保留当前阅读锚点，让真实追加消息、明确“滚动到最新”和发送新消息继续跟随。必须同时检查虚拟器与 `watchPinned` 两个写入者；只删其中一个写入不能认为已修复。

先用证据确定策略归属，避免给每个过程卡重复维护滚动状态。没有滤镜隔离证据之前，不建议移除毛玻璃；没有透明度动画证据之前，不建议用保活 DOM 或额外延时掩盖问题。

## 回归测试与变异检验思路

- 真实浏览器行为测试：历史轮次外层/思考/工具展开后，折叠头阅读锚点保持，内容持续可见且不存在中途卸载或透明度归零；断言几何与连续性，不断言文案或颜色。
- 同时覆盖底部、离底、内容由短变长、超长轮次跨虚拟化窗口、连续开合、键盘操作、窄窗、亮暗和减少动态效果。
- 保护相反行为：运行中追加、用户发送新消息及显式回到底部仍正常跟随；图片和代码块异步增高不丢阅读锚点。
- 变异 A：恢复历史展开后的无条件贴底，锚点测试必须失败。
- 变异 B：仅恢复另一套跟随器，组合入口测试必须失败，验证不存在漏掉的第二写入者。
- 变异 C：制造展开子树换 key，连续性测试必须失败。
- 变异 D：注入短暂隐藏或高度归零再恢复，逐帧测试必须失败，避免仅检查最终展开状态。
- 变异 E：关闭所有自动跟随，运行中追加/显式回底测试必须失败，避免把新回归当作修复。

上述回归与变异均是后续要求，本次没有声称已实现或通过。由于环境和状态写入限制，本次未运行 Sumi `run check`，未完成双引擎验收，R37 视觉根因仍待确认。
