import { WIKI_TEST_TARGETS } from './affected-test-targets-wiki.mjs';
import { APP_MANAGEMENT_TARGETS } from './app-management-test-targets.mjs';
import { APP_MODULE_FULL_COVERAGE, APP_MODULE_TARGETS } from './app-module-test-targets.mjs';
/**
 * **门禁登记表的数据面**：改了哪个文件该跑哪些用例，以及哪些文件明知要付整包的钱。
 *
 * 从 `affected-test-scope.mjs` 里切出来的，**理由是那边撞了 `max-lines`（500）**。
 * 切法是「数据与判定分家」而不是随手拦腰截断：这边只有两张表和它们各自的论证，
 * 那边只有读表的函数。判据、变异证据、每一格为什么这么填，都跟着表走——**表和它的
 * 理由分开放，正是这张表反复出错的根源之一**。
 *
 * 重复键的守卫仍留在 `affected-test-scope.mjs`：它紧挨着 `new Map(...)` 那一步，
 * 而那一步才是「后来者静默胜出」真正发生的地方。
 */

export const INTENTIONAL_FULL_COVERAGE_ENTRIES = [
  ...APP_MODULE_FULL_COVERAGE,
  'packages/topos-app/vitest.config.ts',
  /*
   * **根组件与它下面那两块高耦合界面**：改它们跑完整回归是诚实的，不是偷懒。
   */
  'packages/topos-app/src/app/shell/AppSidebar.tsx',
  'packages/topos-app/src/shared/ui/sidebar.module.css',
  'packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx',
  'packages/topos-app/src/features/conversation/ui/transcript/app-transcript.module.css',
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
  'packages/topos-app/src/app/App.tsx',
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
  'packages/topos-app/src/features/workspaces/application/use-workspace-files.ts',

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
  'packages/topos-app/src/features/conversation/ui/composer/ComposerDock.tsx',
  'packages/topos-app/src/shared/lib/file-picker.ts',
  'packages/topos-app/src/features/workspaces/model/workspace-files.ts',
];

/**
 * 登记表的原始条目。**先当数组自检，再交给 `new Map`。**
 *
 * `new Map([...])` 遇到重复键是**后来者胜、且一声不吭**。合并两条分支时真撞上过：
 * 两边各为 `attachments.ts` 与 `AppComposer.tsx` 写了一条，靠前那条连同它上面整段
 * 说明注释从落地起就是死的——表上写着四份用例，`targetedTestsForFile` 读出来只有两份。
 * 而这类错误**整个测试面都看不见**：Map 构造完就没有重复这回事了，任何断言都只能
 * 断到胜出的那一份。
 *
 * 所以判据必须落在**构造之前**。重复键在这里直接抛，模块一加载就炸，任何一条用例都
 * 会红——这比再加一条容易被忘记同步的守卫用例可靠。
 */
