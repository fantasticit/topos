/**
 * `topos doctor`（tasks 5.5，design D2，spec「环境自检」）。
 *
 * design 把它列为**必需**，理由只有一条：沙箱的可用后端与**强制完整性**随主机而变，
 * 用户必须能一眼看到自己这台机器上实际拿到的是哪一档。因此本文件里分量最重的
 * 不是"三项都会打印"，而是两条：
 *
 *  1. **不允许出现"沙箱可用但完整性未知"。** 一份报告"沙箱已启用"却不说是 full
 *     还是 partial 的自检，比没有自检更糟——它让人以为自己受保护。
 *  2. **一项探测失败不把整条自检带下水。** 自检存在的意义就是在环境不全时告诉你
 *     缺了什么；它自己先崩掉，等于把"哪里坏了"换成了"整个都坏了"。
 *
 * 沙箱那一项**用的是这台主机上真的沙箱**，不打桩：打了桩，本文件就只能证明
 * "如果沙箱这么说我们就这么印"，而 design 要的恰恰是"这台机器实际给了什么"。
 * 断言因此写成**跨主机都成立的不变量**，而不是钉死 seatbelt 或 bwrap。
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';

import { SANDBOX_ENFORCEMENTS } from '@topos/core';
import type { SandboxEnforcement } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { ENV_KEYS, readConfig } from '@/commands/config.js';
import {
  collectDoctorFacts,
  doctorCommand,
  doctorExitCode,
  formatDoctor,
} from '@/commands/doctor.js';
import type { DoctorFacts, EndpointProbe } from '@/commands/doctor.js';
import { openProcess } from '@/commands/runtime.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { CLI_VERSION } from '@/version.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function capture(): { io: { out: (t: string) => void; err: (t: string) => void }; out: string[] } {
  const out: string[] = [];
  return { io: { out: (t) => out.push(t), err: (t) => out.push(t) }, out };
}

const REACHABLE: EndpointProbe = async () => ({ ok: true, detail: 'HTTP 404' });
const UNREACHABLE: EndpointProbe = async () => ({ ok: false, detail: 'connect ECONNREFUSED' });

/** 造一份完整的事实，只改要考察的那一处。纯函数的呈现与退出码由它喂。 */
function factsWith(overrides: {
  endpoint?: Partial<DoctorFacts['endpoint']>;
  sandbox?: Partial<DoctorFacts['sandbox']>;
  skills?: Partial<DoctorFacts['skills']>;
}): DoctorFacts {
  return {
    endpoint: {
      configured: true,
      missing: [],
      reachable: true,
      detail: 'HTTP 200',
      sources: {
        userId: 'default',
        workspaceId: 'default',
        baseUrl: 'env',
        apiKey: 'env',
        model: 'env',
      },
      ...overrides.endpoint,
    },
    sandbox: {
      available: true,
      backend: 'some-backend',
      enforcement: 'full',
      required: 'full',
      detail: '所承诺的文件效果均由内核强制',
      ...overrides.sandbox,
    },
    skills: { discovered: true, names: [], detail: '工作区里没有技能目录', ...overrides.skills },
  };
}

