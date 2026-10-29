import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { cargoTestEnvironment, sharedCargoTestTarget } from '../scripts/cargo-test.mjs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  scripts: Record<string, string | undefined>;
};

describe('桌面测试的资源准备接线', () => {
  it.each(['test', 'test:coverage'])('%s 在调用 Vitest 与 Cargo 前准备 Tauri 资源', (name) => {
    const script = manifest.scripts[name] ?? '';
    const prepareAt = script.indexOf('prepare-bundle.mjs');
    const vitestAt = script.indexOf('vitest run');
    const cargoAt = script.indexOf('scripts/cargo-test.mjs');

    expect({
      已接准备脚本: prepareAt >= 0,
      顺序正确: prepareAt >= 0 && prepareAt < vitestAt && vitestAt < cargoAt,
    }).toEqual({
      已接准备脚本: true,
      顺序正确: true,
    });
  });
});

/*
 * 每个 worktree 一份 `src-tauri/target`，新 worktree 的推送门禁就要冷编整套 Tauri。
 * 单元测试的编译目录挪到 git common dir 下，同一 clone 的所有 worktree 共用。
 */
describe('cargo test 的编译目录跨 worktree 共享', () => {
  it('共享目录在 git common dir 下，与 worktree 无关', () => {
    const shared = sharedCargoTestTarget(undefined, () => ({
      status: 0,
      stdout: '/repo/.git\n',
    }));

    expect(shared).toBe(path.join('/repo/.git', 'topos-cache', 'cargo-target', 'desktop-test'));
  });

  it('调用方显式设了 CARGO_TARGET_DIR 就尊重它（CI 的 rust-cache 依赖这一点）', () => {
    expect(
      cargoTestEnvironment({ CARGO_TARGET_DIR: '/ci/target' }, '/shared').CARGO_TARGET_DIR,
    ).toBe('/ci/target');
  });

  it('没设时用共享目录；求不出 git common dir 时退回 cargo 缺省', () => {
    expect([
      cargoTestEnvironment({}, '/shared').CARGO_TARGET_DIR,
      cargoTestEnvironment({}, undefined).CARGO_TARGET_DIR,
    ]).toEqual(['/shared', undefined]);
  });
});
