import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import {
  readExternalConfig,
  recordExternalCheck,
  recordExternalSuccess,
  updateContinuationPolicy,
  updateIncrementalContext,
  upsertExternalProfile,
  removeExternalProfile,
} from '@/config.js';
import { DEFAULT_CONTINUATION_POLICY } from '@/continuation-policy.js';
import { managerFixture } from '@test/manager-fixture.js';

it('已完成业务轮次持久化运行时可用证据，配置页无需另发模型请求验证', async () => {
  const fixture = managerFixture();
  await upsertExternalProfile(fixture.docs, fixture.request.profile);
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(fixture.request, async () => true);
    await manager.wait(task.id, 'owner');
    const check = (await readExternalConfig(fixture.docs)).checks.find(
      (one) => one.profileId === task.profile.id,
    );
    expect(check).toMatchObject({ state: 'ready', evidence: 'execution' });
    expect(check!.checkedAt).toBeGreaterThan(0);
  } finally {
    await manager.dispose();
  }
});

it('未知认证探测保留成功证据，明确失败与配置变更使证据失效', async () => {
  const { docs } = managerFixture();
  const profile = (await readExternalConfig(docs)).profiles[0]!;
  const probe = {
    profileId: profile.id,
    state: 'auth-unknown' as const,
    version: '1',
    checkedAt: 1,
    guideUrl: 'http://127.0.0.1',
  };
  await recordExternalCheck(docs, probe, profile);
  await recordExternalSuccess(docs, profile, 2);
  await recordExternalCheck(docs, { ...probe, checkedAt: 3 }, profile);
  expect((await readExternalConfig(docs)).checks[0]).toMatchObject({
    state: 'ready',
    successfulAt: 2,
  });
  await recordExternalCheck(docs, { ...probe, state: 'not-authenticated', checkedAt: 4 }, profile);
  await recordExternalSuccess(docs, profile, 2);
  expect((await readExternalConfig(docs)).checks[0]!.state).toBe('not-authenticated');
  await upsertExternalProfile(docs, { ...profile, command: 'other-program' });
  await recordExternalSuccess(docs, profile, 5);
  expect((await readExternalConfig(docs)).checks).toEqual([]);
});

it('保存、检查与移除档案都保留用户的上下文策略', async () => {
  const { docs } = managerFixture();
  const continuation = { ...DEFAULT_CONTINUATION_POLICY, maxTurns: 2 };
  await updateContinuationPolicy(docs, continuation);
  await updateIncrementalContext(docs, false);
  const profile = (await readExternalConfig(docs)).profiles[0]!;
  await upsertExternalProfile(docs, profile);
  expect(await readExternalConfig(docs)).toMatchObject({ continuation, incrementalContext: false });
  await recordExternalCheck(
    docs,
    { profileId: profile.id, state: 'auth-unknown', checkedAt: 1, guideUrl: 'http://127.0.0.1' },
    profile,
  );
  expect(await readExternalConfig(docs)).toMatchObject({ continuation, incrementalContext: false });
  await removeExternalProfile(docs, profile.id);
  expect(await readExternalConfig(docs)).toMatchObject({ continuation, incrementalContext: false });
});

it('旧完成记录可补足较新未知探测，但不能越过失败或版本变化', async () => {
  const { docs } = managerFixture();
  const profile = (await readExternalConfig(docs)).profiles[0]!;
  const probe = {
    profileId: profile.id,
    state: 'auth-unknown' as const,
    checkedAt: 3,
    version: '1',
    guideUrl: 'http://127.0.0.1',
  };
  await recordExternalCheck(docs, probe, profile);
  await recordExternalSuccess(docs, profile, 2);
  expect((await readExternalConfig(docs)).checks[0]).toMatchObject({
    state: 'ready',
    successfulAt: 2,
  });
  await recordExternalCheck(docs, { ...probe, state: 'not-authenticated', checkedAt: 4 }, profile);
  await recordExternalCheck(docs, { ...probe, checkedAt: 5 }, profile);
  await recordExternalSuccess(docs, profile, 2);
  expect((await readExternalConfig(docs)).checks[0]).toMatchObject({
    state: 'auth-unknown',
    evidenceAfter: 4,
  });
  await recordExternalSuccess(docs, profile, 6);
  await recordExternalCheck(docs, { ...probe, version: '2', checkedAt: 7 }, profile);
  await recordExternalSuccess(docs, profile, 6);
  expect((await readExternalConfig(docs)).checks[0]).toMatchObject({
    state: 'auth-unknown',
    evidenceAfter: 7,
  });
});
it('首次获得版本号不等于已知版本变化，不撤销先前真实成功', async () => {
  const { docs } = managerFixture();
  const profile = (await readExternalConfig(docs)).profiles[0]!;
  await recordExternalSuccess(docs, profile, 2);
  await recordExternalCheck(
    docs,
    {
      profileId: profile.id,
      state: 'auth-unknown',
      version: '1',
      checkedAt: 3,
      guideUrl: 'http://127.0.0.1',
    },
    profile,
  );
  expect((await readExternalConfig(docs)).checks[0]).toMatchObject({
    state: 'ready',
    successfulAt: 2,
    version: '1',
  });
});
