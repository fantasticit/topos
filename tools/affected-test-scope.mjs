import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * 随包分发的资产目录：内置提示词节的正文、内置技能与预制专家的整棵资产树。
 *
 * **它们不进本仓的加载链**——没有一行被 `import()`，改它们不会改变任何下游包里
 * 本仓代码的行为，因此不走运行时反向依赖那条扩散（那条按 `import` 关系画）。
 * 注意这**不等于说它们是纯数据**：`packages/topos-experts/assets/` 下有两百多个
 * 可执行源文件，由**模型**经 `Bash` 跑起来（那笔明知的代价摊在 `topos-experts`
 * 的 `src/index.ts` 上）。真正咬着资产内容的是 `ASSET_AUDIT_TESTS` 那几份用例，
 * 它们隔着包边界读盘或逐字比对正文，靠下面那张表单独带出来。
 *
 * 这两个目录之外的 Markdown 一律按说明文档处理。
 */
const RUNTIME_ASSET_DIRECTORIES = ['prompts/', 'assets/'];
/**
 * 隔着包边界读别人**源码**的审计用例，按消费方登记。资产那条走下面的
 * `ASSET_AUDIT_TESTS`，两张表在 `auditTestsByConsumer` 里合并成同一份定向清单。
 */
export const SOURCE_AUDIT_TESTS = new Map([
  [
    '@topos/app',
    [
      'test/tool-labels.test.ts',
      'test/plugin-display-vocabulary.test.ts',
      'test/kernel-plugin-registers-parity.test.ts',
      'test/user-stop-reason-single-source.test.ts',
      'test/vite-plugin-host.test.ts',
    ],
  ],
  [
    '@topos/core',
    [
      'test/session/model-visible.test.ts',
      'test/package/command-tool-vocabulary.test.ts',
      'test/package/windows-hide.test.ts',
    ],
  ],
  ['@topos/doctor', ['test/package/single-sandbox-probe.test.ts']],
  ['topos-desktop', ['test/brand-name.test.ts', 'test/page-credentials.test.ts']],
]);
/**
 * 隔着包边界读别人资产的那几条真实消费关系，按**资产目录前缀**登记。
 *
 * 资产不扩散到运行时反向依赖，但这几条必须留着：它们全都**不报错**，漏跑的现象是
 * 消费方那份用例红在 `main` 上——而本仓没有 CI 门禁，pre-push 是唯一那道闸。
 */
