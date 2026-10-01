import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  name: string;
  files?: readonly string[];
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const ORCHESTRATION = ['langchain', '@langchain/', 'ai', '@ai-sdk/', 'mastra', '@mastra/'];
const FORBIDDEN = ['electron', '@ant-design/x', '@ant-design/x-sdk', 'express', 'fastify'];
/**
 * 运行时依赖的点名清单。**加一个就要在这里写明为什么**——这条门禁存在的全部意义是
 * 让新长出来的依赖被人看见一次。
 *
 * `monaco-editor`：工作区、资料库和对话内嵌文件共用的只读文本预览。只在打开文本文件时
 * 动态加载，本地打包语言与 worker；代码类型和未知但可严格解码的文本不再局限于旧高亮表。
 *
 * `@streamdown/code` / `@streamdown/mermaid`：Streamdown 2.5 把代码高亮（Shiki）与
 * 图表渲染（Mermaid）拆成了插件包，主包只留插件接口。不装这两个的后果是**静默降级**：
 * 代码块照样渲染、只是一色的灰；`mermaid` 围栏照样显示、显示的是源码。
 *
 * `@topos/doctor`：**裸包名那一半刻意零 Node 依赖**（失败归因的判定与措辞，全是纯
 * 函数），诊断页正是它的消费者。不引它的话，「这次运行为什么停」这句话就得在界面
 * 里再写一遍——而判断各写一份的下场是同一台机器上两个客户端给出不同结论。
 * **`@topos/doctor/node` 不许引**：那一半 `spawn` 真进程，webview 里一崩就是白屏。
 *
 * `dayjs`：**antd 的 `DatePicker` 只认它**（`antd/es/date-picker` 的值类型就是 `Dayjs`），
 * 而定时任务那三格日期换成日历控件之后，界面这一侧得造得出、也读得回那个值。
 * 它本来就是 antd 自己的依赖，装在这里只是把它从传递依赖抬成直接依赖——pnpm 的
 * 严格 `node_modules` 下不抬就 `import` 不到。**用法被限死在民用字段上**
 * （`automation-time.ts` 的 `pickerDateOf` / `pickedDateTextOf`）：不碰 epoch、
 * 不碰 `toISOString()`，否则用户选的 3 月 1 日会在东八区被存成 2 月 28 日。
 *
 * `@topos/plugin-automation`：**界面第一次引一个 `@topos/plugin-*`**，因此这一格要说清
 * 它凭什么。这个包切了两个入口，而**只有 `.` 那一半进得了 webview**：
 *
 *  - **`.`** —— 触发形态、任务文档、`resolveLocalDateTime` 的夏令时裁决。纯形状与纯
 *    判定，一行 `node:` 都没有（它自己的 `.eslintrc` 与
 *    `test/package/browser-safe-entry.test.ts` 两道各挡一遍）。定时任务编辑页从前把
 *    这两样各手抄了一份——类型那份漂了编译器还说得上话，**换算规则那份漂了没有任何
 *    一处会响**，现象是"界面上写着九点半、实际在别的钟点跑"。
 *  - **`./node`** —— 读盘的 store、调度循环、工具与提示词注册、真机时区读取。它 import
 *    `node:` 内置，**界面一个字都不许引**。Vite 会把那些 externalize，一路编译通过，
 *    等到运行时才炸在用户屏幕上——所以"编译过"证明不了什么，挡它的是下面那条按 import
 *    说明符逐个比对的用例（那张表里只有裸包名，没有 `/node`）。
 *
 * `@topos/plugin-team`：**界面第二次引 `@topos/plugin-*`，而这一格与上一格正好相反
 * ——只有两个窄子入口 `./cursor` 与 `./member-ref` 进得来，裸包名进不来**。
 *
 *  - **`./cursor`** —— 黑板未读游标那一个模块，全部 import 都是纯类型，模块图闭包
 *    只有它自己（`topos-plugin-team/test/package/cursor-entry.test.ts` 钉住）。引它是
 *    为了让"还有几条没看"的判据**只有一份**：从前界面另抄了一份 `unreadCountOf`，
 *    而那份的注释声称"两份的一致性由宿主那条端到端用例守着"——**那是假话**，那条用例
 *    数的是运行时那一份，把界面这份的判据从 `>` 改成 `>=` 照样全绿。
 *  - **`./member-ref`** —— 成员 `ref` 的格式那一个模块（`memberRefOf` / `memberOfRef`），
 *    同样零运行时 import。引它的理由与上一条同构，而这一条是**修一条已经断掉的边界**：
 *    那个格式加团队限定之后，界面仍拿裸成员名去匹配名册——两人团队显示四张成员卡，
 *    而 `member:<团队>:<成员>` 被当人名摆到屏幕上。
 *  - **裸包名** —— `index.ts` 连着 `runtime.ts`（`node:path` / `node:url`）与
 *    `register.js` 的注册副作用。webview 里引它的失败形态与 `@topos/doctor/node`
 *    一模一样，是白屏。下面那张表里因此**只有子路径，没有裸包名**。
 *
 * `@topos/plugin-subagent`：**界面只引它的 `./session-id` 一个窄入口，裸包名一个字都不许引**
 * ——挡它的同样是下面那条按说明符比对的用例（那张表里只有窄入口，没有裸包名）。窄入口
 * 那份文件零依赖（`plugin-subagent/test/session-id.test.ts` 守着它一行 import 都没有），
 * 它只回答一件事：**某个子代理的日志叫什么**。界面需要这个答案，才点得开那份日志——
 * 读取本身走的是已有的 `session.replay`，没有新造任何控制面方法。替代方案只有一个，
 * 就是在界面里抄一份 `--sub-` 字面量，而那正是 `session-logs.ts` 与 `child.ts` 各写了
 * 一整段说不能干的事：改格式那天两端悄悄不认，而屏幕上没有任何破绽。
 *
 * `@topos/plugin-assistant-channels`：界面只消费连接器控制面的共享数据形状。入口导出的实现虽包含
 * Node 侧引擎，但 App 中全部是 `import type`，构建产物不会把实现带进 webview。
 *
 * `@topos/plugin-desktop-pet`：界面只消费 `./browser` 窄入口中的内置目录与当前动作结构。
 * 该入口不加载 Node 存储或安装工具；宠物身份和媒体资产由插件唯一持有，App 只负责呈现。
 *
 * `@nslide/sdk-react`：只在打开 PPTX 原件时动态加载的浏览器只读阅读器。SDK 与它的
 * `@nslide/sdk` 依赖都以固定 tarball 随仓归档，生产构建不读取开发机上的 nslide 工作树；
 * 入口不在首屏图中，真实 Chromium 用例约束 React 19 宿主下的导入和画布渲染。
 */
