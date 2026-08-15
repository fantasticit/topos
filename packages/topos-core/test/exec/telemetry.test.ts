import { afterEach, describe, expect, it, vi } from 'vitest';

import { createProcessContext } from '@/composition';
import { selectSandbox } from '@/composition/sandbox';
import { createProbedSandbox } from '@/exec/probe';
import { createSandbox, isSandboxError, type SandboxPolicy } from '@/exec/sandbox';
import { SANDBOX_TELEMETRY_KEYS } from '@/exec/telemetry';

import { dropHome, makeHome } from '../composition/support';
import { fakeProbePort } from './probe-support';
import { stubBackend, stubHost } from './support';

/**
 * 遥测出口**在所有装配路径上都存在**。
 *
 * 此前只有 `createProbedSandbox` 收 sink，直接用 `createSandbox` 装配的人拿不到任何
 * 遥测；组合根更是压根没把 sink 接出去。于是「探针结果、所选后端、执行完整性」
 * 这三件事实在生产里根本观测不到——运维回答不了「这次为什么是 partial」。
 */
const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map(dropHome));
});

async function home(): Promise<string> {
  const dir = await makeHome('exec-telemetry');
  homes.push(dir);
  return dir;
}

describe('exec/telemetry · 两条装配路径报告同一套字段', () => {
  it('createSandbox 直接装配也上报，字段名集合与探针链完全一致', () => {
    const direct = vi.fn();
    const probed = vi.fn();

    createSandbox({ backends: [stubBackend({ id: 'seatbelt' })], telemetry: direct }).confine(
      ['/bin/echo'],
      policy,
    );
    createProbedSandbox({
      backends: [stubBackend({ id: 'seatbelt' })],
      probe: fakeProbePort(),
      hostKey: 'host-a',
      telemetry: probed,
    }).confine(['/bin/echo'], policy);

    const keysOf = (mock: ReturnType<typeof vi.fn>): string[] =>
      Object.keys(mock.mock.calls[0]?.[0] ?? {}).sort();
    expect(keysOf(direct)).toEqual([...SANDBOX_TELEMETRY_KEYS].sort());
    expect(keysOf(direct)).toEqual(keysOf(probed));
  });

  it('未经探针仲裁的装配如实记为 unprobed，不冒充「探过并通过」', () => {
    const telemetry = vi.fn();

    createSandbox({
      backends: [stubBackend({ id: 'bwrap', supported: false }), stubBackend({ id: 'seatbelt' })],
      telemetry,
    }).confine(['/bin/echo'], policy);

    expect(telemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        'topos.sandbox.backend': 'seatbelt',
        'topos.sandbox.enforcement': 'full',
        'topos.sandbox.probe': 'unprobed',
        'topos.sandbox.probe_rejected': 'bwrap:unsupported',
      }),
    );
  });

  it('无可用后端时同样留下记录——沙箱彻底没起来这件事必须看得见', () => {
    const telemetry = vi.fn();
    const sandbox = createSandbox({
      backends: [stubBackend({ id: 'seatbelt', supported: false })],
      telemetry,
    });

    expect(
      isSandboxError(
        (() => {
          try {
            sandbox.confine(['/bin/echo'], policy);
            return null;
          } catch (error) {
            return error;
          }
        })(),
        'SANDBOX_UNAVAILABLE',
      ),
    ).toBe(true);
    expect(telemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        'topos.sandbox.backend': 'none',
        'topos.sandbox.enforcement': 'none',
        'topos.sandbox.probe': 'failed',
      }),
    );
  });

  it('遥测出错不影响执行结果——观测是附加品，两条路径同一规矩', () => {
    const boom = (): never => {
      throw new Error('遥测后端挂了');
    };

    expect(
      createSandbox({ backends: [stubBackend({ id: 'seatbelt' })], telemetry: boom }).confine(
        ['/bin/echo'],
        policy,
      ).backend,
    ).toBe('seatbelt');
  });
});

describe('exec/telemetry · 策略里的事实进遥测', () => {
  it('额外可写根的数量与会话标识都被记下——read-only 不再等于「全盘不可写」', () => {
    const telemetry = vi.fn();

    createSandbox({ backends: [stubBackend({ id: 'seatbelt' })], telemetry }).confine(
      ['/bin/echo'],
      {
        ...policy,
        sessionId: 'sub-7',
        extraWritableRoots: ['/var/topos/sub-7'],
      },
    );

    expect(telemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        'topos.sandbox.mode': 'read-only',
        'topos.sandbox.extra_writable_roots': 1,
        'topos.sandbox.session': 'sub-7',
      }),
    );
  });

  it('没有会话标识时该字段为空串而不是消失——字段集合在所有路径上恒定', () => {
    const telemetry = vi.fn();

    createSandbox({ backends: [stubBackend({ id: 'seatbelt' })], telemetry }).confine(
      ['/bin/echo'],
      policy,
    );

    expect(telemetry.mock.calls[0]?.[0]).toMatchObject({
      'topos.sandbox.session': '',
      'topos.sandbox.extra_writable_roots': 0,
    });
  });
});

describe('exec/telemetry · 组合根把出口接出去', () => {
  it('selectSandbox 装出来的接缝把遥测交给宿主', () => {
    const telemetry = vi.fn();
    const sandbox = selectSandbox({
      host: stubHost(),
      probe: fakeProbePort(),
      telemetry,
    });

    sandbox.confine(['/bin/echo'], policy);

    expect(telemetry).toHaveBeenCalledWith(
      expect.objectContaining({ 'topos.sandbox.backend': 'seatbelt' }),
    );
  });

  it('createProcessContext 上有沙箱遥测出口：产品路径不再是观测黑洞', async () => {
    const telemetry = vi.fn();
    const ctx = createProcessContext({
      home: await home(),
      sandboxHost: stubHost(),
      sandboxTelemetry: telemetry,
    });

    ctx.sandbox.confine(['/bin/echo'], policy);

    expect(telemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        'topos.sandbox.backend': 'seatbelt',
        'topos.sandbox.enforcement': 'full',
      }),
    );
    ctx.dispose();
  });
});
