/**
 * **界面看到的技能与专家，必须和模型看到的是同一批。**
 *
 * 技能有三层：包自带 → 用户级 `~/.topos/skills` → 工作区级。模型那一侧走
 * `WorkspaceContext.skills`（三层叠好的），而 `skill.list` 从前直接扫工作区目录——
 * 于是界面上只剩工作区里那几个，包自带的五个和用户装的一个都不显示。
 *
 * 后果不报错，只是**界面在说谎**：用户以为自己没有技能，模型却在用它们；
 * 或者用户装了一个技能，在界面上遍寻不着，以为装失败了。
 *
 * `read` 同理：界面点开一个内置技能要看得到正文，而不是"读不出来"。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-asset-layers-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  return { home, host };
}

/** 走真正的 RPC 通道——那是界面唯一的入口。 */
async function rpc(host: ToposHost, method: string, params: unknown = {}): Promise<unknown> {
  const reply = (await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method,
    params,
  })) as { result?: unknown; error?: { message?: string } };
  if (reply.error !== undefined) {
    throw new Error(reply.error.message ?? '调用失败');
  }
  return reply.result;
}

interface ListedAsset {
  readonly name: string;
  readonly description?: string;
}

/** 清单里的名字。资产清单是 `{name, description?}`，取名字要过这一道。 */
function namesOf(listed: unknown): string[] {
  return (listed as readonly ListedAsset[]).map((item) => item.name);
}

function entryOf(listed: unknown, name: string): ListedAsset | undefined {
  return (listed as readonly ListedAsset[]).find((item) => item.name === name);
}

describe('@topos/plugin-skill.list', () => {
  it('列得出包自带的那些——界面不该比模型少看见一批', async () => {
    const { host } = await openHost();
    try {
      const listed = await rpc(host, '@topos/plugin-skill.list');

      expect(namesOf(listed)).toContain('research');
      expect(namesOf(listed)).toContain('reviewing');
    } finally {
      host.dispose();
    }
  });

  it('列得出用户级 ~/.topos/skills 里装的', async () => {
    const { home, host } = await openHost();
    try {
      const dir = path.join(home, 'skills', '我装的');
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), '---\nname: 我装的\n---\n', 'utf8');

      const listed = await rpc(host, '@topos/plugin-skill.list');

      expect(namesOf(listed)).toContain('我装的');
    } finally {
      host.dispose();
    }
  });

  it('读得出内置技能的正文——点开一个却读不出来，用户会以为它坏了', async () => {
    const { host } = await openHost();
    try {
      const read = (await rpc(host, '@topos/plugin-skill.read', { name: 'research' })) as {
        body?: string;
      };

      expect(read.body ?? '').toContain('调研');
    } finally {
      host.dispose();
    }
  });
});

describe('@topos/plugin-subagent.expert-list', () => {
  it('列得出包自带的专家', async () => {
    const { host } = await openHost();
    try {
      const listed = await rpc(host, '@topos/plugin-subagent.expert-list');

      expect(namesOf(listed)).toContain('researcher');
    } finally {
      host.dispose();
    }
  });

  it('读得出内置专家的配置', async () => {
    const { host } = await openHost();
    try {
      const read = (await rpc(host, '@topos/plugin-subagent.expert-read', {
        name: 'researcher',
      })) as { body?: string };

      expect(read.body ?? '').toContain('researcher');
    } finally {
      host.dispose();
    }
  });
});

/**
 * **清单要带描述**：模型那一侧早就看得见（`skillCatalogOf` 把「名字 —— 适用时机」
 * 填进系统提示词），界面上却只有一排 `research`、`reviewing` 这样的标识符。
 * 用户看不出每个是干什么的，只能靠猜或者去翻文件。
 */
describe('清单带描述', () => {
  it('技能清单从 frontmatter 抠出描述', async () => {
    const { host } = await openHost();
    try {
      const workspace = await host.workspaceOf('w1');
      const dir = path.join(workspace.scope.paths.skills, '带描述的');
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, 'SKILL.md'),
        '---\nname: 带描述的\ndescription: 把一个模糊问题查清楚\n---\n\n# 正文\n',
        'utf8',
      );

      const listed = await rpc(host, '@topos/plugin-skill.list');

      expect(entryOf(listed, '带描述的')).toEqual({
        name: '带描述的',
        description: '把一个模糊问题查清楚',
        origin: 'workspace',
        removable: true,
      });
    } finally {
      host.dispose();
    }
  });

  it('包自带的技能也带描述，不是只有工作区那一层才有', async () => {
    const { host } = await openHost();
    try {
      const listed = await rpc(host, '@topos/plugin-skill.list');

      expect(entryOf(listed, 'research')?.description ?? '').toContain('把一个模糊问题查清楚');
    } finally {
      host.dispose();
    }
  });

  /*
   * **抠不出描述不等于不存在。** 工作区里躺着一份用户手写的、没有 frontmatter 的技能，
   * 把它从清单里剔掉等于让它彻底消失——用户会以为自己装失败了，而模型正在用它。
   */
  it('抠不出描述时仍然列出这个名字', async () => {
    const { host } = await openHost();
    try {
      const workspace = await host.workspaceOf('w1');
      const dir = path.join(workspace.scope.paths.skills, '手写的');
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), '就是一段正文，没有任何头部。', 'utf8');

      const listed = await rpc(host, '@topos/plugin-skill.list');

      expect(entryOf(listed, '手写的')).toEqual({
        name: '手写的',
        origin: 'workspace',
        removable: true,
      });
    } finally {
      host.dispose();
    }
  });

  it('专家清单从 JSON 的 description 抠出描述', async () => {
    const { host } = await openHost();
    try {
      await rpc(host, '@topos/plugin-subagent.expert-write', {
        name: '审稿人',
        body: JSON.stringify({ name: '审稿人', description: '只挑毛病，不改代码' }),
      });

      const listed = await rpc(host, '@topos/plugin-subagent.expert-list');

      expect(entryOf(listed, '审稿人')).toEqual({
        name: '审稿人',
        description: '只挑毛病，不改代码',
      });
    } finally {
      host.dispose();
    }
  });

  /*
   * **工作流仍然是名字数组。** 它走 `listNamedDirs` 而不是 `workflows.list()`——
   * 那个来源会整份校验并过滤掉坏模板，对模型是对的，对界面正好相反：
   * 用户得看得见那份坏的才改得动它。
   */
  it('工作流清单不跟着改，仍是名字数组', async () => {
    const { host } = await openHost();
    try {
      await rpc(host, '@topos/plugin-workflow.write', { name: '走查', body: '# 走查\n' });

      const listed = await rpc(host, '@topos/plugin-workflow.list');

      expect(listed).toEqual(['走查']);
    } finally {
      host.dispose();
    }
  });
});

describe('工作区自己的那一层仍然最大', () => {
  it('同名时读到的是工作区里那份', async () => {
    const { host } = await openHost();
    try {
      const workspace = await host.workspaceOf('w1');
      const dir = path.join(workspace.scope.paths.skills, 'research');
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), '这个项目特制的', 'utf8');

      const read = (await rpc(host, '@topos/plugin-skill.read', { name: 'research' })) as {
        body?: string;
      };

      expect(read.body).toBe('这个项目特制的');
    } finally {
      host.dispose();
    }
  });
});