// 知识库只消费 /browser：界面声明、文件形状及链接索引均为无运行时 import 的纯函数。
const ALLOW = [
  '@nslide/sdk-react',
  '@topos/plugin-wiki',
  '@streamdown/code',
  '@streamdown/mermaid',
  '@tiptap/core',
  '@tiptap/extension-placeholder',
  '@tiptap/pm',
  '@tiptap/react',
  '@tiptap/starter-kit',
  '@topos/core',
  '@topos/ui', // 通用浏览器 UI 基础包，插件与 app 共用。
  '@topos/plugin-assistant-channels',
  '@topos/doctor',
  '@topos/plugin-automation',
  '@topos/plugin-desktop-pet',
  '@topos/plugin-mcp', // 仅共享连接器目录与授权状态类型，不加载提供方或 Node 运行时。
  '@topos/plugin-subagent',
  '@topos/plugin-team',
  '@topos/plugin-trajectory',
  'antd',
  'dayjs',
  /*
   * 图标：**Phosphor 是唯一一套，lucide 已下线。**
   *
   * 换掉 lucide 的理由不是长相，是**结构**：Phosphor 有六档字重与 `fill` 变体，
   * 而 lucide 是固定描边的几何图形。苹果在侧栏与标签栏用 `.fill` 表达选中——
   * 那是「状态不只靠颜色」的标准做法，用加重描边近似的话，「更粗」与「字重更重」
   * 在视觉上是同一个信号，区分度弱得多。
   *
   * 迁移覆盖 5 个包、111 个文件、135 个图标，映射逐条对着 Phosphor 的真实导出核过。
   * **两套并存过一小段**（只在导航层试点），那不是终态，现在全仓只剩这一套。
   *
   * `@topos/experts` 不在迁移范围内：那是照抄进来的第三方资产。
   */
  '@phosphor-icons/react',

  /*
   * `mermaid` / `shiki`：**两份插件接口由本包自己实现**（`shared/ui/lazy-mermaid-plugin.ts`、
   * `lazy-code-plugin.ts`），好让 mermaid 与 shiki 核心画图 / 上色时才加载。原插件包在
   * 文件开头静态引入它们，于是一共约 820 KB（未压缩）进了首屏主包，而多数会话用不上。
   * 版本对齐原插件包已经解析的那一份，没有多装任何东西——pnpm 的严格 `node_modules`
   * 下不抬成直接依赖就 `import` 不到。
   */
  'mermaid',
  'monaco-editor',
  'shiki',

  'react',
  'react-dom',
  'streamdown',
];

