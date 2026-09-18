import { describe, expect, it } from 'vitest';

import { parseExternalArgs } from '@/commands/external-args.js';

/**
 * `external-agent` 子命令的参数解析。
 *
 * 这一层守的是「用户敲错时命令行不会替他猜」：档案维护的三个必填约束
 * （provider 白名单、enabled 布尔、缺省值来自哪里）、任务操作的会话归属，
 * 以及 merge 的「先 diff 再合入」那道闸——`--fingerprint` 是它唯一的凭据，
 * 缺了就必须拒绝，而不是拿一个 undefined 往下走。
 *
 * 断言一律落在**解析结果的形状**上，不落在提示语文本上：文案改写不该让用例变红，
 * 判定改写必须让它变红。
 */

const usageErrorKindOf = (argv: readonly string[]): string => parseExternalArgs(argv).kind;

it('恢复不确定任务必须明确核对的轮次，不能只凭任务标识放行', () => {
  expect(
    parseExternalArgs(['resume-pending', 'task', '--session', 'owner', '--instruction', 'turn']),
  ).toMatchObject({
    kind: 'external-agent',
    action: 'resume-pending',
    id: 'task',
    sessionId: 'owner',
    instructionId: 'turn',
  });
  expect(usageErrorKindOf(['resume-pending', 'task', '--session', 'owner'])).toBe('usage-error');
});

describe('外部 Agent 参数解析：档案维护', () => {
  it('list 与 tasks 不带标识即成命令，多给一个词就是用法错误', () => {
    expect(parseExternalArgs(['list'])).toEqual({ kind: 'external-agent', action: 'list' });
    expect(parseExternalArgs(['tasks'])).toEqual({ kind: 'external-agent', action: 'tasks' });
    expect(usageErrorKindOf(['list', 'codex-1'])).toBe('usage-error');
    expect(usageErrorKindOf(['tasks', '--session', 's-1'])).toBe('usage-error');
  });

  it('upsert 只给 provider 时，名称与命令由标识和提供方兜底，且缺省启用', () => {
    expect(parseExternalArgs(['upsert', 'codex-1', '--provider', 'codex'])).toEqual({
      kind: 'external-agent',
      action: 'upsert',
      profile: {
        id: 'codex-1',
        provider: 'codex',
        name: 'codex-1',
        command: 'codex',
        enabled: true,
      },
    });
  });

  it('upsert 的每个显式取值都覆盖兜底值，包括停用与自定义模型', () => {
    expect(
      parseExternalArgs([
        'upsert',
        'g-1',
        '--provider',
        'gemini',
        '--name',
        '审阅助手',
        '--command',
        '/opt/bin/gemini',
        '--enabled',
        'false',
        '--model',
        'gemini-pro',
      ]),
    ).toEqual({
      kind: 'external-agent',
      action: 'upsert',
      profile: {
        id: 'g-1',
        provider: 'gemini',
        name: '审阅助手',
        command: '/opt/bin/gemini',
        enabled: false,
        model: 'gemini-pro',
      },
    });
  });

  it('claude 也在提供方白名单内，白名单外的提供方与缺失提供方一律拒绝', () => {
    expect(parseExternalArgs(['upsert', 'c-1', '--provider', 'claude'])).toEqual({
      kind: 'external-agent',
      action: 'upsert',
      profile: { id: 'c-1', provider: 'claude', name: 'c-1', command: 'claude', enabled: true },
    });
    expect(usageErrorKindOf(['upsert', 'c-1', '--provider', 'cursor'])).toBe('usage-error');
    expect(usageErrorKindOf(['upsert', 'c-1', '--name', '无提供方'])).toBe('usage-error');
  });

  it('--enabled 只认 true 与 false，别的取值不做真值转换而是拒绝', () => {
    expect(
      parseExternalArgs(['upsert', 'c-1', '--provider', 'codex', '--enabled', 'true']),
    ).toMatchObject({ profile: { enabled: true } });
    expect(usageErrorKindOf(['upsert', 'c-1', '--provider', 'codex', '--enabled', 'yes'])).toBe(
      'usage-error',
    );
    expect(usageErrorKindOf(['upsert', 'c-1', '--provider', 'codex', '--enabled', '1'])).toBe(
      'usage-error',
    );
  });

  it('空模型不写进档案，避免把空串当成一次显式的模型指定', () => {
    expect(parseExternalArgs(['upsert', 'c-1', '--provider', 'codex', '--model', ''])).toEqual({
      kind: 'external-agent',
      action: 'upsert',
      profile: { id: 'c-1', provider: 'codex', name: 'c-1', command: 'codex', enabled: true },
    });
  });

  it('check 与 remove 恰好收一个档案标识，多给参数即拒绝', () => {
    expect(parseExternalArgs(['check', 'codex-1'])).toEqual({
      kind: 'external-agent',
      action: 'check',
      id: 'codex-1',
    });
    expect(parseExternalArgs(['remove', 'codex-1'])).toEqual({
      kind: 'external-agent',
      action: 'remove',
      id: 'codex-1',
    });
    expect(usageErrorKindOf(['check', 'codex-1', '--provider', 'codex'])).toBe('usage-error');
    expect(usageErrorKindOf(['remove', 'codex-1', 'codex-2'])).toBe('usage-error');
  });

  it('缺标识、或把旗标当标识，都不算指定了档案', () => {
    expect(usageErrorKindOf([])).toBe('usage-error');
    expect(usageErrorKindOf(['check'])).toBe('usage-error');
    expect(usageErrorKindOf(['upsert', '--provider', 'codex'])).toBe('usage-error');
    expect(usageErrorKindOf(['inspect', '-1', '--session', 's-1'])).toBe('usage-error');
  });

  it('不在受理清单里的动作按用法错误处理，不落到任务分支', () => {
    expect(usageErrorKindOf(['restart', 'codex-1'])).toBe('usage-error');
    expect(usageErrorKindOf(['merged', 'codex-1', '--session', 's-1'])).toBe('usage-error');
  });
});

