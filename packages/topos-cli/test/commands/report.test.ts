/**
 * `topos report <runId>` 端到端（tasks 6，spec「可复现的现场导出」）。
 *
 * 跑的是整条链：**先真跑一次运行**（真工作区、真会话日志、真沙箱探测，
 * 只有模型端点是替身），再把那次运行的现场导出来，然后**读回归档文件本身**做断言。
 *
 * 断言落在**归档的字节上**，而不是收集器的返回值上，这一点是刻意的：
 * 归档是要发给别人的东西，"凭证在不在里面"这个问题只有对着落盘的那份文本
 * 才问得准——中间任何一层的对象长什么样都不作数。
 *
 * **本文件不含任何真实凭证。** `FAKE_KEY` 是当场构造的，且刻意不像任何厂商的形状。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { ENV_KEYS, readConfig } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { collectSandboxFacts } from '@/commands/doctor.js';
import { formatReport, reportCommand } from '@/commands/report.js';
import { openProcess } from '@/commands/runtime.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { WORKSPACE_ALIAS } from '@/report/collect.js';
import { REPORT_KIND, REPORT_FORMAT_VERSION } from '@/report/types.js';
import type { ReportArchive } from '@/report/types.js';
import { REPORT_PLACEHOLDER } from '@/report/redact.js';
import { CLI_VERSION } from '@/version.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { ModelTurn, TempHome } from '../fixtures/agent-home.js';

/** 时钟钉死，于是运行标识可推算——`report` 要按它去找现场。 */
const FIXED_TS = 1_700_000_000_000;
const RUN_ID = `run-${FIXED_TS}`;
const SESSION_ID = 'sess-report';

/**
 * 构造的假凭证。
 *
 * 刻意不带任何厂商前缀、也不含掩码星号：`@topos/core` 的模式规则一条都认不出它。
 * 因此它若从归档里消失了，只能是因为**我们知道本次用的就是它**——
 * 这正是白名单式导出要证明的那条路径。
 */
const FAKE_KEY = 'zzk-test-credential-not-real-0000';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

interface Shell {
  readonly io: { out: (t: string) => void; err: (t: string) => void };
  readonly out: string[];
  readonly err: string[];
}

function capture(): Shell {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, out, err };
}

type Env = Readonly<Record<string, string>>;

/** 真跑一次运行。除模型端点外一处没打桩。 */
async function realRun(env: Env, prompt: string, turns: readonly ModelTurn[] = [saysTurn('好')]) {
  return runCli(['run', prompt, '--session', SESSION_ID], capture().io, {
    env,
    now: () => FIXED_TS,
    connect: createInProcessConnector({ modelTransport: fakeModel(turns) }),
  });
}

interface Exported {
  readonly code: number;
  readonly text: string;
  readonly archive: ReportArchive;
  readonly shell: Shell;
}

/** 导一次现场并**读回落盘的那份文本**。 */
async function exportSite(
  env: Env,
  target: string,
  extra: readonly string[] = [],
): Promise<Exported> {
  const shell = capture();
  const code = await runCli([...['report', RUN_ID, '--out', target], ...extra], shell.io, {
    env,
    now: () => FIXED_TS,
  });
  const text = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  return {
    code,
    text,
    archive: text === '' ? ({} as ReportArchive) : (JSON.parse(text) as ReportArchive),
    shell,
  };
}

/** 工作区文件根（沙箱写入的落点）。 */
function filesRoot(env: Env, workspaceId = 'default'): string {
  const config = readConfig(env);
  const runtime = openProcess({ home: config.home, env });
  const root = runtime.layout.workspace(config.userId, workspaceId).files;
  runtime.dispose();
  return root;
}

/** 落盘的会话日志原文（未经任何脱敏）。用来先证明"要抹的东西原本真的在"。 */
function rawSessionLog(env: Env, workspaceId = 'default'): string {
  const config = readConfig(env);
  const runtime = openProcess({ home: config.home, env });
  const dir = runtime.layout.session(config.userId, workspaceId, SESSION_ID).dir;
  runtime.dispose();
  return fs
    .readdirSync(dir)
    .map((name) => fs.readFileSync(path.join(dir, name), 'utf8'))
    .join('\n');
}