const runtime = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
];

const banned =
  (list: readonly string[]) =>
  (name: string): boolean =>
    list.some((item) => (item.endsWith('/') ? name.startsWith(item) : name === item));

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

function mentions(text: string, moduleName: string): boolean {
  const quoted = `['"\`]${moduleName.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}(/[^'"\`]*)?['"\`]`;
  return new RegExp(quoted).test(text);
}

describe('依赖与层边界', () => {
  it('运行时依赖不含 Electron / antd-x / 编排框架', () => {
    expect(runtime.filter(banned([...ORCHESTRATION, ...FORBIDDEN]))).toEqual([]);
  });

  it('运行时依赖是点名白名单', () => {
    expect([...runtime].sort()).toEqual([...ALLOW].sort());
  });

  it('files 只含 dist', () => {
    expect([manifest.name, manifest.files]).toEqual(['@topos/app', ['dist']]);
  });

  /**
   * 这一条按"提到没提到"扫，因此**连字符串拼出来的模块名也拦得住**。
   *
   * `@topos/core` 不在这张表里：它有合法的子入口（`/protocol`、`/observability`），
   * 而这种扫法分不出裸包名与子路径——原先那个「提到 core 但没提到 protocol」的近似
   * 有个明摆着的漏洞：一个文件只要在注释里写过一次 protocol，它再 import 裸包名就
   * 查不出来了。那一条改由下面按 import 说明符逐个比对的用例守，判据严格得多。
   */
  it('源码不 import @topos/cli、@topos/host、node:fs（含拼出来的模块名）', () => {
    const offenders = filesUnder(srcRoot)
      .map((file) => ({ path: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }))
      .flatMap((file) => {
        const hits = ['@topos/cli', '@topos/host', 'node:fs', '@tauri-apps/plugin-fs'].filter(
          (name) => mentions(file.text, name),
        );
        return hits.length === 0 ? [] : [`${file.path}: ${hits.join(' ')}`];
      });
    expect(offenders).toEqual([]);
  });

  /**
   * **界面引得动的 `@topos/*` 入口是一张点名表。**
   *
   * 上面那条按"提到没提到"扫，因此对注释里的反引号无能为力，也就只能用
   * 「提到 `@topos/core` 但没提到 `@topos/core/protocol`」这种近似——一个文件
   * 只要在注释里写过一次 protocol，它再 import 裸包名就查不出来了。
   *
   * 这一条改扫**真正的 import 说明符**（`from '…'` / `import('…')`），因此可以
   * 严格逐个比对。少了它，`@topos/doctor/node`（真 `spawn` 进程的那一半）混进来
   * 不会有任何东西报错，而 webview 里的失败形态是白屏。
   */
  it('@topos/* 的 import 说明符逐个在白名单里', () => {
    /*
     * `@topos/core/plugin-commands` 是斜杠命令的声明、`{args}` 展开与重名裁决。
     * 它进这张表消掉的是 `src/slash.ts` 里一份**刻意的镜像**——同一套四条边界从前
     * 在桌面端与命令行各写一份，分叉的现象是同一条命令展开成两段不同的文本，
     * 而没有任何一处会红。
     *
     * **它引得动，靠的不是它名字里有 `plugin`**：那个包名下的 `loader.ts` /
     * `trust.ts` 正是读盘的路。这一格成立的全部前提是 `commands.ts` 的模块图闭包
     * 只有它自己与 `plugin/types.ts`，守在 core 的
     * `test/package/browser-safe-entries.test.ts`。**不许把 `@topos/core/plugin`
     * 或根入口加进来。**
     *
     * `@topos/plugin-automation` 同理，而它那条线更细：**只有裸包名在表上，`./node`
     * 不在**。那一半读盘、起调度循环、注册工具，import 的是 `node:` 内置；webview 里
     * 引它的失败形态与 `@topos/doctor/node` 一模一样，是白屏。**它进不了上面那条按
     * "提到没提到"扫的用例**——那条只认 `@topos/cli` / `@topos/host` / `node:fs` 三个
     * 名字，而 `@topos/plugin-automation/node` 里一个都没有；这里逐个比对说明符，是
     * 挡住它的唯一一道。
     */
    /*
     * `@topos/plugin-subagent/session-id` 与 `@topos/plugin-automation` 恰好相反：
     * **那个包在表上的是窄入口，裸包名不在**。裸包名 `.` 那一半 import `@topos/core`
     * 的根入口与 `@topos/plugin-work`，还带 `register.js` 的注册副作用——它进 webview
     * 的失败形态与 `@topos/doctor/node` 一模一样，是白屏。窄入口那份零依赖，理由与
     * 它守着的那件事写在本文件头上。
     */
    const allowed = new Set([
      '@topos/core/protocol',
      '@topos/core/observability',
      '@topos/core/plugin-commands',
      '@topos/plugin-assistant-channels',
      '@topos/core/thinking',
      '@topos/doctor',
      '@topos/plugin-automation',
      '@topos/plugin-desktop-pet/browser',
      '@topos/plugin-mcp/connectors',
      /*
       * **两个插件包在这张表上都只有子路径，裸包名一个都不在。** 理由同源：那两份
       * `index.ts` 各自连着 `node:` 内置与 `register.js` 的注册副作用，webview 引进去
       * 的失败形态是白屏；而这两个子路径一个是游标模块、一个是会话标识，全部 import
       * 要么纯类型、要么零依赖。**别把裸包名加进来。**
       */
      '@topos/plugin-subagent/session-id',
      '@topos/plugin-team/cursor',
      // 协作页入口的模块图只有 React、UI 组件与宿主 RPC 契约，不引入 `./node`。
      '@topos/plugin-team/surface/entry.js',
      '@topos/plugin-wiki/browser',
      /*
       * 插件页的**元数据**（名字、图标、布局）取这两个 `browser` 出口：文件里一个 import
       * 都没有，是纯常量。页面组件本身按需加载（`app/routing/plugin-surfaces.ts`）。
       */
      '@topos/plugin-team/browser',
      '@topos/plugin-automation/browser',
      '@topos/plugin-wiki/surface/entry.js',
      '@topos/plugin-trajectory/surface/entry.js',
      '@topos/plugin-automation/surface/entry.js',
      '@topos/plugin-automation/surface/diagnostics/entry.js',
      /*
       * 第二个窄子入口。**同样只有子路径在表上**：成员 `ref` 的格式（造 + 解）住在那一个
       * 模块里，全部 import 都是纯类型。界面引它，是为了让那个格式**只有一份**——上一轮
       * 断掉正是因为它没有唯一归属：造在运行时、解在界面自己拼的字符串里。
       */
      '@topos/plugin-team/member-ref',
    ]);
    const offenders = filesUnder(srcRoot).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const specifiers = [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)]
        .map((match) => match[1] ?? '')
        .filter((name) => name.startsWith('@topos/'));
      return specifiers
        .filter((name) => !allowed.has(name) && !name.startsWith('@topos/ui/'))
        .map((name) => `${path.relative(packageRoot, file)}: ${name}`);
    });
    expect(offenders).toEqual([]);
  });

  it('连接器契约只通过纯类型导入和导出共享，不加载 MCP 运行时', () => {
    const offenders = filesUnder(srcRoot).filter((file) => {
      const text = readFileSync(file, 'utf8').replace(
        /(?:import|export)\s+type\s*\{[^}]*\}\s*from\s*['"]@topos\/plugin-mcp\/connectors['"];?/gu,
        '',
      );
      return text.includes('@topos/plugin-mcp');
    });
    expect(offenders).toEqual([]);
  });

  it('版本常量与清单一致', async () => {
    const { APP_VERSION } = await import('@/shared/lib/version.js');
    const pkg = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(APP_VERSION).toBe(pkg.version);
  });
});