describe('外部 Agent 参数解析：任务操作', () => {
  const taskActions = ['inspect', 'logs', 'diff', 'cancel'] as const;

  it.each(taskActions)('%s 必须由 --session 指明任务所属会话', (action) => {
    expect(parseExternalArgs([action, 't-1', '--session', 's-1'])).toEqual({
      kind: 'external-agent',
      action,
      id: 't-1',
      sessionId: 's-1',
    });
    expect(usageErrorKindOf([action, 't-1'])).toBe('usage-error');
  });

  /*
   * **名字只说断言真守得住的那件事。** 这里原本叫「缺少会话时**先于指纹**被拒」，
   * 而断言只看 `kind === 'usage-error'`——两种顺序都产出这个值，复审实测：
   * 把「缺会话即拒」挪到指纹闸门之后，25 条照样全绿。**名字比断言强就是在骗下一个人。**
   */
  it('merge 同样需要 --session', () => {
    expect(usageErrorKindOf(['merge', 't-1', '--fingerprint', 'f-1'])).toBe('usage-error');
  });

  it('merge 必须携带上一次 diff 的指纹，缺指纹不得合入', () => {
    expect(parseExternalArgs(['merge', 't-1', '--session', 's-1', '--fingerprint', 'f-1'])).toEqual(
      {
        kind: 'external-agent',
        action: 'merge',
        id: 't-1',
        sessionId: 's-1',
        fingerprint: 'f-1',
      },
    );
    expect(usageErrorKindOf(['merge', 't-1', '--session', 's-1'])).toBe('usage-error');
  });

  it('目标分支只对 diff 与 merge 有意义，其余任务动作给了就是未知参数', () => {
    expect(
      parseExternalArgs(['diff', 't-1', '--session', 's-1', '--target-branch', 'main']),
    ).toEqual({
      kind: 'external-agent',
      action: 'diff',
      id: 't-1',
      sessionId: 's-1',
      targetBranch: 'main',
    });
    expect(
      parseExternalArgs([
        'merge',
        't-1',
        '--session',
        's-1',
        '--fingerprint',
        'f-1',
        '--target-branch',
        'release',
      ]),
    ).toEqual({
      kind: 'external-agent',
      action: 'merge',
      id: 't-1',
      sessionId: 's-1',
      fingerprint: 'f-1',
      targetBranch: 'release',
    });
    expect(
      usageErrorKindOf(['inspect', 't-1', '--session', 's-1', '--target-branch', 'main']),
    ).toBe('usage-error');
  });

  it('指纹只属于 merge，diff 带指纹会被当作未知参数拒绝', () => {
    expect(usageErrorKindOf(['diff', 't-1', '--session', 's-1', '--fingerprint', 'f-1'])).toBe(
      'usage-error',
    );
  });

  it('识别不了的旗标不被静默丢弃，而是连名字一起退回', () => {
    const result = parseExternalArgs(['inspect', 't-1', '--session', 's-1', '--depth', '2']);
    expect(result.kind).toBe('usage-error');
    expect(result.kind === 'usage-error' && result.message.includes('--depth')).toBe(true);
  });
});

describe('外部 Agent 参数解析：旗标格式', () => {
  it('旗标必须成对出现，缺值即拒绝', () => {
    expect(usageErrorKindOf(['inspect', 't-1', '--session'])).toBe('usage-error');
  });

  it('不带 -- 前缀的游离词不会被当成旗标名吞掉', () => {
    const result = parseExternalArgs(['inspect', 't-1', 'session', 's-1']);
    expect(result.kind).toBe('usage-error');
    expect(result.kind === 'usage-error' && result.message.includes('session')).toBe(true);
  });

  it('下一个旗标不能被当作上一个旗标的取值', () => {
    expect(usageErrorKindOf(['inspect', 't-1', '--session', '--target-branch', 'main'])).toBe(
      'usage-error',
    );
  });

  it('同一个旗标给两次不按后者生效，直接判为无效', () => {
    expect(usageErrorKindOf(['upsert', 'c-1', '--provider', 'codex', '--provider', 'claude'])).toBe(
      'usage-error',
    );
    expect(usageErrorKindOf(['inspect', 't-1', '--session', 's-1', '--session', 's-2'])).toBe(
      'usage-error',
    );
  });
});

it('Antigravity 提供方使用 agy 命令而非 IDE 启动器', () => {
  expect(parseExternalArgs(['upsert', 'ag', '--provider', 'antigravity'])).toMatchObject({
    kind: 'external-agent',
    action: 'upsert',
    profile: { provider: 'antigravity', command: 'agy' },
  });
});