describe('凭证不出现在归档里（tasks 6.1，spec 场景）', () => {
  it('日志里带着凭证时，归档里是占位符，**原值一个字节都不剩**', async () => {
    const temp = home();
    const env = temp.env({ [ENV_KEYS.apiKey]: FAKE_KEY });
    await realRun(env, `帮我用 ${FAKE_KEY} 试一下`);

    // **先证明它原本真的在那儿**：不然"归档里没有"可能只是因为压根没记过，
    // 而那样的测试哪天脱敏整个失效了也照样绿。
    expect(rawSessionLog(env)).toContain(FAKE_KEY);

    const exported = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(exported.code).toBe(EXIT_CODES.OK);
    expect(exported.text).not.toContain(FAKE_KEY);
    expect(exported.text).toContain(REPORT_PLACEHOLDER);
  });

  it('配置里的凭证一律换成占位符，而端点只留主机名', async () => {
    const temp = home();
    const env = temp.env({ [ENV_KEYS.apiKey]: FAKE_KEY });
    await realRun(env, '干点活');

    const { archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(archive.config[ENV_KEYS.apiKey]).toBe(REPORT_PLACEHOLDER);
    expect(archive.config[ENV_KEYS.baseUrl]).toBe('http://127.0.0.1:11434');
  });
});

describe('本机绝对路径不出包', () => {
  it('工具输出里的工作区根换成标签——结构层丢了 cwd，文本层不能再漏一次', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');
    // 工具输出的形状由运行时决定，这里直接往日志里放一条**长得一模一样**的正文，
    // 断言的是脱敏，不是某个工具的措辞。
    const root = filesRoot(env);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.txt'), `已写入 ${root}/note.txt`);

    const { text, archive } = await exportSite(env, path.join(temp.home, 'site.json'), [
      '--include-files',
    ]);

    expect(archive.workspace.files[0]?.content).toBe(`已写入 ${WORKSPACE_ALIAS}/note.txt`);
    expect(text).not.toContain(temp.home);
  });
});

describe('未知字段默认不导出（tasks 6.2，spec 场景）', () => {
  it('规则没见过的配置项连键名带值一起不出现，只计入丢弃数', async () => {
    const temp = home();
    const env = temp.env({ TOPOS_UNREGISTERED_KNOB: 'canary-unregistered-value' });
    await realRun(env, '干点活');

    const { text, archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(text).not.toContain('canary-unregistered-value');
    expect(text).not.toContain('TOPOS_UNREGISTERED_KNOB');
    expect(archive.redaction.omittedFields).toBeGreaterThan(0);
  });

  it('归档自己写明脱敏是白名单式的——收到它的人得知道没导出的东西有多少', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');

    const { archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(archive.redaction.policy).toBe('whitelist');
    expect(archive.redaction.placeholder).toBe(REPORT_PLACEHOLDER);
  });
});

describe('默认不含工作区文件正文（tasks 6.4，spec 场景）', () => {
  async function withFile(env: Env): Promise<void> {
    await realRun(env, '干点活');
    const root = filesRoot(env);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'notes.txt'), 'canary-file-body');
  }

  it('缺省导出含清单与摘要，**不含正文**，且归档里标注了这一点', async () => {
    const temp = home();
    const env = temp.env();
    await withFile(env);

    const { text, archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(archive.workspace.files.map((each) => each.path)).toEqual(['notes.txt']);
    expect(archive.workspace.files[0]?.sha256).toHaveLength(64);
    expect(archive.workspace.includesContents).toBe(false);
    expect(text).not.toContain('canary-file-body');
  });

  it('`--include-files` 才带上正文，且归档里同样标注', async () => {
    const temp = home();
    const env = temp.env();
    await withFile(env);

    const { text, archive } = await exportSite(env, path.join(temp.home, 'site.json'), [
      '--include-files',
    ]);

    expect(archive.workspace.includesContents).toBe(true);
    expect(text).toContain('canary-file-body');
  });

  it('两种导出的差别只在正文上：清单与摘要一模一样', async () => {
    const temp = home();
    const env = temp.env();
    await withFile(env);

    const bare = await exportSite(env, path.join(temp.home, 'bare.json'));
    const full = await exportSite(env, path.join(temp.home, 'full.json'), ['--include-files']);

    expect(
      full.archive.workspace.files.map((each) => [each.path, each.bytes, each.sha256]),
    ).toEqual(bare.archive.workspace.files.map((each) => [each.path, each.bytes, each.sha256]));
  });
});

describe('归档含版本信息与沙箱事实（tasks 6.5）', () => {
  it('版本那一栏报得出命令行、运行时与协议', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');

    const { archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(archive.versions.cli).toBe(CLI_VERSION);
    expect(archive.versions.core).toMatch(/^\d+\.\d+\.\d+/);
    expect([archive.versions.node, archive.versions.platform]).toEqual([
      process.version,
      process.platform,
    ]);
  });

  it('沙箱那一栏与自检出自**同一次探测**：两处各报一套是最能误导人的不一致', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');

    const { archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(archive.sandbox).toEqual(collectSandboxFacts(env));
  });

  it('不允许"沙箱可用但完整性未知"——那比没有这一栏更糟', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');

    const { archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(archive.sandbox.available).toBe(archive.sandbox.enforcement !== undefined);
    expect(archive.sandbox.available).toBe(archive.sandbox.backend !== undefined);
  });
});