export const TARGETED_TEST_ENTRIES = [
  ...APP_MODULE_TARGETS,
  ...WIKI_TEST_TARGETS,
  ['tools/app-module-test-targets.mjs', ['affected-tests.test.ts']],
  [
    'packages/topos-core/src/store/local/event-stream-index.ts',
    [
      'test/store/event-store-incremental.test.ts',
      'test/store/event-store.test.ts',
      'test/store/crash-recovery.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/store/local/event-store.ts',
    [
      'test/store/event-store-incremental.test.ts',
      'test/store/event-store.test.ts',
      'test/store/crash-recovery.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/store/local/segment-file.ts',
    ['test/store/event-store-incremental.test.ts', 'test/store/crash-recovery.test.ts'],
  ],
  [
    'packages/topos-core/src/session/approval.ts',
    ['test/session/approval-incremental.test.ts', 'test/session/approval-events.test.ts'],
  ],
  [
    'packages/topos-core/src/security/approval.ts',
    ['test/security/approval.test.ts', 'test/security/approval-policy-gate.test.ts'],
  ],
  [
    'packages/topos-host/src/host-approval-policy.ts',
    ['test/approval-incremental.test.ts', 'test/host-approval-policy.test.ts'],
  ],
  [
    'packages/topos-cli/src/commands/cli-security.ts',
    ['test/commands/approval-incremental.test.ts', 'test/commands/cli-security.test.ts'],
  ],
  ['tools/browser-test-plan.mjs', ['affected-tests.test.ts']],
  ['tools/affected-test-targets.mjs', ['affected-tests.test.ts']],
  [
    'packages/topos-app/src/features/capabilities/ui/capability-pane.module.css',
    ['test/integration/capability-scroll.browser.test.ts'],
  ],
  [
    'packages/topos-app/vitest.browser.config.ts',
    ['test/integration/capability-scroll.browser.test.ts'],
  ],
  [
    'packages/topos-app/test/capability-scroll.fixture.tsx',
    ['test/integration/capability-scroll.browser.test.ts'],
  ],
  [
    'packages/topos-app/test/capability-scroll.html',
    ['test/integration/capability-scroll.browser.test.ts'],
  ],
  [
    'packages/topos-core/src/loop/pipeline.ts',
    [
      'test/loop/pipeline.test.ts',
      'test/loop/pipeline-file-policy.test.ts',
      'test/loop/pipeline-command-pattern.test.ts',
      'test/loop/pipeline-approval-errors.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/tools/security.ts',
    ['test/loop/pipeline-file-policy.test.ts', 'test/loop/pipeline-command-pattern.test.ts'],
  ],
  // 命令通配：纯匹配、真实策略入口与协议兼容均有独立行为回归。
  [
    'packages/topos-core/src/security/command-pattern.ts',
    [
      'test/security/command-pattern.test.ts',
      'test/security/command-pattern-policy.test.ts',
      'test/security/approval-policy-gate.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/security/approval-policy.ts',
    ['test/security/approval-policy.test.ts', 'test/security/command-pattern-policy.test.ts'],
  ],
  [
    'packages/topos-core/src/security/approval-policy-gate.ts',
    ['test/security/approval-policy-gate.test.ts', 'test/security/command-pattern-policy.test.ts'],
  ],
  ['packages/topos-core/src/security/approval-store.ts', ['test/security/approval-store.test.ts']],
  [
    'packages/topos-core/src/security/approval-audit.ts',
    [
      'test/security/security-audit.test.ts',
      'test/security/approval-policy-gate.test.ts',
      'test/security/approval-audit.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/security/approval-authorization.ts',
    ['test/security/approval.test.ts', 'test/security/approval-policy-gate.test.ts'],
  ],
  [
    'packages/topos-core/src/security/approval-verdict.ts',
    ['test/security/approval.test.ts', 'test/security/approval-policy-gate.test.ts'],
  ],
  [
    'packages/topos-cli/src/view/requests.ts',
    ['test/view/requests.test.ts', 'test/view/request-candidate-compat.test.ts'],
  ],
  ['packages/topos-host/src/permission-frame.ts', ['test/permission-frame.test.ts']],
  ['packages/topos-host/src/security-export.ts', ['test/security-export.test.ts']],
  [
    'packages/topos-host/src/security-rpc.ts',
    ['test/security-rpc.test.ts', 'test/security-export.test.ts'],
  ],
  ['packages/topos-app/src/use-security-operation.ts', ['test/security-center.test.tsx']],
  ['packages/topos-app/src/security-center-view.ts', ['test/security-center.test.tsx']],
  // 审批修正：覆盖真实应答组件、治理交互及控制面参数传递。
  [
    'packages/topos-app/src/ComposerAnswer.tsx',
    ['test/composer-answer.test.tsx', 'test/composer-permission.test.tsx'],
  ],
  [
    'packages/topos-app/src/ComposerPermissionAnswer.tsx',
    ['test/composer-answer.test.tsx', 'test/composer-permission.test.tsx'],
  ],
  [
    'packages/topos-app/src/approval-presentation.ts',
    ['test/composer-answer.test.tsx', 'test/composer-permission.test.tsx'],
  ],
  [
    'packages/topos-app/src/composer-permission.module.css',
    ['test/composer-permission.test.tsx', 'test/tone-tokens-defined.test.ts'],
  ],
  [
    'packages/topos-app/src/transcript-tool-outcome.ts',
    ['test/transcript-approval.test.tsx', 'test/process-card.test.tsx'],
  ],
  [
    'packages/topos-core/src/session/replay.ts',
    ['test/session/replay.test.ts', 'test/session/approval-replay.test.ts'],
  ],
  [
    'packages/topos-app/src/composer-answer.module.css',
    [
      'test/composer-answer.test.tsx',
      'test/composer-permission.test.tsx',
      'test/tone-tokens-defined.test.ts',
    ],
  ],
  ['packages/topos-app/src/SecurityRulesPane.tsx', ['test/security-center.test.tsx']],
  ['packages/topos-app/src/SecurityAuditPane.tsx', ['test/security-center.test.tsx']],
  ['packages/topos-app/src/SecurityAdvancedPane.tsx', ['test/security-center.test.tsx']],
  [
    'packages/topos-app/src/security-commands.ts',
    ['test/security-commands.test.ts', 'test/use-security.test.tsx'],
  ],
  ['packages/topos-app/src/use-security.ts', ['test/use-security.test.tsx']],
  ['tools/affected-push-git.mjs', ['affected-tests.test.ts']],
  ['tools/affected-test-scope.mjs', ['affected-tests.test.ts']],
  ['tools/affected-test-targets.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.d.mts', ['affected-tests.test.ts']],
  ['tools/affected-tests.mjs', ['affected-tests.test.ts']],
  ['tools/native-windows-test-plan.mjs', ['affected-tests.test.ts']],
  ['tools/pre-push.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.test.ts', ['affected-tests.test.ts']],
  ['tools/project-skills.d.mts', ['project-skills.test.ts']],
  ['tools/project-skills.mjs', ['project-skills.test.ts']],
  ['tools/project-skills.test.ts', ['project-skills.test.ts']],
  [
    'packages/topos-app/src/shared/lib/moment-text.ts',
    [
      'test/features/diagnostics/model/session-replay-view.test.ts',
      'test/features/conversation/ui/transcript-time.test.tsx',
    ],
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
    'packages/topos-app/src/platform/host/contracts/client-envelope.ts',
    [
      'test/integration/live-state.test.ts',
      'test/integration/history-batch.test.ts',
      'test/platform/host/session-queue-scope.test.tsx',
      'test/integration/live-session-announce.test.ts',
      'test/integration/reconnect-pending-authority.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/composition/live-state.ts',
    [
      'test/integration/live-state.test.ts',
      'test/integration/history-batch.test.ts',
      'test/features/conversation/model/transcript/history-replay-noise.test.ts',
      'test/integration/app.live.test.tsx',
      'test/integration/run-ledger-wire.test.ts',
      'test/platform/host/session-queue-scope.test.tsx',
      'test/approval-history.test.ts',
    ],
  ],
  /*
   * 侧栏那行任务标题。四档的档序全在这一个函数里，而它的消费者（工作栏、后台通知）
   * 都只读 `titledSessions` 写回的 `preview`，不另走一条路。
   */
  [
    'packages/topos-app/src/features/conversation/model/session-title.ts',
    [
      'test/integration/session-title.test.ts',
      'test/features/conversation/model/log-only-user-turn.test.ts',
    ],
  ],
  /*
   * **附件上传那一条链**（`fix/large-file-upload`）。登记依据是"谁 import 了它"，
   * 不是"看着相关"：漏登记的后果不是报错，是这个文件从此没有用例守着。
   */
  [
    'packages/topos-app/src/features/conversation/model/composer/attachments.ts',
    [
      'test/features/conversation/application/composer/attachment-upload.test.ts',
      'test/integration/composer-attach.test.tsx',
      'test/integration/composer-attach-wire.test.tsx',
      'test/features/conversation/ui/composer-paste.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/composer/ComposerAttach.tsx',
    ['test/integration/composer-attach.test.tsx', 'test/integration/composer-attach-wire.test.tsx'],
  ],
  /** 三级降级那一份，压缩包与附件两条路共用，所以两边的用例都要跑。 */
  [
    'packages/topos-app/src/platform/desktop/pick-native.ts',
    [
      'test/platform/desktop/pick-archive.test.ts',
      'test/platform/desktop/pick-upload.test.ts',
      'test/integration/composer-attach.test.tsx',
      'test/integration/composer-attach-wire.test.tsx',
      'test/integration/skill-install-pane.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/platform/desktop/pick-upload.ts',
    [
      'test/platform/desktop/pick-upload.test.ts',
      'test/integration/composer-attach.test.tsx',
      'test/integration/composer-attach-wire.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/platform/desktop/pick-archive.ts',
    ['test/platform/desktop/pick-archive.test.ts', 'test/integration/skill-install-pane.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/conversation/data/composer/upload-commands.ts',
    ['test/integration/composer-attach-wire.test.tsx', 'test/integration/host-actions.test.ts'],
  ],
  [
    'packages/topos-app/src/app/composition/host-actions.ts',
    [
      'test/integration/host-actions.test.ts',
      'test/integration/skill-install-wire.test.ts',
      'test/integration/kernel-plugin-trust.test.tsx',
      'test/integration/composer-attach-wire.test.tsx',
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
    'packages/topos-app/src/app/composition/host-commands.ts',
    [
      'test/integration/capability-bootstrap.test.ts',
      'test/integration/composer-shortcut-sync.test.ts',
      'test/integration/library-all.test.ts',
      'test/integration/session-model-submit.test.ts',
      'test/integration/skill-install-wire.test.ts',
      'test/integration/slash-expert-skill-scope.test.ts',
      'test/integration/workspace-switch.test.ts',
      'test/integration/workspace-memory.test.ts',
      'test/integration/app.live.test.tsx',
      'test/integration/asset-descriptions.test.tsx',
      'test/integration/kernel-plugin-trust.test.tsx',
      'test/integration/session-archive.test.tsx',
      'test/integration/session-queue-wire.test.tsx',
      'test/integration/team-board.test.tsx',
      'test/integration/team-picker-workspace.test.tsx',
      'test/integration/workflows-pane.test.tsx',
      'test/integration/composer-attach-wire.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/composition/AppPanes.tsx',
    ['test/integration/mcp-plugin-placement.test.tsx', 'test/integration/app.behavior.test.tsx'],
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
    'packages/topos-app/src/features/workspaces/ui/FilePicker.tsx',
    [
      'test/integration/app.behavior.test.tsx',
      'test/integration/composer-mention.test.tsx',
      'test/integration/composer-workspace-files.test.tsx',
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
    'packages/topos-app/src/shared/ui/picker.module.css',
    [
      'test/integration/app.behavior.test.tsx',
      'test/integration/composer-mention.test.tsx',
      'test/features/conversation/ui/composer-slash-commands.test.tsx',
      'test/shared/ui/composer-slash-mid-text.test.tsx',
      'test/integration/composer-slash.test.tsx',
      'test/integration/composer-team.test.tsx',
      'test/integration/composer-workspace-files.test.tsx',
      'test/features/conversation/ui/slash-picker-icons.test.tsx',
      'test/features/conversation/ui/summon-composer.test.tsx',
      'test/integration/summon-single-truth.test.tsx',
      'test/integration/team-picker-workspace.test.tsx',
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
   *   A ∪ B = **26 份**。
   *
   * 清单是 **27 条**：多出来的 `context-usage-wire.test.tsx` 两支 grep 都产不出——它渲染
   * `App`、却一个 `data-composer-*` 都不碰。那是合并 `main` 时并进来的（上下文用量按钮
   * 就挂在输入区这一带），**属于「真踩到但机械判据抓不着」的手工保留项，必须在注释里
   * 点名**，否则下一个照 A∪B 对账的人会把它当多余的删掉。
   *
   * **这一格的父提交曾写「多出来的两份」，把 `composer-attach-wire.test.tsx` 也算作手工
   * 保留项——那是错的，写下时没重跑。** 它从落地那一刻起就在 A 支里（第一行就
   * `import { App } from '@/App.js'`，正文查 `[data-composer-attach-input]`）。
   *
   * 记下这条不是为了留个案，是因为**当时我没承认它错，而是编了一个因果去圆**：说它
   * 「在上游也是手工保留项，本分支加了 `data-composer-attach*` 属性之后才落进 A 支」。
   * 两半都假——那份用例**只存在于本分支**（上游根本没有这个文件），那两个属性是两条
   * 分支的**共同祖先**加的。「判据从抓不着变成抓得着」这件事从未发生。
   *
   * **给一个对不上的数字补一段说得通的来历，比那个数字本身更坏**：数字错了下次对账
   * 就能发现，而一段像样的因果会让下一个人相信它已经被查过了。
   *
   * **两个曾经混进来的假阳性**：`collaboration-panel`（已随协作面板被 `main` 的 `1d8484d7`
   * 删掉）与 `composer-editor` 都断言 `data-composer-input`，但那个属性是 `ComposerEditor`
   * 自己渲染的，两者都不经过 `AppComposer`。**A 支加「渲染 `App`」这个限定就是为了把它们
   * 挡在外面**，只 grep DOM 属性会把它们捞进来。
   *
   * 反过来 `scroll-to-latest` 只碰 `data-composer-dock`、不与输入框交互，但它渲染 `App`，
   * `AppComposer` 一旦渲染崩掉它就红——弱覆盖也是覆盖，留在表上。
   *
   * 与 `App.tsx` 的分野在这里：那个是装配点、51 份用例都 import 它，精确清单等价于整包；
   * 这个是具体组件，27/327 是真子集，精确登记省得下来（分母是 `packages/topos-app` 里
   * vitest 实跑的测试文件数，与 `find test -name '*.test.*'` 一致；**别写成 `test/` 顶层
   * 那个 322**，那个口径漏掉 `test/package/` 下的五份）。
   *
   * **加新用例时照上面 A、B 两条命令重跑，再把手工保留项加回来。别照抄上一版的数**
   * ——这一格前后错过的那几次，有一半是照抄。
   *
   * 只写 A 支会漏掉三份，它们都靠 B 支（直接 `render(<AppComposer …/>)`）进来。**A 支要
   * 两个条件同时成立**（渲染 `App` **且** 碰 `data-composer-*`），这三份各缺一个：
   *
   *  - `composer-attach`：碰 `data-composer-attach` 与 `data-composer-attach-input`，
   *    但在**这棵树上不 import `@/App.js`**；
   *  - `composer-team-removed`：碰 `data-composer-footer`，同样不渲染 `App`；
   *  - `plugin-develop-entry`：渲染 `App`，但一个 `data-composer-*` 都不碰。
   *
   * **同一句话在两条分支上真假不同，这里踩过两次**：
   *
   *  1. 原文说这三份「一次都没碰过**那两个** data 属性」（指 `data-composer-input` /
   *     `data-composer-send`）——窄而正确；有人把它放宽成「任何 `data-composer-*`」，
   *     一放宽前两份就成了假话。
   *  2. 上游分支据此改成「`composer-attach` 不在此列，A 支抓得住」——那在**上游**成立
   *     （它那边 `composer-attach` 有 `await import('@/App.js')`），在**这棵树上不成立**
   *     （本分支的版本没有那行 import）。
   *
   * 所以这一段每次跟着分支走都得重验，**别把另一棵树上的结论抄过来**。
   */
  [
    'packages/topos-app/src/features/conversation/ui/composer/AppComposer.tsx',
    [
      'test/integration/app.behavior.test.tsx',
      'test/integration/app.live.test.tsx',
      'test/features/conversation/ui/requests/composer-answer.test.tsx',
      'test/integration/composer-attach.test.tsx',
      'test/integration/composer-busy.test.tsx',
      'test/integration/composer-attach-wire.test.tsx',
      'test/integration/context-usage-wire.test.tsx',
      'test/integration/composer-keys.test.tsx',
      'test/integration/composer-mention.test.tsx',
      'test/features/conversation/ui/composer-paste.test.tsx',
      'test/features/conversation/ui/composer/composer-send-while-busy.test.tsx',
      'test/integration/composer-shortcut-settings.test.tsx',
      'test/features/conversation/ui/composer-slash-commands.test.tsx',
      'test/shared/ui/composer-slash-mid-text.test.tsx',
      'test/integration/composer-slash.test.tsx',
      'test/integration/composer-team-removed.test.tsx',
      'test/integration/composer-team.test.tsx',
      'test/integration/composer-workspace-files.test.tsx',
      'test/integration/plugin-develop-entry.test.tsx',
      'test/integration/session-locked-takeover.test.tsx',
      'test/integration/session-queue-wire.test.tsx',
      'test/integration/submit-failure-visible.test.tsx',
      'test/integration/scroll-to-latest.test.tsx',
      'test/features/conversation/ui/summon-composer.test.tsx',
      'test/integration/summon-single-truth.test.tsx',
      'test/integration/team-picker-workspace.test.tsx',
      'test/integration/wire-summon-task.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/composition/AppSettings.tsx',
    [
      'test/integration/mcp-plugin-placement.test.tsx',
      'test/integration/settings-frame.test.tsx',
      'test/integration/app.behavior.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/shell/AppShell.tsx',
    [
      'test/integration/mcp-plugin-placement.test.tsx',
      'test/integration/app.behavior.test.tsx',
      /*
       * 产物快捷键的取件规则接在这里（`onArtifacts` 里那句 `latestArtifactOf`）。只测那个
       * 纯函数守不住这一格——调用点改回 `find` 时，纯函数那份用例照样全绿。
       */
      'test/integration/app-shortcuts-wire.test.tsx',
    ],
  ],
  /*
   * **应用快捷键那一族**。判据一律是「谁执行到它」，不是「谁 import 它」：
   *
   *  - `AppShortcutSettings.tsx` / `ShortcutRecorder.tsx`：`AppSettings.tsx:100` 那句
   *    `if (props.pane !== 'shortcuts') return null` 之后才渲染，是**条件执行**，因此登记
   *    得起来。除了它自己那份用例，还有两份真的点开这一页：`composer-shortcut-settings`
   *    （`fireEvent.click([data-settings-pane="shortcuts"])`）与 `settings-frame`（`PANES`
   *    数组里含 `'shortcuts'`，逐页遍历）。录入器被面板无条件渲染，两者执行面重合。
   *  - `native-shortcuts.ts`：三个调用点——`use-app-shortcuts` 的挂载副作用、
   *    `settings-panel` 的保存、`ShortcutRecorder` 里的 `nativeShortcutInvoke`。
   *    `onboarding-window-controls` 是唯一一份真的断言 `set_window_shortcut` 被调用的。
   *  - `use-app-shortcuts.ts`：`AppShell` 无条件调用它，但它的**行为**只有这四份在验：
   *    绑定与档位（`use-app-shortcuts`）、浮层让位（`overlay-shortcut-guard`）、真实接线
   *    （`app-shortcuts-wire`）、原生窗口键（`onboarding-window-controls`）。
   *  - `session-artifacts.ts`：`AppShell` 里只在按下产物快捷键那一下才执行。
   */
  /*
   * ── 浮层那一族（`topos-shortcut-settings` 的浮层账本）─────────────────────────
   *
   * 十六个文件从 antd 的 `Modal` / `Drawer` 迁到应用自己的包装（`AppOverlay.tsx`），
   * 好让「此刻有没有浮层开着」有一本账。逐个按**谁真的执行它**填——`TeamCatalog.tsx`
   * 那一格是探针跑出来的结果：候选的四份用例没有一份渲染到它，因此只登记扫源码树的
   * 那条契约，而不是随手钉一个名字像的。
   *
   * `overlay-wrappers` 出现在每一格，是因为它扫的就是这些文件：谁绕过包装直接从 antd
   * 取浮层，它就红。改这一族里的任何一个文件，这条都该跟着跑。
   */
  [
    'packages/topos-app/src/shared/ui/AppOverlay.tsx',
    [
      'test/app/routing/overlay-registry.test.ts',
      'test/integration/overlay-shortcut-guard.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/shared/ui/overlay-registry.ts',
    [
      'test/app/routing/overlay-registry.test.ts',
      'test/integration/overlay-shortcut-guard.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
      'test/integration/use-app-shortcuts.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/library/ui/AppLibrary.tsx',
    [
      'test/integration/library-delivered.test.tsx',
      'test/integration/library-explain.test.tsx',
      'test/integration/library-on-demand.test.tsx',
      'test/integration/library-preview-disclosure.test.tsx',
      'test/integration/library-reveal.test.tsx',
      'test/integration/library-scale.test.tsx',
      'test/integration/library-scope.test.tsx',
      'test/integration/library-tree-pane.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/skill-catalog/ui/AssetEditor.tsx',
    [
      'test/integration/asset-descriptions.test.tsx',
      'test/integration/asset-edit.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/transcript/ConversationSearch.tsx',
    [
      'test/integration/native-chrome-selectable-wire.test.ts',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/workspaces/ui/CreateWorkspaceModal.tsx',
    [
      'test/features/workspaces/ui/workspace-create-picker.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/diagnostics/ui/DiagnosticsPickerModal.tsx',
    [
      'test/integration/diagnostics-export.test.tsx',
      'test/integration/native-chrome-selectable-wire.test.ts',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/memory/ui/MemoryCenter.tsx',
    ['test/integration/memory-settings.test.tsx', 'test/integration/overlay-wrappers.test.ts'],
  ],
  [
    'packages/topos-app/src/features/models/ui/model-catalog-picker.tsx',
    ['test/integration/model-channels.test.tsx', 'test/integration/overlay-wrappers.test.ts'],
  ],
  [
    'packages/topos-app/src/features/models/ui/model-profile-editor.tsx',
    [
      'test/integration/app.behavior.test.tsx',
      'test/integration/model-channels.test.tsx',
      'test/features/models/ui/model-profile-form-accessibility.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/models/ui/ModelCenter.tsx',
    [
      'test/integration/model-channels.test.tsx',
      'test/integration/model-save-feedback.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/skill-catalog/ui/SkillInstaller.tsx',
    [
      'test/integration/native-chrome-selectable-antd.test.tsx',
      'test/integration/skill-install-pane.test.tsx',
      'test/integration/skill-install-path-wraps.test.ts',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/transcript/SubagentLogView.tsx',
    [
      'test/integration/subagent-history-projection.test.tsx',
      'test/features/conversation/ui/subagent-log-view.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/skill-catalog/ui/SummonDetail.tsx',
    [
      'test/features/conversation/ui/summon-composer.test.tsx',
      'test/integration/summon-single-truth.test.tsx',
      'test/integration/wire-summon-task.test.tsx',
      'test/integration/overlay-wrappers.test.ts',
    ],
  ],
  /* 探针结果：没有一份用例渲染到它，能守的只有扫源码树那条。 */
  [
    'packages/topos-app/src/features/skill-catalog/ui/TeamCatalog.tsx',
    ['test/integration/overlay-wrappers.test.ts'],
  ],
  [
    'packages/topos-app/src/features/preferences/ui/AppShortcutSettings.tsx',
    [
      'test/features/preferences/ui/app-shortcut-settings.test.tsx',
      'test/integration/composer-shortcut-settings.test.tsx',
      'test/integration/settings-frame.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/preferences/ui/ShortcutRecorder.tsx',
    [
      'test/features/preferences/ui/app-shortcut-settings.test.tsx',
      'test/integration/composer-shortcut-settings.test.tsx',
      'test/integration/settings-frame.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/platform/desktop/native-shortcuts.ts',
    [
      'test/platform/desktop/native-shortcuts.test.ts',
      'test/integration/use-app-shortcuts.test.ts',
      'test/features/preferences/ui/app-shortcut-settings.test.tsx',
      'test/integration/onboarding-window-controls.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/routing/use-app-shortcuts.ts',
    [
      'test/integration/use-app-shortcuts.test.ts',
      'test/integration/overlay-shortcut-guard.test.tsx',
      'test/integration/app-shortcuts-wire.test.tsx',
      'test/integration/onboarding-window-controls.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/model/session-artifacts.ts',
    ['test/integration/session-artifacts.test.ts', 'test/integration/app-shortcuts-wire.test.tsx'],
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
    'packages/topos-app/src/features/conversation/ui/composer/ContextUsagePopover.tsx',
    [
      'test/features/conversation/ui/composer/context-usage-popover.test.tsx',
      'test/integration/context-usage-wire.test.tsx',
    ],
  ],
  /*
   * 样式文件也要挂一笔：那条 `--tone-purple` 拼错正是从这里出去的，而拼错一个 CSS
   * 变量名 `tsc` 与 eslint 都看不见——`tone-tokens-defined` 是唯一挡得住它的那一份。
   */
  [
    'packages/topos-app/src/features/conversation/ui/composer/context-usage-popover.module.css',
    [
      'test/shared/theme/tone-tokens-defined.test.ts',
      'test/features/conversation/ui/composer/context-usage-popover.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/shared/theme/tokens.css',
    ['test/shared/theme/tone-tokens-defined.test.ts', 'test/shared/theme/theme-tokens.test.ts'],
  ],
  /*
   * 另外两份样式表——`--destructive` / `--primary` / `--ring` 这三个死变量是从它们里面
   * 扫出来的（与上面那条 `--tone-purple` 同类）。`tone-tokens-defined` 是唯一挡得住
   * 这类拼错的那一份，所以每一份改到的样式表都得挂上它。
   */
  [
    'packages/topos-app/src/features/preferences/ui/app-shortcut-settings.module.css',
    [
      'test/shared/theme/tone-tokens-defined.test.ts',
      'test/features/preferences/ui/app-shortcut-settings.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/queue/composer-queue.module.css',
    [
      'test/shared/theme/tone-tokens-defined.test.ts',
      'test/features/conversation/ui/queue/composer-queue.test.tsx',
    ],
  ],
  ...APP_MANAGEMENT_TARGETS,
];