const ASSET_AUDIT_TESTS = new Map([
  [
    // 界面那张镜像表逐字比对 `profession` 与整份名单，命令行的 `expert` 系列点名 researcher。
    'packages/topos-core/assets/experts/',
    [
      ['@topos/app', ['test/agent-identity.test.ts']],
      ['@topos/cli', ['test/commands/asset.test.ts']],
    ],
  ],
  [
    // 内置技能的目录名就是 `skill list` 里的那一行。
    'packages/topos-plugin-skill/assets/skills/',
    [['@topos/cli', ['test/commands/skill.test.ts']]],
  ],
  [
    // 预制专家的正文要走完六段才到模型，宿主那条用例咬着正文里的一句。
    'packages/topos-experts/assets/',
    [['@topos/host', ['test/prebuilt-expert-persona.test.ts']]],
  ],
]);
const REQUIRE_EXPLICIT_LONG_COVERAGE = new Set(['@topos/app']);
const AUTO_TARGET_TEST_PACKAGES = new Set(['@topos/app']);
const INTENTIONAL_FULL_COVERAGE_ENTRIES = [
  'packages/topos-app/vitest.config.ts',
  /*
   * **根组件与它下面那两块高耦合界面**：改它们跑完整回归是诚实的，不是偷懒。
   */
  'packages/topos-app/src/AppSidebar.tsx',
  'packages/topos-app/src/app-sidebar.module.css',
  'packages/topos-app/src/AppTranscript.tsx',
  'packages/topos-app/src/app-transcript.module.css',
  /*
   * `App.tsx` 是界面的组合根，**51 份用例引用它**（`grep -rl "@/App\.js" test/`——其中 46 份是
   * 静态 `from '@/App.js'`，另外 5 份共 6 处 `await import('@/App.js')`（`team-catalog` 里有
   * 两处，其余四份各一处），两种都真的渲染它；46 + 5 = 51，两组互不相交）。
   * 给它编一份「精确」的 51 条清单是自欺：那份清单与「整包」之间没有实质差别，却多出一处
   * 每次加用例都要记得同步、忘了也不会有任何东西报错的地方。与上面 `AppSidebar` /
   * `AppTranscript` 同一档——改到骨架就该付整包的钱。
   *
   * 它进这张表会让 `affected-tests.test.ts` 那条用例红——那条拿 `App.tsx` 当「未分类」的
   * 样例。它要的是「未分类文件会被报出来」这个性质，**样例换一个就行**（已换成
   * `AgentIcon.tsx`）。
   *
   * **这一格 rebase 时被登记过两遍**（main 一份、本分支一份，各带一段论证）。`Set` 会
   * 去重所以没出乱子，但两段注释各说一半、谁也不知道另一半在——与 `new Map` 那侧
   * 「后来者静默胜出」是同一个病。下面那道守卫就是为此加的。
   */
  'packages/topos-app/src/App.tsx',
  /*
   * 下面两个原本被登记进 `TARGETED_TESTS_BY_FILE`，判据是「没有任何测试直接 import 它们」
   * ——**那个判据是错的**，它问的是「谁 import」而不是「谁执行」：
   *
   * - `use-workspace-files.ts`：`App.tsx` 里 `useWorkspaceFiles(bridge, workspaceId)` 是
   *   **无条件调用**（没有任何分支包着它），凡渲染 `App` 的用例都执行这个 hook 的函数体。
   * - `app-shell-props.ts`：**纯类型文件**，零运行时声明（全文只有 `export interface
   *   ShellProps` 与一串 `import type`）。没有任何用例「执行」得到它，它的约束面是
   *   `AppShell` 的入参契约，而那是每一份渲染 `App` 的用例都构造的东西。
   * - `ComposerDock.tsx`：`AppShell.tsx` 里 `const composer = <ComposerDock … />` 是
   *   **无条件构造**，同理。这一条是另一条分支合并进来时纠正的，与上面两条同源。
   *
   * 三个都属于「改到骨架」，与 `App.tsx` 同一档。**同一个文件不该同时出现在两张表上**，
   * 所以精确表里对应的那三行一并删掉了。
   */
  'packages/topos-app/src/use-workspace-files.ts',
  'packages/topos-app/src/app-shell-props.ts',
  /*
   * 下面三个是**同一条判据的后三格**——上面那次改判只走了两格就停了，而这三个的
   * 调用点同样是无条件的，「精确清单」在它们身上都是假的：
   *
   * - `ComposerDock.tsx`：`AppShell.tsx` 无条件构造 `<ComposerDock …/>`，且它下面两个
   *   分支（launchpad 与另一支）**都**渲染 `{composer}`。凡渲染 `App` 的 51 份用例都执行它。
   *   这一格此前只登记 1 份，**而那是个能漏掉真回归的洞**：`ComposerDock` 里
   *   `<ComposerQueue {...props.queue} />` 与 `onUpload: props.actions.uploadFile` 两处接线
   *   只在它这一层存在，删掉任意一处，被登记的那份用例全绿，而真会红的
   *   `session-queue-wire.test.tsx` / `composer-attach.test.tsx` 都不在表上。
   *   `targetedTestsForFile` 是「登记了就以登记为准」，没有兜底。
   * - `file-picker.ts`：`AppComposer.tsx:227` 的 `fileNeedle(draft)` 在组件体里、该组件
   *   任何提前返回之前。
   * - `workspace-files.ts`：`ComposerDock.tsx:124` 的 `files={composerFilesOf({…})}`。
   *
   * **后两个的条件不是「无条件」，是「路由落在 launchpad / transcript」**——`ComposerDock`
   * 组件体第 84 行有 `if (placement === 'hidden') return null;`，而 `composerPlacementOf`
   * 除这两条路由外一律给 `'hidden'`。这道闸排在上面两个调用点**之前**，所以「凡渲染 `App`
   * 的都执行它们」是假的。
   *
   * 举证也得按格分开，别拿一格的数字当三格的：
   *
   *  - `ComposerDock` 那格用覆盖率量——`library-reveal.test.tsx` 与输入框毫无关系，
   *    照样跑掉它 66.19% 的语句（它进得了函数体，只是在那道闸上返回了）。
   *  - 后两格得用探针（在函数体第一行 throw）量，覆盖率会骗人：同一次里
   *    `workspace-files.ts` 有 20.83%、`file-picker.ts` 有 19.04%，**而那两个函数一次都
   *    没被调用**，那点数字全来自模块顶层。六份抽样的探针结果：`session-queue-wire` /
   *    `composer-busy` / `summon-composer` / `app.behavior` 四份执行到，`library-reveal` /
   *    `workspace-switch` 两份没有（后者路由不落在那两条上）。
   *
   * 门槛照样远高于原先登记的那 2 份——**「谁真的执行它」这个判据一旦当真，三格都是整包。**
   */
  'packages/topos-app/src/ComposerDock.tsx',
  'packages/topos-app/src/file-picker.ts',
  'packages/topos-app/src/workspace-files.ts',
];

/** 整包表里重复了的项。**导出给用例钉住**，与下面那道加载期自检同一个函数。 */
export function duplicatedCoverageFiles(entries) {
  return [...new Set(entries.filter((file, index) => entries.indexOf(file) !== index))];
}

/*
 * **这张表此前一点保护都没有。**
 *
 * `new Set` 对重复项是静默去重——连「后来者胜出」都谈不上，两段各写一半的论证就那么
 * 并排躺着，谁也不报错。`App.tsx` 真的这么躺过一次（`main` 一份、另一条分支一份，
 * rebase 把两份都留下了，是评审逐条数出来才发现的）。
 *
 * 判据落在构造 `Set` **之前**——构造完就没有「重复」这回事了，任何断言都只能断到去重
 * 后的结果上，整个测试面都看不见。所以它得在模块加载时就抛。
 */
