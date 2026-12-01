import { describe, expect, it } from 'vitest';
import type { DuplexProcess, ProcessLaunch, ProcessSupervisor } from '@/ports.js';
import { checkExternalProfile } from '@/check.js';

const CODEX = {
  id: 'codex',
  name: 'Codex',
  provider: 'codex' as const,
  enabled: true,
  command: 'codex',
};

interface Scenario {
  readonly version?: { code: number | null; stdout?: string; stderr?: string; error?: string };
  readonly help?: { code: number; stdout?: string };
  /**
   * 收到一条 JSON-RPC 请求后往 stdout 写什么。`reply` 写一行 JSON，`emit` 写原始字节
   * （用来制造外部程序吐出非 JSON 的情形）。两个都不调即让请求悬着。
   */
  readonly respond?:
    | ((
        request: Record<string, unknown>,
        reply: (value: unknown) => void,
        emit: (text: string) => void,
      ) => void)
    | undefined;
}

function codexSupervisor(scenario: Scenario) {
  const launches: ProcessLaunch[] = [];
  let appServerStops = 0;
  const encode = (text: string) => new TextEncoder().encode(text);
  const oneShot = (code: number | null, error?: string): DuplexProcess => ({
    exited: Promise.resolve(error === undefined ? { code } : { code, error }),
    async write() {},
    end() {},
    async stop() {},
  });
  const supervisor: ProcessSupervisor = {
    async launch(options) {
      launches.push(options);
      if (options.args[0] === '--version') {
        const result = scenario.version ?? { code: 0, stdout: '0.20.0' };
        options.stdout(encode(result.stdout ?? ''));
        options.stderr(encode(result.stderr ?? ''));
        return oneShot(result.code, result.error);
      }
      if (options.args[1] === '--help') {
        const result = scenario.help ?? { code: 0, stdout: '--listen <target>' };
        options.stdout(encode(result.stdout ?? ''));
        return oneShot(result.code);
      }
      let finish!: (value: { code: number }) => void;
      const exited = new Promise<{ code: number }>((resolve) => {
        finish = resolve;
      });
      return {
        exited,
        async write(data) {
          scenario.respond?.(
            JSON.parse(data) as Record<string, unknown>,
            (value) => options.stdout(encode(`${JSON.stringify(value)}\n`)),
            (text) => options.stdout(encode(text)),
          );
        },
        end() {},
        async stop() {
          appServerStops += 1;
          finish({ code: 0 });
        },
      };
    },
    async dispose() {},
  };
  return { supervisor, launches, appServerStops: () => appServerStops };
}

function check(scenario: Scenario) {
  const fixture = codexSupervisor(scenario);
  return { fixture, result: checkExternalProfile(CODEX, fixture.supervisor, {}, process.cwd()) };
}

/** 只答账户读取那一问，握手两步一律给空结果。 */
function accountReader(account: Record<string, unknown>): Scenario['respond'] {
  return (request, reply) => {
    if (request.id !== undefined) {
      reply({ id: request.id, result: request.method === 'account/read' ? account : {} });
    }
  };
}

/**
 * 检测结果直接决定「插件」页那张卡片说什么、以及用户下一步做什么。
 * 把「装了但没登录」判成「没装」，用户会去重装一个已经装好的程序。
 */
