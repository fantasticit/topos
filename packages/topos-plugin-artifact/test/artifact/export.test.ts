/**
 * 把产物导出到工作区之外（`topos-artifacts` design D11，tasks 10.1 / 10.2）。
 *
 * 两条口径：
 *
 *  1. **越过工作区根就要审批，拒绝则一个字节都不落盘。** 发布本身不需要审批
 *     （产出交付物是任务的正常部分），导出才是跨越边界。
 *  2. **定位符不可猜测**：既不能由产物名推导，也不能由它在工作区里的原路径推导。
 *     能推导就等于绕过资料库直接取内容——那时"授权由宿主实现"只剩一句话。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ARTIFACT_EXPORT_ACTION, exportArtifact } from '@/artifact';
import type { ArtifactExportDeps } from '@/artifact';
import { createNodePathResolver } from '@core/node/path-resolver';
import type { PermissionReply, PermissionRequest } from '@core/protocol/index';

import { bytesOf, makeLibraryFixture, originOf, textOf, type LibraryFixture } from './support';

let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

/** 记录每一次被问到的审批请求：断言"问了没有"必须看到请求本身。 */
function responderOf(reply: PermissionReply['decision'], asked: PermissionRequest[]) {
  return async (request: PermissionRequest): Promise<PermissionReply> => {
    asked.push(request);
    return { type: 'permission', decision: reply };
  };
}

function depsOf(current: LibraryFixture, extra: Partial<ArtifactExportDeps> = {}) {
  return {
    library: current.library,
    fs: current.fs,
    resolver: createNodePathResolver(),
    workspaceRoot: current.root,
    ...extra,
  } satisfies ArtifactExportDeps;
}

async function publish(current: LibraryFixture, name = 'report.txt', body = '交付物') {
  return current.library.publish({ content: bytesOf(body), name, origin: originOf() });
}

