import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { selectBdd } from './core-test-plan.mjs';
import {
  coreTestPlansForChanges,
  loadWorkspacePackages,
  pnpmArgsForPlan,
} from './affected-tests.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const plan = (files: string[], scopeFiles = files) =>
  coreTestPlansForChanges(files, scopeFiles, loadWorkspacePackages(root), false);

describe('核心推送门禁', () => {
  it('协议源码触发核心协议、架构审计与冒烟，但不触发下游整包或覆盖率', () => {
    const plans = plan(['packages/topos-core/src/protocol/frames.ts']);
    expect(plans).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/core'],
        tests: expect.arrayContaining(['test/protocol/']),
      }),
    );
    expect(plans).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/plugin-acceptance'],
        tests: expect.arrayContaining(['test/package']),
      }),
    );
    expect(plans.some(({ script }) => script === 'test' || script === 'test:coverage')).toBe(false);
    const bdd = plans.find(({ script }) => script === 'test:bdd');
    expect(bdd && pnpmArgsForPlan(bdd)).toEqual([
      'run',
      'test:bdd',
      'e2e/features/session-recovery.feature',
    ]);
  });

  it('宿主运行改动只选择对应流程；文档不触发 BDD', () => {
    expect(selectBdd(['packages/topos-host/src/run-driver.ts'])).toEqual([
      'e2e/features/run-outcome.feature',
    ]);
    expect(selectBdd(['packages/topos-host/src/envelope.ts'])).toEqual([
      'e2e/features/run-outcome.feature',
    ]);
    expect(selectBdd(['packages/topos-core/README.md'])).toEqual([]);
  });

  it('改动公共夹具时运行全部场景，拒绝未登记的场景文件', () => {
    expect(selectBdd(['e2e/support/host.ts'])).toHaveLength(3);
    expect(() => selectBdd(['package.json', 'e2e/features/unregistered.feature'])).toThrow(
      /unregistered/u,
    );
  });
});