describe('Codex 可用性检测', () => {
  it('app-server 未公开可选 listen 参数时仍以默认 stdio 握手', async () => {
    const { fixture, result } = check({
      help: { code: 0, stdout: '用法：codex app-server' },
      respond: accountReader({ account: { id: 'acc-1' } }),
    });

    expect((await result).state).toBe('ready');
    expect(fixture.launches.map((launch) => launch.args[0])).toEqual([
      '--version',
      'app-server',
      'app-server',
    ]);
    expect(fixture.launches.at(-1)?.args).toEqual(['app-server']);
    expect(fixture.appServerStops()).toBe(1);
  });

  it('app-server 帮助本身执行失败时同样判为不兼容', async () => {
    const { fixture, result } = check({ help: { code: 1, stdout: '--listen <target>' } });

    expect((await result).state).toBe('incompatible');
    expect(fixture.launches).toHaveLength(2);
  });

  it('握手后读到账户即为就绪，版本一并带回，检测进程收摊', async () => {
    const { fixture, result } = check({ respond: accountReader({ account: { id: 'acc-1' } }) });

    const availability = await result;
    expect(availability.state).toBe('ready');
    expect(availability.version).toBe('0.20.0');
    expect(fixture.launches.at(-1)?.args).toEqual(['app-server']);
    // 不收摊的话，每检测一次机器上就多一个常驻 app-server。
    expect(fixture.appServerStops()).toBe(1);
  });

  it('握手报文按 initialize、initialized 通知、account/read 的次序发出', async () => {
    const methods: string[] = [];
    const notifications: string[] = [];
    const { result } = check({
      respond: (request, reply) => {
        methods.push(String(request.method));
        if (request.id === undefined) {
          notifications.push(String(request.method));
          return;
        }
        reply({
          id: request.id,
          result: request.method === 'account/read' ? { account: { id: 'acc-1' } } : {},
        });
      },
    });

    await result;
    expect(methods).toEqual(['initialize', 'initialized', 'account/read']);
    // initialized 必须是通知：给它配个 id，外部程序会等一个永远不来的回执。
    expect(notifications).toEqual(['initialized']);
  });

  it('明确没有账户判为未登录，而不是笼统的不可用', async () => {
    const { result } = check({ respond: accountReader({ account: null }) });

    expect((await result).state).toBe('not-authenticated');
  });

  it('程序自称不需要 OpenAI 登录时按就绪处理，不逼用户去登一个不存在的账号', async () => {
    const { result } = check({ respond: accountReader({ requiresOpenaiAuth: false }) });

    expect((await result).state).toBe('ready');
  });

  it('账户字段既不是对象也不是 null 时如实交代拿不准，不冒充就绪', async () => {
    const { result } = check({ respond: accountReader({ account: 'unknown' }) });

    expect((await result).state).toBe('auth-unknown');
  });

  it('握手中途报错时保留已取到的版本，把原因带回，并收摊进程', async () => {
    const { fixture, result } = check({
      respond: (request, reply) => {
        if (request.id !== undefined) {
          reply(
            request.method === 'account/read'
              ? { id: request.id, error: { code: -32000, message: '本机凭证已损坏' } }
              : { id: request.id, result: {} },
          );
        }
      },
    });

    const availability = await result;
    expect(availability.state).toBe('auth-unknown');
    expect(availability.version).toBe('0.20.0');
    expect(availability.detail).toContain('本机凭证已损坏');
    expect(fixture.appServerStops()).toBe(1);
  });

  it('外部程序吐出不是 JSON 的行时当场判失败，不把整次检测挂在那儿', async () => {
    const { fixture, result } = check({
      respond: (_request, _reply, emit) => emit('这不是一行 JSON\n'),
    });

    // 输出无法解析不等于已证实缺少能力：归检查失败，不冒充版本不兼容。
    expect((await result).state).toBe('check-failed');
    expect(fixture.appServerStops()).toBe(1);
  });
});

describe('取版本这一步的失败分类', () => {
  it('启动不起来且原因是找不到程序时判为未安装', async () => {
    const { result } = check({ version: { code: null, error: 'spawn codex ENOENT' } });

    const availability = await result;
    expect(availability.state).toBe('not-installed');
    expect(availability.detail).toBe('spawn codex ENOENT');
  });

  it('启动不起来但程序确实在时判为检查失败，不叫用户去重装，也不冒充版本不兼容', async () => {
    const { result } = check({ version: { code: null, error: '动态库版本不匹配' } });

    expect((await result).state).toBe('check-failed');
  });

  it('跑起来了却吐不出版本号时判为不兼容，并把标准错误当作原因', async () => {
    const { result } = check({ version: { code: 0, stdout: '   ', stderr: '运行环境不完整' } });

    const availability = await result;
    expect(availability.state).toBe('incompatible');
    expect(availability.detail).toBe('运行环境不完整');
    expect(availability.version).toBe(undefined);
  });
});
