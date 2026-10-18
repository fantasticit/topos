/**
 * 四块可选能力**真的装到了模型面前**（工作项 / 子代理 / 流程 / 团队）。
 *
 * 这条以前是整块断的，且断法与记忆那次一模一样：`@topos/core` 把每块都做成显式
 * 开关（不给配置即整块不装），而命令行一个都没拨。后果没有任何现象——工具表里
 * 少几条、提示词里少几节，模型不报错，它只会如实告诉用户"我做不到"。
 * 实测截图里那句「我的工具集里没有派生子代理的能力」就是这么来的。
 *
 * 断言落在两处，缺一不可：
 *
 *  1. **模型请求的工具表**——能力有没有真的到模型手上；
 *  2. **会话日志里 `system.prompt` 的 `sections`**——提示词那一节有没有装上。
 *     用结构化的节清单而不是正文措辞：文案改一次就得改一次用例，
 *     而那样的用例只会拖着人不敢改提示词。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { openSessionLog } from '@topos/core';
import { WORKFLOW_FILE_NAME, workflowRootOf } from '@topos/plugin-workflow/node';

import { runCli } from '@cli/cli.js';
import { ENV_KEYS } from '@cli/commands/config.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { openProcess, openWorkspace } from '@cli/commands/runtime.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { FakeModel, TempHome } from '@cli-test/fixtures/agent-home.js';
import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

const FIXED_TS = 1_700_000_000_000;
const SESSION_ID = 'sess-caps';
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await createOfficialPluginRuntimeFixture([
    'artifact',
    'automation',
    'context',
    'memory',
    'skill',
    'subagent',
    'team',
    'work',
    'workflow',
  ]);
});

afterAll(async () => {
  await plugins.revoke();
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function runOnce(
  temp: TempHome,
  extra: Readonly<Record<string, string>> = {},
  registry = plugins.registry,
): Promise<{ model: FakeModel; env: Readonly<Record<string, string>> }> {
  const env = temp.env(extra);
  const model = fakeModel([saysTurn('好')]);
  const code = await runCli(['run', '干点活', '--session', SESSION_ID], SILENT, {
    env,
    now: () => FIXED_TS,
    connect: createInProcessConnector({
      modelTransport: model,
      now: () => FIXED_TS,
      pluginContributions: registry,
    }),
  });
  expect(code).toBe(0);
  return { model, env };
}

/** 在命令行缺省工作区里登记一份流程；流程节只在登记数大于 0 时装上。 */
async function seedWorkflow(temp: TempHome): Promise<void> {
  const dir = path.join(
    workflowRootOf(path.join(temp.home, 'users', 'local', 'workspaces', 'default')),
    'look-first',
  );
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, WORKFLOW_FILE_NAME),
    '---\ndescription: 先检查再行动\nwhenToUse: 需要先核对现状的任务\n---\n\n## 检查\n\n[必经] 先核对输入。\n',
    'utf8',
  );
}

function toolNames(model: FakeModel): readonly string[] {
  return (model.requests[0]?.tools ?? []).map((one) => one.name);
}