describe('端点连通性：真去问，不看配置里写了什么', () => {
  it('未配置端点时点名缺了哪几项，且**一个请求都不发**', async () => {
    let probed = 0;
    const facts = await collectDoctorFacts({
      io: capture().io,
      env: { [ENV_KEYS.home]: home().home },
      probeEndpoint: async () => {
        probed += 1;
        return { ok: true, detail: '' };
      },
    });

    expect([probed, facts.endpoint.configured, [...facts.endpoint.missing]]).toEqual([
      0,
      false,
      [ENV_KEYS.baseUrl, ENV_KEYS.apiKey, ENV_KEYS.model],
    ]);
  });

  it('探针说不通时退出码不是 0——脚本要能据此拦住一次注定跑不动的部署', async () => {
    const temp = home();
    const bad = await doctorCommand({
      io: capture().io,
      env: temp.env(),
      probeEndpoint: UNREACHABLE,
    });
    const good = await doctorCommand({
      io: capture().io,
      env: temp.env(),
      probeEndpoint: REACHABLE,
    });

    // 沙箱不可用的主机上两者都会被码 5 顶掉，那时这条比较无意义；
    // 有沙箱时它必须成立：可达与不可达不能收敛到同一个码。
    if (good === EXIT_CODES.OK) {
      expect(bad).toBe(EXIT_CODES.ERROR);
    } else {
      expect([bad, good]).toEqual([EXIT_CODES.SANDBOX_UNAVAILABLE, EXIT_CODES.SANDBOX_UNAVAILABLE]);
    }
  });

  it('缺省探针**真发一次请求**：4xx 也算通，因为探的是链路不是状态码', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const facts = await collectDoctorFacts({
        io: capture().io,
        env: home().env({ [ENV_KEYS.baseUrl]: `http://127.0.0.1:${port}/v1` }),
      });

      expect([facts.endpoint.reachable, facts.endpoint.detail]).toEqual([true, 'HTTP 404']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('缺省探针连不上时如实报不可达，而不是抛出去', async () => {
    // 端口 1 是保留端口，本机不会有人在听；连接被拒即刻返回，不会拖慢用例。
    const facts = await collectDoctorFacts({
      io: capture().io,
      env: home().env({ [ENV_KEYS.baseUrl]: 'http://127.0.0.1:1/v1' }),
      timeoutMs: 2_000,
    });

    expect([facts.endpoint.configured, facts.endpoint.reachable]).toEqual([true, false]);
  });

  it('探针自己炸了也只输在端点那一项——沙箱与技能照常给出', async () => {
    const facts = await collectDoctorFacts({
      io: capture().io,
      env: home().env(),
      probeEndpoint: () => Promise.reject(new Error('探针实现有 bug')),
    });

    expect(facts.endpoint.reachable).toBe(false);
    // 另外两项必须仍然是**结论**，而不是缺席。
    expect([typeof facts.sandbox.available, typeof facts.skills.discovered]).toEqual([
      'boolean',
      'boolean',
    ]);
  });
});

describe('沙箱：强制完整性是本命令存在的首要理由', () => {
  it('本机自检里不存在"可用但完整性未知"这种状态', async () => {
    const facts = await collectDoctorFacts({
      io: capture().io,
      env: home().env(),
      probeEndpoint: REACHABLE,
    });

    // 跨主机成立的不变量：可用则后端与档位都必须落实；不可用则必须说明为什么。
    const shape = facts.sandbox.available
      ? [
          typeof facts.sandbox.backend,
          (SANDBOX_ENFORCEMENTS as readonly string[]).includes(facts.sandbox.enforcement ?? ''),
        ]
      : [typeof facts.sandbox.backend, facts.sandbox.detail !== ''];

    expect(shape).toEqual(facts.sandbox.available ? ['string', true] : ['undefined', true]);
  });

  it('报告写出实际拿到的那一档，且低于部署要求时明说', () => {
    const degraded = formatDoctor(
      factsWith({ sandbox: { enforcement: 'partial', required: 'full', detail: '子集' } }),
    );

    expect(degraded).toContain('partial');
    expect(degraded).toContain('低于要求');
  });

  it('拿到 partial 与拿到 full 不是同一句话——用户要能一眼分辨自己是哪一档', () => {
    const lineOf = (enforcement: SandboxEnforcement): string =>
      formatDoctor(factsWith({ sandbox: { enforcement, required: 'partial' } }));

    expect(lineOf('partial')).not.toBe(lineOf('full'));
  });

  it('沙箱不可用时报专属码，且盖过端点那边的问题', () => {
    const broken = factsWith({
      sandbox: { available: false, backend: undefined, enforcement: undefined },
      endpoint: { configured: false, missing: [ENV_KEYS.baseUrl], reachable: undefined },
    });

    expect(doctorExitCode(broken)).toBe(EXIT_CODES.SANDBOX_UNAVAILABLE);
    expect(formatDoctor(broken)).toContain('无可用后端');
  });

  it('端点没配好但沙箱在，报的是配置错误码而不是运行错误码', () => {
    expect(
      doctorExitCode(
        factsWith({
          endpoint: { configured: false, missing: [ENV_KEYS.model], reachable: undefined },
        }),
      ),
    ).toBe(EXIT_CODES.USAGE);
  });
});

describe('技能发现：真去列一遍，且列的是本机将要用的那个工作区', () => {
  /**
   * 在工作区里真建一个技能目录。技能的事实是盘上的目录，不是配置里的一行。
   *
   * 目录位置**问布局要**而不是在测试里抄一份：抄下来的路径与实现各改各的，
   * 而两者不一致时这条用例只会静静地变成"什么都没验"。
   */
  function plantSkill(
    env: Readonly<Record<string, string>>,
    workspaceId: string,
    name: string,
  ): void {
    const config = readConfig(env);
    const runtime = openProcess({ home: config.home, env });
    try {
      const dir = path.join(runtime.layout.workspace(config.userId, workspaceId).skills, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), '# 一份技能\n');
    } finally {
      runtime.dispose();
    }
  }

  it('工作区里的技能被列出来', async () => {
    const env = home().env({ [ENV_KEYS.workspace]: 'ws-a' });
    await runCli(['ws', 'new', 'ws-a'], capture().io, { env });
    plantSkill(env, 'ws-a', 'alpha-skill');

    const facts = await collectDoctorFacts({ io: capture().io, env, probeEndpoint: REACHABLE });

    // 断的是"真去列了一遍"，不是"这个工作区恰好只有这一个"——包自带一批技能之后
    // 后者不再成立，而要守的东西一个字没变。
    expect(facts.skills.discovered).toBe(true);
    expect([...facts.skills.names]).toContain('alpha-skill');
  });

  it('工作区不存在时技能这一项报失败，**另外两项照常给出**', async () => {
    const facts = await collectDoctorFacts({
      io: capture().io,
      env: home().env({ [ENV_KEYS.workspace]: 'never-created' }),
      probeEndpoint: REACHABLE,
    });

    expect([facts.skills.discovered, facts.endpoint.reachable]).toEqual([false, true]);
    expect(facts.skills.detail).not.toBe('');
  });

  it('自检看的是 `ws use` 选中的那个工作区，不是永远看内置默认', async () => {
    const env = home().env();
    await runCli(['ws', 'new', 'chosen'], capture().io, { env });
    await runCli(['ws', 'use', 'chosen'], capture().io, { env });
    plantSkill(env, 'chosen', 'only-here');

    const facts = await collectDoctorFacts({ io: capture().io, env, probeEndpoint: REACHABLE });

    /*
     * 看错工作区的话，`only-here` 不会在里面——**那才是这条要抓的事**。
     *
     * 从前写的是 `toEqual(['only-here'])`：包自带技能之后它一定不成立，
     * 但即使当初，它也顺带把"这个工作区里还有没有别的"一起断了，而那不是本条的意图。
     */
    expect([...facts.skills.names]).toContain('only-here');
  });

  it('技能发现失败与"一个技能都没有"不是同一句话', () => {
    const empty = formatDoctor(factsWith({}));
    const failed = formatDoctor(
      factsWith({ skills: { discovered: false, detail: '工作区不存在' } }),
    );

    expect(empty).not.toBe(failed);
  });
});

/**
 * **搬家不是改行为。**
 *
 * 探测与措辞搬去了 `@topos/doctor`（`topos-observability` design D5）。搬家最容易
 * 悄悄改掉的就是这一层文本：少一个全角括号、把两行并成一行、把"低于要求"挪个位置，
 * 全都不会有任何东西报错，只会让脚本与文档同时过期。
 *
 * 因此这里把**正文逐字钉死**。它是本命令的对外契约，不是表现层细节——
 * 别处的用例断的是"两种状态说的不是同一句话"，只有这里断"到底是哪句话"。
 */
describe('输出契约：一个字都不许变', () => {
  /** 抬头是命令行独有的那一行（版本、Node、平台），没跟着搬走。 */
  it('首行仍是版本与平台那一行', () => {
    expect(formatDoctor(factsWith({})).split('\n')[0]).toBe(
      `topos ${CLI_VERSION} · Node ${process.version} · ${process.platform}/${process.arch}`,
    );
  });

  it('一切正常时的正文逐字未变', () => {
    expect(formatDoctor(factsWith({})).split('\n').slice(1)).toEqual([
      '端点：可达（HTTP 200）',
      '  出处：地址 环境变量，密钥 环境变量，模型 环境变量',
      '沙箱：some-backend，强制完整性 full（部署要求 full）',
      '  所承诺的文件效果均由内核强制',
      '技能：工作区里没有技能目录',
    ]);
  });

  it('端点未配置、沙箱降级、技能有名字时的正文逐字未变', () => {
    const facts = factsWith({
      endpoint: {
        configured: false,
        missing: [ENV_KEYS.baseUrl, ENV_KEYS.apiKey],
        reachable: undefined,
        sources: {
          userId: 'default',
          workspaceId: 'file',
          baseUrl: 'default',
          apiKey: 'file',
          model: 'env',
        },
      },
      sandbox: { enforcement: 'partial', required: 'full', detail: '子集' },
      skills: { discovered: true, names: ['alpha', 'beta'], detail: '2 个' },
    });

    expect(formatDoctor(facts).split('\n').slice(1)).toEqual([
      `端点：未配置（${ENV_KEYS.baseUrl}、${ENV_KEYS.apiKey}）`,
      '  出处：地址 内置默认，密钥 配置文件，模型 环境变量',
      '沙箱：some-backend，强制完整性 partial（部署要求 full） —— 低于要求',
      '  子集',
      '技能：2 个（alpha、beta）',
    ]);
  });

  it('沙箱无后端、技能发现失败时的正文逐字未变', () => {
    const facts = factsWith({
      endpoint: { reachable: false, detail: 'connect ECONNREFUSED' },
      sandbox: {
        available: false,
        backend: undefined,
        enforcement: undefined,
        detail: '本主机上没有可用的沙箱后端',
      },
      skills: { discovered: false, names: [], detail: '工作区不存在' },
    });

    expect(formatDoctor(facts).split('\n').slice(1)).toEqual([
      '端点：不可达（connect ECONNREFUSED）',
      '  出处：地址 环境变量，密钥 环境变量，模型 环境变量',
      '沙箱：无可用后端',
      '  本主机上没有可用的沙箱后端',
      '技能：发现失败 —— 工作区不存在',
    ]);
  });
});

describe('命令形态', () => {
  it('doctor 打印一份报告，且退出码与事实一致', async () => {
    const shell = capture();
    const env = home().env();
    const code = await doctorCommand({ io: shell.io, env, probeEndpoint: REACHABLE });
    const facts = await collectDoctorFacts({ io: shell.io, env, probeEndpoint: REACHABLE });

    expect(code).toBe(doctorExitCode(facts));
    expect(shell.out[0]).toBe(formatDoctor(facts));
  });

  it('`topos doctor` 经分派走到自检，退出码由自检说了算', async () => {
    const shell = capture();
    const env = home().env();
    const routed = await runCli(['doctor'], shell.io, { env, probeEndpoint: REACHABLE });

    expect(routed).toBe(await doctorCommand({ io: capture().io, env, probeEndpoint: REACHABLE }));
  });
});
