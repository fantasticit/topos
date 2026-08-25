/**
 * 端到端冒烟的夹具插件：一份**手写的 `.mjs`**，零 import。
 *
 * 形状照 `@topos/plugin-skill` 的 `create-topos-plugin/SKILL.md` 那份示例——注册面
 * 六个方法**各用一次**，因为这份夹具存在的全部理由就是证明那六个方法在真实加载链上
 * 各自真的落到了地方。
 *
 * **不许出现任何 `@topos/*` 的 import**，理由是物理的：插件从
 * `<TOPOS_HOME>/plugins/<目录>/` 被动态导入，Node 从那个目录往上找 `node_modules`，
 * 而运行时装在别处——那条解析链上根本没有 `@topos/core`。
 *
 * ## 提示词目录写的是相对路径，与那份示例逐字相同
 *
 * `{ dir: 'prompts' }`。包根由运行时拼上去（`composition/kernel-plugins.ts` 的
 * `promptDirUnderRoot`），插件不必知道自己被装到了磁盘上的哪儿。
 *
 * 这里从前写的是 `fileURLToPath(new URL('prompts', import.meta.url))`——那是绕开
 * "拒收任何非绝对路径"的唯一办法，而它要 `import '节点内置模块'`，与这份示例通篇
 * "零 import"的立身之本直接对立。**改回相对路径之后，这份夹具与技能正文再无偏离**，
 * 于是它同时也是那份正文的可执行副本：正文教错了，这条冒烟当场红。
 */

/**
 * 顶层代码。**这一行就是「加载顺序」那条断言的观测点**：授信没过就不该 import，
 * 于是这个计数器必须还是 0（不是"activate 没被调"，是"这个文件一行都没跑"）。
 *
 * 用 `globalThis` 而不是写一个标记文件：插件被 import 进的正是跑用例的这个进程，
 * 而"零 import"这条规矩不许这份夹具去引 `node:fs`。
 */
globalThis.__toposSmokeTopLevelRuns = (globalThis.__toposSmokeTopLevelRuns ?? 0) + 1;

/** 这条事实的正文。投影器只许**原样搬运**它，一个字都不许在投影时现拼。 */
const NOTE_TEXT = '冒烟插件在这次运行装配完成时记下的一条事实。';

/** 1. 工具：名字要与 package.json 的 registers.tools 对得上。 */
const smokeEcho = {
  name: 'smoke_echo',
  description: '把调用方给的一段文本原样回显。text 为空时返回 ok:false 并说明原因。',
  inputSchema: {
    type: 'object',
    properties: { text: { type: 'string', description: '要回显的文本' } },
    required: ['text'],
  },
  /** input 是模型给的，一律当作不可信的 unknown。 */
  async execute(input) {
    const text = typeof input?.text === 'string' ? input.text.trim() : '';
    if (text === '') {
      return { ok: false, code: 'invalid-input', output: 'text 必须是一个非空字符串。' };
    }
    return { ok: true, output: text };
  },
};

/** 2. 专家：一份文本，运行时只问你要文本，不猜它在你包里的哪个目录。 */
const EXPERTS = {
  'smoke-analyst': JSON.stringify({
    name: 'smoke-analyst',
    description: '冒烟用的只读分析员：只回显文本，不改动任何文件。',
    tools: ['smoke_echo'],
  }),
};

/**
 * 5. 模型可见事件：给下面第 6 步写下的那条事实配一条投影规则。
 *
 * 正文整段来自事件本身。多拼一个字（哪怕只是加个标题）都会被守卫判成「凭空拼接」，
 * 当场把这一次投影降级成"投影器不在场"。
 */
function projectNote(event) {
  return {
    kind: 'message',
    role: 'user',
    content: [{ kind: 'text', text: String(event.payload.text) }],
  };
}

/**
 * 6. 拦截器：这次运行装配好之后跑一次，把上面那条事实写进会话日志。
 *
 * 与示例一样写成"装配时无条件落一条"，好让夹具保持自包含——真实插件会按 `run` 上
 * 已经发生的事情决定要不要写。
 */
function attachNote({ run, config }) {
  run.session.log
    .append([
      { type: 'extension', extType: 'topos-plugin-smoke.note', payload: { text: NOTE_TEXT } },
    ])
    .catch((error) => {
      // 失败不吞：唯一的出口是 config.events，且它可能不存在，永远可选调用。
      config.events?.({
        type: 'notice',
        level: 'warn',
        message: `冒烟事件落盘失败：${String(error)}`,
      });
    });
  return undefined; // 一次性动作，没有需要撤销的东西
}

/** 运行时在**授信通过、动态导入之后**调它，每个进程一次。 */
export function activate(registry) {
  // 1. 工具贡献是一个函数，按运行求值；这里用不到上下文就直接忽略它。
  registry.addToolExtension(() => [smokeEcho]);

  // 2. 专家贡献按包绑名：两个插件撞了同名专家，用户删的是这个包。
  registry.addExpertSource({
    async load(name) {
      return EXPERTS[name] ?? null; // 「没有这个名字」是正常状态，返回 null，不要抛
    },
    async list() {
      return Object.keys(EXPERTS);
    },
  });

  // 3. 提示词节：只登记目录本身；目录里每个 .md 自带 frontmatter（id / order / when）。
  //    写包根下的相对路径就行，包根由运行时拼上去，理由见文件头。
  registry.addPromptDirectory({ dir: 'prompts' });

  // 4. 斜杠命令：展开后当一次普通用户输入发出去。
  registry.addSlashCommand({
    name: 'smoke',
    summary: '让模型原样复述一句话',
    argHint: '<一句话>',
    action: { kind: 'send', template: '请复述：{args}' },
  });

  // 5. 给事件类型配投影规则（实现见上）。
  registry.addModelVisibleEvent('topos-plugin-smoke.note', projectNote);

  // 6. 真正产出上面那条事件（实现见上）。插件拦截器的 order 必须 >= 100。
  registry.addRunInterceptor({
    id: 'topos-plugin-smoke.watch',
    order: 100,
    attach: attachNote,
  });
}
