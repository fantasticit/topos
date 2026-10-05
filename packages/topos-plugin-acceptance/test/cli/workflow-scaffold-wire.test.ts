import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { WORKFLOW_FILE_NAME, workflowRootOf } from '@topos/plugin-workflow/node';

import { runCli } from '@cli/cli.js';
import { advance, initialSetupState, isComplete, type WizardRunner } from '@cli/commands/setup.js';
import { makeHome, type TempHome } from '@cli-test/fixtures/agent-home.js';

const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];
const CLI_TEST_ROOT = path.resolve(import.meta.dirname, '../../../topos-cli/test/commands');

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

function wizard(answers: Readonly<Record<string, string>>): WizardRunner {
  return async (fields, context) => {
    let state = initialSetupState(context.defaults);
    for (const field of fields) {
      state = advance(state, answers[field.key] ?? '');
    }
    return isComplete(state) ? state.values : undefined;
  };
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

describe('CLI 脚手架不拥有 Workflow 目录', () => {
  it('真实 init 与 ws new 都不创建旧扁平模板', async () => {
    const initialized = home();
    const initHomedir = home();
    const initCode = await runCli(['init'], SILENT, {
      env: { TOPOS_ASCII: '1' },
      homedir: initHomedir.home,
      isTty: true,
      runWizard: wizard({
        userId: 'workflow-user',
        workspaceId: 'workflow-init',
        home: initialized.home,
        baseUrl: 'http://127.0.0.1:11434/v1',
        apiKey: 'workflow-test-key',
        model: 'workflow-test-model',
      }),
    });
    const initWorkspace = path.join(
      initialized.home,
      'users',
      'workflow-user',
      'workspaces',
      'workflow-init',
    );

    const created = home();
    const wsHomedir = home();
    const wsCode = await runCli(['ws', 'new', 'workflow-ws'], SILENT, {
      env: created.env(),
      homedir: wsHomedir.home,
    });
    const wsWorkspace = path.join(created.home, 'users', 'local', 'workspaces', 'workflow-ws');

    expect([initCode, wsCode]).toEqual([0, 0]);
    expect(
      [initWorkspace, wsWorkspace].map((root) =>
        fs.existsSync(path.join(workflowRootOf(root), 'look-first.md')),
      ),
    ).toEqual([false, false]);
  });

  it('真实 ws new 不删除或覆盖 owner 目录里的既有字节', async () => {
    const temp = home();
    const fakeHomedir = home();
    const workspaceId = 'kept-workflow';
    const workspaceDir = path.join(temp.home, 'users', 'local', 'workspaces', workspaceId);
    const root = workflowRootOf(workspaceDir);
    const legacy = path.join(root, 'look-first.md');
    const owned = path.join(root, 'kept', WORKFLOW_FILE_NAME);
    fs.mkdirSync(path.dirname(owned), { recursive: true });
    fs.writeFileSync(legacy, 'legacy bytes\n', 'utf8');
    fs.writeFileSync(owned, 'owned bytes\n', 'utf8');

    const code = await runCli(['ws', 'new', workspaceId], SILENT, {
      env: temp.env(),
      homedir: fakeHomedir.home,
    });

    expect(code).toBe(0);
    expect(fs.readFileSync(legacy, 'utf8')).toBe('legacy bytes\n');
    expect(fs.readFileSync(owned, 'utf8')).toBe('owned bytes\n');
    expect(fs.readdirSync(root).sort()).toEqual(['kept', 'look-first.md']);
  });

  it('CLI 的脚手架与命令用例不再保存 Workflow 路径知识', () => {
    const offenders = ['scaffold.test.ts', 'init.test.ts', 'ws-default-root.test.ts'].filter(
      (file) =>
        /(?:look-first\.md|paths\.workflows|['"]workflows['"])/u.test(
          fs.readFileSync(path.join(CLI_TEST_ROOT, file), 'utf8'),
        ),
    );

    expect(offenders).toEqual([]);
  });
});