const duplicatedCoverage = duplicatedCoverageFiles(INTENTIONAL_FULL_COVERAGE_ENTRIES);
if (duplicatedCoverage.length > 0) {
  throw new Error(
    `INTENTIONAL_FULL_COVERAGE_FILES 有重复项：${duplicatedCoverage.join('、')}。` +
      `new Set 会静默去重，重复那几项各自带的论证注释会并排躺着谁也不报错；请合并成一条。`,
  );
}
const INTENTIONAL_FULL_COVERAGE_FILES = new Set(INTENTIONAL_FULL_COVERAGE_ENTRIES);
const PROJECT_SKILL_PREFIXES = [
  '.agents/skills/',
  '.claude/skills/',
  '.cursor/skills/',
  '.cursor/rules/',
];
const TARGETED_TEST_ENTRIES = [
  ['tools/affected-push-git.mjs', ['affected-tests.test.ts']],
  ['tools/affected-test-scope.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.d.mts', ['affected-tests.test.ts']],
  ['tools/affected-tests.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.test.ts', ['affected-tests.test.ts']],
  ['tools/project-skills.d.mts', ['project-skills.test.ts']],
  ['tools/project-skills.mjs', ['project-skills.test.ts']],
  ['tools/project-skills.test.ts', ['project-skills.test.ts']],
  [
    'packages/topos-app/src/moment-text.ts',
    ['test/session-replay-view.test.ts', 'test/transcript-time.test.tsx'],
  ],
  /*
   * 线上信封的形状与那一关逐字段重建（`client-envelope.ts`），以及吃这些信封的 reducer
   * （`live-state.ts`）。**此前一条都没登记**，于是改它们时只能整包回归。
   *
   * 挑的是**真正走这条路**的那几份：四档信封各有一份守着（相位与未决名单、批量帧、
   * 队列、新会话广播），外加 reducer 自己那份与转录折叠那份。别处那些 import
   * `live-state.js` 的多半只是借它的类型，进这张表只会让每次改动都拖一串无关用例。
   */
  [
    'packages/topos-app/src/client-envelope.ts',
    [
      'test/live-state.test.ts',
      'test/history-batch.test.ts',
      'test/session-queue-scope.test.tsx',
      'test/live-session-announce.test.ts',
      'test/reconnect-pending-authority.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/live-state.ts',
    [
      'test/live-state.test.ts',
      'test/history-batch.test.ts',
      'test/history-replay-noise.test.ts',
      'test/app.live.test.tsx',
      'test/run-ledger-wire.test.ts',
      'test/session-queue-scope.test.tsx',
    ],
  ],
  /*
   * 侧栏那行任务标题。四档的档序全在这一个函数里，而它的消费者（工作栏、后台通知）
   * 都只读 `titledSessions` 写回的 `preview`，不另走一条路。
   */
  [
    'packages/topos-app/src/session-title.ts',
    ['test/session-title.test.ts', 'test/log-only-user-turn.test.ts'],
  ],
  /*
   * **附件上传那一条链**（`fix/large-file-upload`）。登记依据是"谁 import 了它"，
   * 不是"看着相关"：漏登记的后果不是报错，是这个文件从此没有用例守着。
   */
  [
    'packages/topos-app/src/attachments.ts',
    [
      'test/attachment-upload.test.ts',
      'test/composer-attach.test.tsx',
      'test/composer-attach-wire.test.tsx',
      'test/composer-paste.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/ComposerAttach.tsx',
    ['test/composer-attach.test.tsx', 'test/composer-attach-wire.test.tsx'],
  ],
  /** 三级降级那一份，压缩包与附件两条路共用，所以两边的用例都要跑。 */
  [
    'packages/topos-app/src/pick-native.ts',
    [
      'test/pick-archive.test.ts',
      'test/pick-upload.test.ts',
      'test/composer-attach.test.tsx',
      'test/composer-attach-wire.test.tsx',
      'test/skill-install-pane.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/pick-upload.ts',
    [
      'test/pick-upload.test.ts',
      'test/composer-attach.test.tsx',
      'test/composer-attach-wire.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/pick-archive.ts',
    ['test/pick-archive.test.ts', 'test/skill-install-pane.test.tsx'],
  ],
  [
    'packages/topos-app/src/upload-commands.ts',
    ['test/composer-attach-wire.test.tsx', 'test/host-actions.test.ts'],
  ],
  [
    'packages/topos-app/src/host-actions.ts',
    [
      'test/host-actions.test.ts',
      'test/skill-install-wire.test.ts',
      'test/kernel-plugin-trust.test.tsx',
      'test/composer-attach-wire.test.tsx',
    ],
  ],
  /*
   * 宿主命令的集散地。下面 17 条 = **16 个直接引用者**（`grep -rl "@/host-commands.js" test/`）
   * **加 `composer-attach-wire.test.tsx`**——最后这份不直接 import 它，而是渲染 `App` 之后
   * 执行到它（单跑它量覆盖率，`host-commands.ts` 语句 150/445 = 33.7%、函数 13/42），
   * 属于「真踩到但 grep 不出来」的那一类，得手工留着。**它测的上传接线本身不在这个文件里
   * （在 `upload-commands.ts`）**，进这张表的理由是上面那个覆盖率，不是它测什么。
   *
   * **这格出过一次「数量相同、内容不同」**：注释曾写「十五个直接引用者」而清单是 16 条，
   * 实际直接引用者也是 16 份——但两个 16 不是同一个 16。少的那份是
   * `team-picker-workspace.test.tsx`（`:113` 处 `await import('@/host-commands.js')` 直接钉
   * `listTeamOptions`），多的那份就是上面说的 `composer-attach-wire`。变异检验证明这是真盲区：
   * 把 `listTeamOptions` 里的 `const shown = displays.get(id);` 改成恒 `undefined`，
   * 登记的那 16 份 117 passed 全绿，只有 `team-picker-workspace` 会红。
   *
   * 光比条数是发现不了这种错的，**必须逐条 comm 对账**。
   */
  [
    'packages/topos-app/src/host-commands.ts',
    [
      'test/capability-bootstrap.test.ts',
      'test/composer-shortcut-sync.test.ts',
      'test/library-all.test.ts',
      'test/session-model-submit.test.ts',
      'test/skill-install-wire.test.ts',
      'test/slash-expert-skill-scope.test.ts',
      'test/workspace-switch.test.ts',
      'test/workspace-memory.test.ts',
      'test/app.live.test.tsx',
      'test/asset-descriptions.test.tsx',
      'test/kernel-plugin-trust.test.tsx',
      'test/session-archive.test.tsx',
      'test/session-queue-wire.test.tsx',
      'test/team-board.test.tsx',
      'test/team-picker-workspace.test.tsx',
      'test/workflows-pane.test.tsx',
      'test/composer-attach-wire.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/AppPanes.tsx',
    ['test/mcp-plugin-placement.test.tsx', 'test/app.behavior.test.tsx'],
  ],
  /*
   * ── 「工作区文件」这一类 `@` 候选（`topos-workspace-file-mentions`）────────────
   *
   * 这一组此前一条都没登记过——不是漏了，是这几个文件在这道门禁立起来之后没被改动过。
   * 逐个按**谁真的执行它**填，不是按「哪个用例名字像」填：登记错的后果比不登记更糟，
   * 那会让下一个改这些文件的人跑一组与它无关的用例，然后以为自己验过了。
   *
   * **「没有测试直接 import 它」不构成钉一条端到端的理由**——头一版正是这么填的，于是
   * `use-workspace-files.ts`（`App.tsx` 无条件调的 hook）与 `app-shell-props.ts`（纯类型、
   * 零运行时声明）各自被钉到一条用例上，而真踩到它们的是那五十多份渲染 `App` 的用例。
   * **五个已改判为整包**（见上面 `INTENTIONAL_FULL_COVERAGE_FILES` 里的说明）：除这两个外，
   * `ComposerDock.tsx` / `file-picker.ts` / `workspace-files.ts` 的调用点同样是无条件的。
   *
   * 留在这张表上的，是**真的要满足条件才执行**的那些：`FilePicker.tsx` 只在 `atListing`
   * 为真时挂载（`{atListing ? <FilePicker/> : null}`），三份用例是真子集，不是整包。
   */
  /*
   * 把 `FilePicker` 挂起来的就这三份（`grep -rlE "data-at-menu|data-file-active|
   * data-file-section|data-file-id|data-file-origin|data-file-notice|data-file-picker-empty"
   * test/`）。这里原本还写着「`collaboration-panel.test.tsx` 里也敲了 `@`，但那是协作面板自己的输入框、
   * 不是 `AppComposer`，不在里面」——**那个文件已经不存在了**（main 的
   * `1d8484d7` 撤掉了协作面板）。判据与清单本身没变，坏的是论证：照它去 grep 一个
   * 不存在的文件，只会让人先怀疑整条判据。
   */
  [
    'packages/topos-app/src/FilePicker.tsx',
    [
      'test/app.behavior.test.tsx',
      'test/composer-mention.test.tsx',
      'test/composer-workspace-files.test.tsx',
    ],
  ],
  /*
   * 这份样式**两个组件共用**（`FilePicker.tsx` 与 `SlashPicker.tsx`），且 `.panel` `.row`
   * `.rowActive` `.section` `.icon` `.title` `.summary` 七个类名是共享的。本次只新增了
   * `.sectionLabel` / `.notice` 两个 FilePicker 专用的，但这张表**按文件永久生效**：只登记
   * 文件选择器那一侧，下一个改 `.row` 或 `.panel` 的人会被门禁告知「跑这一条就够了」，
   * 而斜杠清单那几条一条都不跑——**登记之前门禁会拦下他逼他想清楚，登记之后门禁静默放行**。
   *
   * 判据是**「哪份用例真的把 picker 挂起来了」**，不是「名字里有没有 slash」。下面 11 条
   * 是这三条命令的并集（在 `packages/topos-app/` 下跑）：
   *
   *   grep -rlE "data-slash-menu|data-slash-active|data-slash-section" test/   → 8 份
   *   grep -rlE "data-at-menu|data-file-(active|section|id|origin|notice|picker-empty)" test/
   *                                                                           → 3 份
   *   grep -rl "SlashPicker" test/                                             → 3 份
   *
   * **`plugin-slash-wire.test.tsx` 名字最像，却一次都不挂 picker**：它的 `submitThrough`
   * 直接写 `input.value` 再 `fireEvent.submit(form)`，从不经过编辑器敲 `/` 或 `@`；而两个
   * picker 在 `AppComposer.tsx` 里都是条件渲染（`{atListing ? … }` / `{listing ? … }`），
   * 于是 `listing` 一直是 null，`SlashPicker` 根本不渲染。它 import 的是
   * `loadPluginCommands`，测的是取数与模板展开那一段，与这份样式无关。
   */
  [
    'packages/topos-app/src/slash-picker.module.css',
    [
      'test/app.behavior.test.tsx',
      'test/composer-mention.test.tsx',
      'test/composer-slash-commands.test.tsx',
      'test/composer-slash-mid-text.test.tsx',
      'test/composer-slash.test.tsx',
      'test/composer-team.test.tsx',
      'test/composer-workspace-files.test.tsx',
      'test/slash-picker-icons.test.tsx',
      'test/summon-composer.test.tsx',
      'test/summon-single-truth.test.tsx',
      'test/team-picker-workspace.test.tsx',
    ],
  ],
  /*
   * `AppComposer.tsx` 是输入框主体。**判据是「谁真的踩到它」，不是「谁 import 它」**，
   * 而且两支都要机械可验——这一格前后错过好几次，每次都是判据写得比实际宽或窄：
   *
   *   A. 渲染 `App` 且碰任一 `data-composer-*`：
   *      `grep -rl 'data-composer-' test/ | xargs grep -l '@/App\.js'`        → 17 份
   *   B. 直接 `render(<AppComposer …/>)`（不经 `App`）：
   *      `grep -rl '<AppComposer' test/`                                       → 10 份
   *   A ∪ B = **25 份**。
   *
   * 清单是 **27 条**：多出来的两份两支 grep 都产不出，**都属于「真踩到但机械判据抓不着」
   * 的手工保留项**——
   *
   *  - `context-usage-wire.test.tsx`：渲染 `App`、却一个 `data-composer-*` 都不碰。合并
   *    `main` 时并进来的（上下文用量按钮就挂在输入区这一带）。
   *  - `composer-attach-wire.test.tsx`：同样渲染 `App`，测的是附件那条接线穿过输入框
   *    发出去的那一下，也不碰任何 `data-composer-*`。
   *
   * **这类必须逐个在注释里点名**，否则下一个照 A∪B 对账的人会把它们当多余的删掉——
   * 这张表已经这么错过好几次了。
   *
   * **两个曾经混进来的假阳性**：`collaboration-panel`（已随协作面板被 `main` 的 `1d8484d7`
   * 删掉）与 `composer-editor` 都断言 `data-composer-input`，但那个属性是 `ComposerEditor`
   * 自己渲染的，两者都不经过 `AppComposer`。**A 支加「渲染 `App`」这个限定就是为了把它们
   * 挡在外面**，只 grep DOM 属性会把它们捞进来。
   *
   * 反过来 `scroll-to-latest` 只碰 `data-composer-dock`、不与输入框交互，但它渲染 `App`，
   * `AppComposer` 一旦渲染崩掉它就红——弱覆盖也是覆盖，留在表上。
   *
   *   A. 渲染 `App` 且碰任一 `data-composer-*`：
   *      `grep -rl 'data-composer-' test/ | xargs grep -l '@/App\.js'`        → 17 份
   *   B. 直接 `render(<AppComposer …/>)`（不经 `App`）：
   *      `grep -rl '<AppComposer' test/`                                       → 10 份
   *   A ∪ B = **26 份**，与下面的清单逐条相同。
   *
   * 与 `App.tsx` 的分野在这里：那个是装配点、51 份用例都 import 它，精确清单等价于整包；
   * 这个是具体组件，27/324 是真子集，精确登记省得下来（分母是 `packages/topos-app` 里
   * vitest 实跑的测试文件数，与 `find test -name '*.test.*'` 一致；**别写成 `test/` 顶层
   * 那个 319**，那个口径漏掉 `test/package/` 下的五份）。
   *
   * **加新用例时照上面 A、B 两条命令重跑，再把手工保留项加回来。别照抄上一版的数**
   * ——这一格前后错过的那几次，有一半是照抄。
   *
   * 只写 A 支会漏掉两份，它们都靠 B 支（直接 `render(<AppComposer …/>)`）进来：
   *
   *  - `composer-team-removed`：碰了 `data-composer-footer`，但**不渲染 `App`**，A 支那条
   *    `xargs grep -l '@/App.js'` 把它筛掉了；
   *  - `plugin-develop-entry`：一个 `data-composer-*` 都不碰。
   *
   * **`composer-attach` 不在此列**——它既渲染 `App` 又碰 `data-composer-attach` 与
   * `data-composer-attach-input`，A 支自己就抓得住。原注释把它一并算进"A 支会漏的"，
   * 而且把理由写成"一次都没碰过任何 `data-composer-*`"：**那是把一句本来窄而正确的话
   * （原文指的是 `data-composer-input` / `data-composer-send` 那两个）放宽成了通配，
   * 一放宽就假了。** 收窄判据时顺手改宽措辞，是这张表出错的又一种方式。
   */
  [
    'packages/topos-app/src/AppComposer.tsx',
    [
      'test/app.behavior.test.tsx',
      'test/app.live.test.tsx',
      'test/composer-answer.test.tsx',
      'test/composer-attach.test.tsx',
      'test/composer-busy.test.tsx',
      'test/composer-attach-wire.test.tsx',
      'test/context-usage-wire.test.tsx',
      'test/composer-keys.test.tsx',
      'test/composer-mention.test.tsx',
      'test/composer-paste.test.tsx',
      'test/composer-send-while-busy.test.tsx',
      'test/composer-shortcut-settings.test.tsx',
      'test/composer-slash-commands.test.tsx',
      'test/composer-slash-mid-text.test.tsx',
      'test/composer-slash.test.tsx',
      'test/composer-team-removed.test.tsx',
      'test/composer-team.test.tsx',
      'test/composer-workspace-files.test.tsx',
      'test/plugin-develop-entry.test.tsx',
      'test/session-locked-takeover.test.tsx',
      'test/session-queue-wire.test.tsx',
      'test/submit-failure-visible.test.tsx',
      'test/scroll-to-latest.test.tsx',
      'test/summon-composer.test.tsx',
      'test/summon-single-truth.test.tsx',
      'test/team-picker-workspace.test.tsx',
      'test/wire-summon-task.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/AppSettings.tsx',
    [
      'test/mcp-plugin-placement.test.tsx',
      'test/settings-frame.test.tsx',
      'test/app.behavior.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/AppShell.tsx',
    ['test/mcp-plugin-placement.test.tsx', 'test/app.behavior.test.tsx'],
  ],
  /*
   * 输入区那一带与它上面的上下文用量按钮。**此前一条都没登记**，于是改这几个文件时
   * 本地钩子挑不出用例，只能整包回归——门禁因此在推送时才拦下来，而不是在改动当时。
   *
   * **本分支合并 `main` 时动了这一组两格**，两条都得说清楚：
   *
   *  - 这里原本还有一格 `ComposerDock.tsx`。它已被改判整包（`INTENTIONAL_FULL_COVERAGE_FILES`），
   *    **精确登记必须同时删掉**——`targetedTestsForFile` 先查精确表、命中就返回，两处都
   *    留着的话整包那条判定会被静默架空。它真的被架空过。
   *  - 这里对 `AppComposer.tsx` 登记的四份并进了上面那一格，`context-usage-wire.test.tsx`
   *    就是从这里来的。**这两格此前是重复键**，`new Map` 让后来者胜出，上面那份 25 条的
   *    清单连同整段判据论证从落地起就是死的。现在有守卫拦着了。
   *
   * 原注释还写过「`App.tsx` 不在这里是刻意的，`affected-tests.test.ts` 拿它当未分类
   * 样例」——**那句已不成立**：`App.tsx` 现在也进了整包表（51 份用例直接 import 它），
   * 那条用例的样例换成了 `AgentIcon.tsx`。
   */
  [
    'packages/topos-app/src/ContextUsagePopover.tsx',
    ['test/context-usage-popover.test.tsx', 'test/context-usage-wire.test.tsx'],
  ],
  /*
   * 样式文件也要挂一笔：那条 `--tone-purple` 拼错正是从这里出去的，而拼错一个 CSS
   * 变量名 `tsc` 与 eslint 都看不见——`tone-tokens-defined` 是唯一挡得住它的那一份。
   */
  [
    'packages/topos-app/src/context-usage-popover.module.css',
    ['test/tone-tokens-defined.test.ts', 'test/context-usage-popover.test.tsx'],
  ],
  [
    'packages/topos-app/src/tokens.css',
    ['test/tone-tokens-defined.test.ts', 'test/theme-tokens.test.ts'],
  ],
  /*
   * 另外两份样式表——`--destructive` / `--primary` / `--ring` 这三个死变量是从它们里面
   * 扫出来的（与上面那条 `--tone-purple` 同类）。`tone-tokens-defined` 是唯一挡得住
   * 这类拼错的那一份，所以每一份改到的样式表都得挂上它。
   */
  [
    'packages/topos-app/src/app-shortcut-settings.module.css',
    ['test/tone-tokens-defined.test.ts', 'test/app-shortcut-settings.test.tsx'],
  ],
  [
    'packages/topos-app/src/composer-queue.module.css',
    ['test/tone-tokens-defined.test.ts', 'test/composer-queue.test.tsx'],
  ],
  /*
   * 定时任务那一屏。**此前一条都没登记**，于是改这几个文件时本地钩子挑不出用例，
   * 只能整包回归——门禁因此在推送时才拦下来，而不是在改动当时。
   */
  [
    'packages/topos-app/src/automation-view.ts',
    [
      'test/automation-view.test.ts',
      'test/automation-pane.test.tsx',
      'test/automation-missed-runs.test.tsx',
      'test/automation-card-identity.test.tsx',
      'test/automation-stale-load.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/automation-commands.ts',
    [
      'test/automation-edit.test.ts',
      'test/automation-edit-wire.test.tsx',
      'test/automation-missed-runs.test.tsx',
      'test/automation-card-identity.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/AutomationPane.tsx',
    [
      'test/automation-pane.test.tsx',
      'test/automation-missed-runs.test.tsx',
      'test/automation-card-identity.test.tsx',
    ],
  ],
  /*
   * 从 `AutomationPane` 拆出来的那一块。**真正挑得出它的只有 `card-identity` 那一份**
   * ——变异检验实测：把这个组件整个改成 `return null`，`automation-pane` 与
   * `automation-missed-runs` 两份**照样全绿**，只有 `card-identity` 红了两条。
   * 登记一组挑不出问题的用例，等于让这道门禁在这个文件上形同虚设。
   */
  [
    'packages/topos-app/src/AutomationFacts.tsx',
    ['test/automation-card-identity.test.tsx', 'test/automation-pane.test.tsx'],
  ],
  [
    'packages/topos-app/src/AutomationEditor.tsx',
    [
      'test/automation-editor.test.tsx',
      'test/automation-editor-assets.test.tsx',
      'test/automation-menu-shape.test.tsx',
      'test/automation-missed-runs.test.tsx',
    ],
  ],
  /* 从 `AutomationEditor` 拆出来的那一块（`max-lines` 顶到了），同理。 */
  [
    'packages/topos-app/src/AutomationLifecycleNotice.tsx',
    ['test/automation-missed-runs.test.tsx', 'test/automation-editor.test.tsx'],
  ],
  /*
   * 编辑页的纯逻辑那一半（草稿形状、逐条校验、草稿 ↔ 载荷）。
   *
   * 变异检验实测（把 `intOf` 改成 `+ 1`，全包 305 份跑完）：`automation-draft` 红 8 条、
   * `automation-editor` 红 4 条、`automation-edit-wire` 红 3 条，**其余 302 份全绿**。
   * `automation-time-merge` 那一份对这个变异不红（它咬的是"落点来自插件包那个函数"，
   * 与时分怎么解析无关），但它守的正是这个文件的 import 那一行——那一行改回自己算，
   * 只有它会红，所以一并登记。
   */
  [
    'packages/topos-app/src/automation-draft.ts',
    [
      'test/automation-draft.test.ts',
      'test/automation-time-merge.test.ts',
      'test/automation-editor.test.tsx',
      'test/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 编辑页的时间原语（日期控件那两个方向、绝对时刻 → 本地字段、间隔周期与相位锚点）。
   *
   * 变异检验实测，两轮：把 `localFieldsOf` 的取值 `+ 1` → 只有 `automation-draft` 红 2 条；
   * 再把日期控件那一头、相位锚点、时区清单三处一起改坏 → `automation-date-input` 红 5、
   * `automation-draft` 红 2、`automation-editor` 红 2、`automation-edit-wire` 红 1。
   * 登记的是这四份的并集：**单挑任何一份都盖不住这个文件**。
   */
  [
    'packages/topos-app/src/automation-time.ts',
    [
      'test/automation-draft.test.ts',
      'test/automation-date-input.test.tsx',
      'test/automation-editor.test.tsx',
      'test/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 这一屏与宿主之间那条线，外加能力块开关的判定。
   *
   * 变异检验实测，两轮：把能力开关判定改成恒"开着" → `automation-capability` 红 2 条
   * （其中一条是从 `App` 打起的那一条，它守的是骨架把那张表递进来了）；把"只在这条
   * 路由上取数"改成恒真、再把"已保存"那一格改成恒假 → `automation-edit-wire` 红 3、
   * `automation-stale-load` 红 1、`automation-wire` 红 1。
   */
  [
    'packages/topos-app/src/use-automation.ts',
    [
      'test/automation-capability.test.tsx',
      'test/automation-wire.test.tsx',
      'test/automation-stale-load.test.ts',
      'test/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 用例读别人 `src` 的那张别名表。**它不是配置的小事**：指错了 vite 会静默回落到
   * `node_modules` 里的 `dist`，于是整个测试面建立在一份过期构建上（`topos-host`
   * 那一侧记着现场：在 core 的 `src` 里改坏一处判定，消费方三百多条用例全绿）。
   *
   * 变异检验实测：把 `@topos/plugin-automation` 那一格指到一个不存在的文件，
   * 16 份用例当场收集失败，而**唯一给出一条有意义断言的是
   * `automation-plugin-entry`**（它判别名指向的文件真的在）。core 那几格由
   * `core-from-src` 同形态守着，一并登记。
   */
  [
    'packages/topos-app/vitest.alias.ts',
    ['test/automation-plugin-entry.test.ts', 'test/package/core-from-src.test.ts'],
  ],
  ['packages/topos-app/src/automation-pane.module.css', ['test/automation-pane.test.tsx']],
  ['packages/topos-app/src/automation-editor.module.css', ['test/automation-editor.test.tsx']],
  ['packages/topos-app/src/mcp-center.module.css', ['test/mcp-settings.test.tsx']],
  ['packages/topos-app/src/mcp-commands.ts', ['test/mcp-commands.test.ts']],
  ['packages/topos-app/src/mcp-editor-validation.ts', ['test/mcp-editor-validation.test.ts']],
  ['packages/topos-app/src/mcp-secret-editor.tsx', ['test/mcp-secret-editor.test.ts']],
  [
    'packages/topos-app/src/McpCenter.tsx',
    ['test/mcp-center.test.ts', 'test/mcp-settings.test.tsx'],
  ],
  ['packages/topos-app/src/McpEditor.tsx', ['test/mcp-settings.test.tsx']],
  ['packages/topos-app/src/McpImporter.tsx', ['test/mcp-settings.test.tsx']],
  ['packages/topos-app/src/McpServerCard.tsx', ['test/mcp-settings.test.tsx']],
  ['packages/topos-app/src/McpServerDetail.tsx', ['test/mcp-settings.test.tsx']],
  [
    'packages/topos-app/src/settings-panel.ts',
    [
      'test/mcp-plugin-placement.test.tsx',
      'test/settings-frame.test.tsx',
      'test/app.behavior.test.tsx',
    ],
  ],
  ['packages/topos-app/src/use-mcp.ts', ['test/use-mcp.test.tsx']],
  ['packages/topos-app/src/KernelPluginRemove.tsx', ['test/kernel-plugin-revoke.test.tsx']],
  [
    'packages/topos-app/src/RemoveControl.tsx',
    [
      'test/asset-remove.test.tsx',
      'test/kernel-plugin-revoke.test.tsx',
      'test/summon-catalog-pane.test.tsx',
    ],
  ],
  ['packages/topos-app/src/kernel-plugin-pane.module.css', ['test/kernel-plugin-revoke.test.tsx']],
  [
    'packages/topos-app/src/remove-control.module.css',
    [
      'test/asset-remove.test.tsx',
      'test/kernel-plugin-revoke.test.tsx',
      'test/summon-catalog-pane.test.tsx',
    ],
  ],
];

/** 登记表里重复了的键。**导出给用例钉住**，与下面那道加载期自检同一个函数。 */
export function duplicatedTargetKeys(entries) {
  const keys = entries.map(([file]) => file);
  return [...new Set(keys.filter((file, index) => keys.indexOf(file) !== index))];
}

/*
 * **`new Map([...])` 遇到重复键是后来者胜、且一声不吭。**
 *
 * 与上面 `Set` 那道守卫是同一个病的两种表现：那边静默去重，这边静默覆盖。这边更毒——
 * 靠前那条连同它上面整段判据论证从落地起就是死的，表上写着 25 份用例，实际读出来 4 份，
 * 而**整个测试面都看不见**：Map 一构造完就没有「重复」这回事了。
 *
 * 这不是假想：本分支落地时 `AppComposer.tsx` 与 `ComposerDock.tsx` 就正这么躺着，是
 * 评审逐条数出来的。判据落在构造之前，且模块加载时就抛。
 */
const duplicatedTargets = duplicatedTargetKeys(TARGETED_TEST_ENTRIES);
if (duplicatedTargets.length > 0) {
  throw new Error(
    `TARGETED_TESTS_BY_FILE 有重复键：${duplicatedTargets.join('、')}。` +
      `new Map 会静默让后者胜出，靠前那条（连同它的注释）会变成死代码；请合并成一条。`,
  );
}
const TARGETED_TESTS_BY_FILE = new Map(TARGETED_TEST_ENTRIES);

export const normalized = (file) => file.replaceAll('\\', '/').replace(/^\.\//, '');

export function repositoryTargetedTestsForFile(file) {
  const target = normalized(file);
  return PROJECT_SKILL_PREFIXES.some((prefix) => target.startsWith(prefix))
    ? ['project-skills.test.ts']
    : [];
}

export function ownerOf(file, workspaces) {
  const target = normalized(file);
  return [...workspaces]
    .sort((left, right) => right.directory.length - left.directory.length)
    .find(({ directory }) => target === directory || target.startsWith(`${directory}/`));
}

export function isTestFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return relative.startsWith('test/') || /\.(?:test|spec)\.tsx?$/u.test(relative);
}

function isRunnableTestFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return /\.(?:test|spec)\.tsx?$/u.test(relative);
}

export function targetedTestsForFile(file, workspace) {
  const target = normalized(file);
  const configured = TARGETED_TESTS_BY_FILE.get(target);
  if (workspace.absoluteDirectory && isTestFile(target, workspace)) {
    const relative = target.slice(workspace.directory.length + 1);
    if (!existsSync(path.join(workspace.absoluteDirectory, relative))) {
      return [];
    }
  }
  if (configured) {
    return configured;
  }
  if (AUTO_TARGET_TEST_PACKAGES.has(workspace.name) && isRunnableTestFile(target, workspace)) {
    return [target.slice(workspace.directory.length + 1)];
  }
  return [];
}

/** 本次改到的资产，被别的包哪几份用例读着：消费方 → 该跑的定向用例。 */
export function assetAuditTestsOf(files) {
  const byConsumer = new Map();
  for (const file of files.map(normalized)) {
    for (const [prefix, consumers] of ASSET_AUDIT_TESTS) {
      if (!file.startsWith(prefix)) {
        continue;
      }
      for (const [consumer, tests] of consumers) {
        const selected = byConsumer.get(consumer) ?? new Set();
        for (const test of tests) {
          selected.add(test);
        }
        byConsumer.set(consumer, selected);
      }
    }
  }
  return new Map([...byConsumer].map(([consumer, tests]) => [consumer, [...tests]]));
}

/** 包内的随包资产：改动只跑所属包与上面那张表带出的定向用例，不扩散到运行时反向依赖。 */
export function isRuntimeAssetFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return RUNTIME_ASSET_DIRECTORIES.some((directory) => relative.startsWith(directory));
}

/**
 * 纯说明文档：不触发任何用例。
 * 判据是「谁都不读它」——资产目录里的正文有用例守着，测试目录里的 Markdown 是夹具，
 * 两者都不算文档。
 */
export function isDocumentationFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  if (!relative.endsWith('.md')) {
    return false;
  }
  return !isTestFile(file, workspace) && !isRuntimeAssetFile(file, workspace);
}

function isWorkspaceManifest(file, workspace) {
  return normalized(file) === `${workspace.directory}/package.json`;
}

function unclassifiedFilesOf(files, workspace, workspaces) {
  return files.filter((file) => {
    const owner = ownerOf(file, workspaces);
    return (
      owner?.name === workspace.name &&
      !isDocumentationFile(file, workspace) &&
      !isWorkspaceManifest(file, workspace) &&
      !isTestFile(file, workspace) &&
      !INTENTIONAL_FULL_COVERAGE_FILES.has(file) &&
      targetedTestsForFile(file, workspace).length === 0
    );
  });
}

/** 长耗时覆盖率必须由依赖扩散或显式分类触发，禁止文件漏登记后静默回退。 */
export function longCoverageScopeProblem(files, workspaces, fullTestWorkspaceNames) {
  const paths = files.map(normalized);
  const fullAffected = new Set(fullTestWorkspaceNames(paths, workspaces));
  const problems = [];
  for (const workspace of workspaces) {
    if (!REQUIRE_EXPLICIT_LONG_COVERAGE.has(workspace.name) || !fullAffected.has(workspace.name)) {
      continue;
    }
    const unclassified = unclassifiedFilesOf(paths, workspace, workspaces);
    if (unclassified.length === 0) {
      continue;
    }
    const unclassifiedSet = new Set(unclassified);
    const remaining = paths.filter((file) => !unclassifiedSet.has(file));
    if (fullTestWorkspaceNames(remaining, workspaces).includes(workspace.name)) {
      continue;
    }
    problems.push(...unclassified);
  }
  if (problems.length === 0) {
    return null;
  }
  const fileList = [...new Set(problems)]
    .sort((left, right) => left.localeCompare(right))
    .map((file) => `- ${file}`)
    .join('\n');
  return [
    '以下文件尚未声明精确测试范围，继续会触发界面整包覆盖率，已在执行前停止：',
    fileList,
    '请在 TARGETED_TESTS_BY_FILE 中登记相关用例；确实需要完整回归时，才加入 INTENTIONAL_FULL_COVERAGE_FILES。',
  ].join('\n');
}