describe('导出到工作区之外要审批', () => {
  it('用户同意后才落盘，且落的是资料库里那份快照', async () => {
    fixture = makeLibraryFixture('export-allowed');
    const artifact = await publish(fixture);
    const asked: PermissionRequest[] = [];
    const destination = path.join(fixture.base, 'outside', 'report.txt');

    const outcome = await exportArtifact(
      depsOf(fixture, { permission: responderOf('allowed-once', asked) }),
      { id: artifact.id, destination },
    );

    expect(outcome.kind).toBe('exported');
    expect(textOf(new Uint8Array(fs.readFileSync(destination)))).toBe('交付物');
    expect(asked).toHaveLength(1);
    expect(asked[0]?.violation).toMatchObject({
      kind: 'path.outside',
      access: 'write',
      workspaceRoot: fixture.root,
      enforcedBy: 'policy',
    });
    expect(asked[0]?.toolName).toBe(ARTIFACT_EXPORT_ACTION);
  });

  it('用户拒绝则不导出：目标位置连文件都不会出现', async () => {
    fixture = makeLibraryFixture('export-rejected');
    const artifact = await publish(fixture);
    const destination = path.join(fixture.base, 'outside', 'report.txt');

    const outcome = await exportArtifact(
      depsOf(fixture, { permission: responderOf('rejected', []) }),
      { id: artifact.id, destination },
    );

    expect(outcome.kind).toBe('denied');
    expect(outcome.kind === 'denied' && outcome.approval.decision).toBe('rejected');
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('用户取消与拒绝分开，但都不落盘——取消常常只是关掉了弹窗', async () => {
    fixture = makeLibraryFixture('export-cancelled');
    const artifact = await publish(fixture);
    const destination = path.join(fixture.base, 'outside', 'report.txt');

    const outcome = await exportArtifact(
      depsOf(fixture, { permission: responderOf('cancelled', []) }),
      { id: artifact.id, destination },
    );

    expect(outcome.kind === 'denied' && outcome.approval.decision).toBe('cancelled');
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('没有应答通道时不落盘，且结局是「不可用」而不是「被拒绝」', async () => {
    fixture = makeLibraryFixture('export-no-channel');
    const artifact = await publish(fixture);
    const destination = path.join(fixture.base, 'outside', 'report.txt');

    const outcome = await exportArtifact(depsOf(fixture), { id: artifact.id, destination });

    expect(outcome.kind === 'denied' && outcome.approval.decision).toBe('unavailable');
    expect(outcome.kind === 'denied' && outcome.approval.cause).toBe('no-channel');
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('应答通道抛错时按拒绝处理，不得宽容放行', async () => {
    fixture = makeLibraryFixture('export-send-failed');
    const artifact = await publish(fixture);
    const destination = path.join(fixture.base, 'outside', 'report.txt');

    const outcome = await exportArtifact(
      depsOf(fixture, {
        permission: async (): Promise<never> => {
          throw new Error('通道坏了');
        },
      }),
      { id: artifact.id, destination },
    );

    expect(outcome.kind === 'denied' && outcome.approval.decision).toBe('rejected');
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('无人应答到点后按拒绝处理，不落盘——无人应答绝不等于默许', async () => {
    fixture = makeLibraryFixture('export-timeout');
    const artifact = await publish(fixture);
    const destination = path.join(fixture.base, 'outside', 'report.txt');

    const outcome = await exportArtifact(
      depsOf(fixture, {
        // 立刻到点的假计时器：真等五分钟等于没测这条分支。
        timer: () => ({ expired: Promise.resolve(), cancel: () => {} }),
        timeoutMs: 300_000,
        ids: () => 'approval-fixed',
        permission: async () => new Promise<never>(() => {}),
      }),
      { id: artifact.id, destination },
    );

    expect(outcome.kind === 'denied' && outcome.approval.decision).toBe('rejected');
    expect(outcome.kind === 'denied' && outcome.approval.cause).toBe('timeout');
    expect(outcome.kind === 'denied' && outcome.approval.approvalId).toBe('approval-fixed');
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('运行已被中止时导出随之取消，且与"被拒绝"分开', async () => {
    fixture = makeLibraryFixture('export-aborted');
    const artifact = await publish(fixture);
    const controller = new AbortController();
    controller.abort();
    const destination = path.join(fixture.base, 'outside', 'report.txt');

    const outcome = await exportArtifact(
      depsOf(fixture, {
        signal: controller.signal,
        permission: async () => new Promise<never>(() => {}),
      }),
      { id: artifact.id, destination },
    );

    expect(outcome.kind === 'denied' && outcome.approval.decision).toBe('cancelled');
    expect(outcome.kind === 'denied' && outcome.approval.cause).toBe('aborted');
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('被拒时内容一次都没被取过：先审批后取内容，不给存储侧留下相同的痕迹', async () => {
    fixture = makeLibraryFixture('export-no-fetch');
    const artifact = await publish(fixture);
    const fetched: string[] = [];

    const outcome = await exportArtifact(
      depsOf(fixture, {
        permission: responderOf('rejected', []),
        library: {
          fetch: async (id) => {
            fetched.push(id);
            return bytesOf('不该被取');
          },
        },
      }),
      { id: artifact.id, destination: path.join(fixture.base, 'outside', 'x.txt') },
    );

    expect(outcome.kind).toBe('denied');
    expect(fetched).toEqual([]);
  });

  it('用 .. 绕出工作区照样被判越界：判定走 realpath，不是字符串前缀', async () => {
    fixture = makeLibraryFixture('export-dotdot');
    const artifact = await publish(fixture);
    const asked: PermissionRequest[] = [];

    await exportArtifact(depsOf(fixture, { permission: responderOf('rejected', asked) }), {
      id: artifact.id,
      destination: '../../outside/report.txt',
    });

    expect(asked).toHaveLength(1);
  });

  it('落在工作区里的目标不算导出：不问人，直接写', async () => {
    fixture = makeLibraryFixture('export-inside');
    const artifact = await publish(fixture);
    const asked: PermissionRequest[] = [];

    const outcome = await exportArtifact(
      depsOf(fixture, { permission: responderOf('rejected', asked) }),
      { id: artifact.id, destination: 'copies/report.txt' },
    );

    expect(outcome.kind).toBe('exported');
    expect(outcome.kind === 'exported' && outcome.approval).toBeUndefined();
    expect(asked).toEqual([]);
    expect(fs.readFileSync(path.join(fixture.root, 'copies', 'report.txt'), 'utf8')).toBe('交付物');
  });

  it('审批框里给的是用户写的那个路径，而不是解析后的真实路径', async () => {
    fixture = makeLibraryFixture('export-shown-path');
    const artifact = await publish(fixture);
    const asked: PermissionRequest[] = [];

    await exportArtifact(depsOf(fixture, { permission: responderOf('rejected', asked) }), {
      id: artifact.id,
      destination: '../leak.txt',
    });

    expect(asked[0]?.violation).toMatchObject({ kind: 'path.outside', path: '../leak.txt' });
  });
});

describe('定位符不可由名称或原路径推导', () => {
  it('同名不同内容的两次发布得到不同的定位符——名称对它没有任何贡献', async () => {
    fixture = makeLibraryFixture('locator-name');
    const first = await publish(fixture, 'report.txt', '第一版');
    const second = await publish(fixture, 'report.txt', '第二版');

    expect(first.locator).not.toBe(second.locator);
    expect([first.locator, second.locator].every((locator) => !locator.includes('report'))).toBe(
      true,
    );
  });

  it('同内容不同名称得到同一个定位符：它只由内容决定', async () => {
    fixture = makeLibraryFixture('locator-content');
    const first = await publish(fixture, 'a.txt', '同一份内容');
    const second = await publish(fixture, 'b/c/d.txt', '同一份内容');

    expect(first.locator).toBe(second.locator);
    // 两条独立的产物记录：同一份内容只存一次，但发布是两次。
    expect(first.id).not.toBe(second.id);
  });

  it('定位符里不含名称、原路径或工作区标识的任何片段', async () => {
    fixture = makeLibraryFixture('locator-opaque');
    fixture.file('deliverables/quarterly-report.txt', '内容');
    const artifact = await publish(fixture, 'deliverables/quarterly-report.txt', '内容');

    const fragments = ['deliverables', 'quarterly', 'report', 'txt', 'ws-1', fixture.root];

    expect(fragments.filter((fragment) => artifact.locator.includes(fragment))).toEqual([]);
  });

  it('定位符是定长十六进制串，形态上就拼不出路径——没有分隔符也没有 scheme', async () => {
    fixture = makeLibraryFixture('locator-shape');
    const artifact = await publish(fixture);

    expect(/^[0-9a-f]{64}$/.test(artifact.locator)).toBe(true);
  });
});