describe('会话日志与跨度', () => {
  it('会话事件真的进了归档，且带着分片数', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '把这句记下来');

    const { archive } = await exportSite(env, path.join(temp.home, 'site.json'));
    const types = archive.session.events.map((each) => each.event['type']);

    expect(archive.session.sessionId).toBe(SESSION_ID);
    expect(types).toContain('user.message');
    expect(types).toContain('assistant.message');
    expect(archive.session.segmentCount).toBeGreaterThan(0);
  });

  it('跨度尚未由运行时产出，归档如实报"没产出"而不是报零条', async () => {
    // 这条同时是**跳闸开关**：哪天 core 真开始写 spans.jsonl，它会红，
    // 提醒把 README 里那条协议缺口划掉。
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');

    const { archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect(archive.spans).toEqual({ present: false, count: 0, records: [] });
  });

  it('归档自述身份与格式版本：一个裸文件不必靠文件名就能被认出来', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');

    const { archive } = await exportSite(env, path.join(temp.home, 'site.json'));

    expect([archive.kind, archive.formatVersion]).toEqual([REPORT_KIND, REPORT_FORMAT_VERSION]);
    expect(archive.run).toEqual({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      workspaceId: 'default',
      userId: 'local',
      startedAt: expect.any(Number) as number,
    });
  });
});

describe('已被清理或不存在的运行：可读的失败，不是崩溃', () => {
  it('索引里没有这次运行时点名它，退出码是参数错误', async () => {
    const temp = home();
    const shell = capture();

    const code = await runCli(['report', 'run-never-happened'], shell.io, { env: temp.env() });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('')).toContain('run-never-happened');
    expect(shell.out).toEqual([]);
  });

  it('运行标识非法时**在碰文件系统之前**就拒绝——它会被拼进文档键', async () => {
    const temp = home();
    const shell = capture();

    const code = await runCli(['report', '../../etc/passwd'], shell.io, { env: temp.env() });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('')).toContain('非法');
  });

  it('工作区被删掉后导出：报一行人话，不抛栈，也不写出半份归档', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');
    const config = readConfig(env);
    const runtime = openProcess({ home: config.home, env });
    const workspaceDir = runtime.layout.workspace(config.userId, 'default').dir;
    runtime.dispose();
    fs.rmSync(workspaceDir, { recursive: true, force: true });

    const target = path.join(temp.home, 'site.json');
    const exported = await exportSite(env, target);

    expect(exported.code).toBe(EXIT_CODES.USAGE);
    expect(exported.shell.err.join('')).toContain(RUN_ID);
    expect(fs.existsSync(target)).toBe(false);
  });
});

describe('导出摘要的措辞', () => {
  /** 一份最小归档：只填要考察的那几处。纯函数的呈现由它喂。 */
  function archiveWith(overrides: Partial<ReportArchive>): ReportArchive {
    return {
      kind: REPORT_KIND,
      formatVersion: REPORT_FORMAT_VERSION,
      generatedAt: FIXED_TS,
      run: { runId: RUN_ID, sessionId: SESSION_ID, workspaceId: 'w', userId: 'u', startedAt: 0 },
      redaction: {
        policy: 'whitelist',
        placeholder: REPORT_PLACEHOLDER,
        omittedFields: 3,
        note: '',
      },
      versions: {
        cli: CLI_VERSION,
        core: '0.0.0',
        protocolMajor: 1,
        protocolMinor: 0,
        node: 'v20',
        platform: 'linux',
        arch: 'x64',
      },
      sandbox: {
        available: false,
        backend: undefined,
        enforcement: undefined,
        required: 'partial',
        detail: '',
      },
      config: {},
      session: { sessionId: SESSION_ID, segmentCount: 1, eventCount: 2, events: [] },
      spans: { present: true, count: 4, records: [] },
      workspace: {
        workspaceId: 'w',
        fileCount: 0,
        totalBytes: 0,
        includesContents: false,
        files: [],
      },
      ...overrides,
    };
  }

  it('沙箱没有可用后端时说的是"无可用后端"，不是空白', () => {
    expect(formatReport('/tmp/site.json', archiveWith({}))).toContain('无可用后端');
  });

  it('跨度真有记录时报条数，而不是一律"未产出"', () => {
    expect(formatReport('/tmp/site.json', archiveWith({}))).toContain('4 条');
  });
});

describe('落盘位置', () => {
  it('不给 --out 时落在当前目录，文件名带运行标识', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');
    const shell = capture();

    const code = await reportCommand(
      { runId: RUN_ID, out: undefined, includeFiles: false },
      { io: shell.io, env, cwd: temp.home, now: () => FIXED_TS },
    );

    expect(code).toBe(EXIT_CODES.OK);
    expect(fs.existsSync(path.join(temp.home, `topos-report-${RUN_ID}.json`))).toBe(true);
  });

  it('带上正文时打出的那几行必须**明说**——归档从此不能随手转发', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');

    const exported = await exportSite(env, path.join(temp.home, 'site.json'), ['--include-files']);

    expect(exported.shell.out.join('\n')).toContain('含正文');
  });

  it('导完之后打出的那几行说清了含没含正文与丢了多少字段', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(env, '干点活');

    const exported = await exportSite(env, path.join(temp.home, 'site.json'));
    const printed = exported.shell.out.join('\n');

    expect(printed).toContain(RUN_ID);
    expect(printed).toContain('不含正文');
    expect(printed).toContain(String(exported.archive.redaction.omittedFields));
  });
});