/** 本次装配用了哪几节提示词。**结构化**，不看正文一个字。 */
async function sectionsOf(env: Readonly<Record<string, string>>): Promise<readonly string[]> {
  const runtime = openProcess({ home: env[ENV_KEYS.home] as string, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
      pluginContributions: plugins.registry,
    });
    try {
      const records = await openSessionLog({
        store: workspace.events,
        sessionId: SESSION_ID,
      }).records();
      for (const record of records) {
        if (record.value.type === 'system.prompt') {
          // 记的是各节的绝对路径；这里只留文件名——断言不该跟着别人的目录布局走。
          return (record.value.sections ?? []).map((one) => one.split(/[\\/]/).pop() ?? one);
        }
      }
      return [];
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

describe('缺省装配：五块能力都在模型手上', () => {
  it('Context owner 存在时把回读工具交给真实 CLI 运行', async () => {
    const temp = home();

    const { model } = await runOnce(temp);

    expect(toolNames(model)).toContain('blob_read');
  });

  it('Context owner 缺席时 CLI 没有静态回退复活回读工具', async () => {
    const withoutContext = await createOfficialPluginRuntimeFixture([]);
    try {
      const temp = home();

      const { model } = await runOnce(temp, {}, withoutContext.registry);

      expect(toolNames(model)).not.toContain('blob_read');
    } finally {
      await withoutContext.revoke();
    }
  });

  it('workflow_list 读取工作区真实模板，并把名字写进下一轮模型历史', async () => {
    const temp = home();
    const env = temp.env();
    const runtime = openProcess({ home: temp.home, env });
    try {
      const agentRoot = path.join(temp.home, 'checked-out-project');
      await mkdir(agentRoot, { recursive: true });
      const workspace = await openWorkspace(runtime, {
        userId: 'local',
        workspaceId: 'default',
        createIfMissing: true,
        root: agentRoot,
      });
      try {
        expect(workspace.scope.root).toBe(agentRoot);
        expect(workspace.scope.dir).not.toBe(agentRoot);
        const workflowDir = path.join(workflowRootOf(workspace.scope.dir), 'look-first');
        await mkdir(workflowDir, { recursive: true });
        await writeFile(
          path.join(workflowDir, WORKFLOW_FILE_NAME),
          [
            '---',
            'description: 先检查再行动',
            'whenToUse: 需要先核对现状的任务',
            '---',
            '',
            '## 检查',
            '',
            '[必经] 先核对输入。',
            '',
          ].join('\n'),
          'utf8',
        );
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
    const model = fakeModel([
      callsToolTurn('workflow-list', 'workflow_list', {}),
      saysTurn('完成'),
    ]);
    await runCli(['run', '列出流程', '--session', SESSION_ID], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions: plugins.registry,
      }),
    });

    expect(JSON.stringify(model.requests[1]?.messages ?? [])).toContain('look-first');
  });

  it('工具表里有工作项、子代理、流程、记忆与技能五组', async () => {
    const temp = home();

    const { model } = await runOnce(temp);
    const names = toolNames(model);

    expect(names).toContain('work_create');
    expect(names).toContain('subagent_start');
    expect(names).toContain('workflow_load');
    expect(names).toContain('memory_write');
    /*
     * **`Skill` 现在也要单独点名。** 它此前是 `DEFAULT_TOOL_NAMES` 的第一项，
     * 装配点一个字都不用写；随 `@topos/plugin-skill` 外置之后变成"装了才有"，
     * 而漏装**不响**：模型看不见清单、也没有取正文的路，它只会把每件事从头
     * 自己想一遍，包里预制的那批做法说明一个字都用不上。
     */
    expect(names).toContain('Skill');
  });

  it('提示词里对应的几节也装上了——有工具而没说明，模型未必会用', async () => {
    const temp = home();

    const { env } = await runOnce(temp);
    const sections = await sectionsOf(env);

    /*
     * **文件名全换了，因为这几节都换了包**：记忆去了 `@topos/plugin-memory`
     * （`25-memory.md` → `52-memory.md`）、流程去了 `@topos/plugin-workflow`
     * （`30-workflow.md` → `60-workflow.md`）、工作项与审批去了 `@topos/plugin-work`
     * （`24-work.md` → `50-work.md`、`26-approval.md` → `51-approval.md`）、
     * 子代理去了 `@topos/plugin-subagent`（`34-subagent.md` → `66-subagent.md`）。
     * 序号跟着 `PLUGIN_ORDER_RANGE = [50, 89]` 挪到安全约束节之后，那是
     * `topos-pluggable-core/tasks.md` 定死的映射表。
     *
     * 断言仍落在**文件名**上而不是节 id：id 只说"这一节叫什么"，文件名同时说出
     * "它从哪个包来"——而本用例守的正是"插件那一节真的被这个宿主接上了"。
     */
    expect(sections).toContain('50-work.md');
    expect(sections).toContain('52-memory.md');
    // 技能去了 `@topos/plugin-skill`（`28-skills.md` → `56-skills.md`）。
    expect(sections).toContain('56-skills.md');
    expect(sections).toContain('66-subagent.md');
    // 一份流程都没登记：「先查流程」那一节不装，写模板的规则那一节仍在。
    expect(sections).not.toContain('60-workflow.md');
    expect(sections).toContain('61-workflow-authoring.md');
  });

  it('登记了流程时流程节装上', async () => {
    const temp = home();
    await seedWorkflow(temp);

    const { env } = await runOnce(temp);

    expect(await sectionsOf(env)).toContain('60-workflow.md');
  });

  /**
   * **技能那一节还带着一个变量**，而它漏了的失败形态与上面那条相反：那一节照常
   * 渲染，`{{skillRoster}}` 被插件那句兜底话顶掉（"本次装配没有提供技能名称"）。**零报错**。
   *
   * 因此判据必须落在**模型真正收到的系统消息正文**上，而不是节清单：装了包、
   * 接了目录、拨了标志，四件事做了三件，节清单照样全绿。
   *
   * ## 判据是"名称在提示词里，描述不在"
   *
   * 那份清单实测 2,287 字符，整份进系统提示词、每一轮请求都发，而绝大多数轮次一份
   * 技能都不用；完整清单全撤后，模型又经常不会主动查询。现在只把有上限的**名称索引**
   * 留在提示词，适用时机与正文仍按需取；名称正是"变量真的递到了"的证据。
   */
  it('技能那一格是真实名称，不是兜底话——只接目录不递名称是不响的那条路', async () => {
    const temp = home();

    const { model } = await runOnce(temp);
    const system = JSON.stringify(
      model.requests[0]?.messages.find((one) => one.role === 'system') ?? {},
    );

    expect(system).toContain('humanizer');
    expect(system).not.toContain('没有提供技能名称');
    // 完整描述仍不在这里——它才是清单体积的大头。
    expect(system).not.toContain('模糊问题');
  });

  /**
   * 审批那一节的启用条件是 `work && (permission || ask)`。命令行一直传着应答通道，
   * 却因为没装工作项而连带丢了这一节——一个开关拉低了两节，这正是它值得单独钉住的理由。
   *
   * 它现在与工作项**同包**（`@topos/plugin-work`，`26-approval.md` → `51-approval.md`）：
   * 那一节从头到尾讲的是"需要审批的工作项怎么登记"，留在 core 的话，没装工作项面的
   * 部署会读到一段关于自己没有的东西的指令。
   */
  it('审批那一节跟着工作项一起回来了', async () => {
    const temp = home();

    const { env } = await runOnce(temp);

    expect(await sectionsOf(env)).toContain('51-approval.md');
  });
});

describe('每块都关得掉', () => {
  /** 工作项是钉死的上下文插件的必需依赖：与钉死项同等强制开启（用户裁决 2026-10-11，design §23.27）。 */
  it('工作项被必备插件依赖，TOPOS_WORK=0 关不掉，依赖它的流程照旧', async () => {
    const temp = home();
    await seedWorkflow(temp);

    const { model, env } = await runOnce(temp, { TOPOS_WORK: '0' });
    const names = toolNames(model);

    expect(names).toContain('work_create');
    expect(names).toContain('workflow_load');
    const sections = await sectionsOf(env);
    expect(sections).toContain('50-work.md');
    expect(sections).toContain('60-workflow.md');
  });

  it('关掉子代理，只有子代理消失', async () => {
    const temp = home();

    const { model, env } = await runOnce(temp, { TOPOS_SUBAGENT: '0' });

    expect(toolNames(model)).not.toContain('subagent_start');
    expect(toolNames(model)).toContain('work_create');
    expect(await sectionsOf(env)).not.toContain('66-subagent.md');
  });

  it('关掉流程，工作项还在', async () => {
    const temp = home();
    // 先登记一份：否则流程节本来就不装，「关掉之后不在」这条断言判不出区别。
    await seedWorkflow(temp);

    // 门闩名由 owner manifest 的 `environmentKey` 声明，CLI 通用读取，不再有平台映射。
    const { model, env } = await runOnce(temp, { TOPOS_WORKFLOW: '0' });

    expect(toolNames(model)).not.toContain('workflow_load');
    expect(toolNames(model)).toContain('work_create');
    const sections = await sectionsOf(env);
    expect(sections).not.toContain('60-workflow.md');
    expect(sections).not.toContain('61-workflow-authoring.md');
  });
});

describe('团队要一个真的定义，不凭空造身份', () => {
  it('没点名团队即单人会话：没有黑板', async () => {
    const temp = home();

    const { model, env } = await runOnce(temp);

    expect(toolNames(model)).not.toContain('blackboard_write');
    const sections = await sectionsOf(env);
    for (const section of ['64-team-admin.md', '68-team.md', '69-team-member.md']) {
      expect(sections).not.toContain(section);
    }
  });

  it('catalog 快照停用 Team 时运行成功，工具与提示词节都不复活', async () => {
    const temp = home();

    // 门闩名由 owner manifest 的 `environmentKey` 声明，CLI 通用读取。
    const { model, env } = await runOnce(temp, { TOPOS_TEAM: '0' });

    expect(toolNames(model)).not.toContain('team_start');
    expect(toolNames(model)).not.toContain('blackboard_write');
    expect(await sectionsOf(env)).not.toContain('68-team.md');
  });
});

describe('技能安装工具接到了模型手上', () => {
  it('缺省装上 `skill_install`', async () => {
    const temp = home();

    const { model } = await runOnce(temp);

    // 模型用 `Bash` 跑 `topos skill add` 必然失败：技能装在 `<ws>/skills/`，
    // 而沙箱的可写边界是 `<ws>/files/`。这个工具是它唯一走得通的路。
    expect(toolNames(model)).toContain('skill_install');
  });
});

/**
 * **哪几个环境键是布尔开关，哪几个不是。**
 *
 * `ENV_KEYS` 是一张混装的平表：`TOPOS_HOME` / `TOPOS_WORKSPACE` / `TOPOS_MODEL` /
 * `TOPOS_SHELL` 都是取值；正式插件声明的环境键才是部署门闩，由目录通用读取（硬切 C6-4 之后
 * 组合根不再直接读任何一个插件的门闩）。
 *
 * 扫的是**源码里自行解释环境开关的调用**，不是某张手抄的名单——手抄的那份漏掉下一个新开关时
 * 同样不报错，而这正是那次误用的形态本身。D1 之后开关的解释只在 `@topos/plugin-runtime` 的
 * `resolvePluginEnablement` 里，命令行源码里一处都不该有。
 */
describe('布尔开关那一档', () => {
  it('组合根不再直接读取任何插件的环境门闩', async () => {
    const { readFile, readdir } = await import('node:fs/promises');
    const path = await import('node:path');

    const root = path.resolve(process.cwd(), '../topos-cli/src');
    const files: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.name.endsWith('.ts')) {
          files.push(full);
        }
      }
    };
    await walk(root);

    const switches = new Set<string>();
    for (const file of files) {
      const text = await readFile(file, 'utf8');
      if (/\bcapabilityEnabled\(|\benvironmentSwitchOf\(/.test(text)) {
        switches.add(path.relative(root, file));
      }
    }

    // 元断言：扫空了的话下面那条恒真，而这正是本轮抓到过的一次假绿。
    expect(files.length).toBeGreaterThan(10);
    expect(files.some((file) => file.endsWith('config.ts'))).toBe(true);
    expect([...switches].sort()).toEqual([]);
  });
});
