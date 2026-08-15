import { describe, expect, it } from 'vitest';

import { classifyExecution, type ClassifierRules } from '@/exec/classify';

/**
 * 一个「较旧 ABI 的启动器」的确定性替身：每次执行前都打印同一行良性提示。
 *
 * 该良性提示**故意包含致命签名 `landlock:`**——这正是真实故障的形态：
 * 若判定顺序写反（先匹签名、后剔良性行），这一行会被当成启动失败的证据，
 * 于是 ripgrep「无匹配」的退出码 1 会被误报成沙箱不可用。
 */
const LEGACY_LAUNCHER: ClassifierRules = {
  denialSignatures: ['Permission denied'],
  runnerFailureRules: [
    {
      allowedExitCodes: [125],
      fatalSignatures: ['landlock: '],
      informationalLines: ['landlock: kernel ABI is older than requested, degrading to partial'],
    },
  ],
};

const SEATBELT_LIKE: ClassifierRules = {
  denialSignatures: ['Operation not permitted'],
  runnerFailureRules: [{ allowedExitCodes: [64, 65, 71], fatalSignatures: ['sandbox-exec: '] }],
};

const BENIGN_LINE = 'landlock: kernel ABI is older than requested, degrading to partial';

describe('exec/classify 良性提示不构成运行器失败', () => {
  it('每次执行都打印的良性整行 + 子进程非零退出 → 普通命令结果，不是运行器失败', () => {
    // 搜索工具「无匹配」以 1 退出，是最常见的正常非零退出。
    const attribution = classifyExecution(
      { exitCode: 1, stderr: `${BENIGN_LINE}\n` },
      LEGACY_LAUNCHER,
    );

    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.evidence).toEqual([]);
  });

  it('良性行必须按整行精确相等剔除：只是「包含」良性文本的行不算良性', () => {
    const attribution = classifyExecution(
      { exitCode: 125, stderr: `${BENIGN_LINE} — and then it died\n` },
      LEGACY_LAUNCHER,
    );

    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual([`${BENIGN_LINE} — and then it died`]);
  });

  it('良性行与真正的致命行同时出现时，致命行照样被认出来', () => {
    const attribution = classifyExecution(
      { exitCode: 125, stderr: `${BENIGN_LINE}\nlandlock: failed to restrict self\n` },
      LEGACY_LAUNCHER,
    );

    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual(['landlock: failed to restrict self']);
  });
});

describe('exec/classify 运行器失败需要多项独立证据的合取', () => {
  it('致命行 + 规则约定的退出码 → 运行器失败', () => {
    const attribution = classifyExecution(
      {
        exitCode: 71,
        stderr: "sandbox-exec: execvp() of '/nope' failed: No such file or directory",
      },
      SEATBELT_LIKE,
    );

    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual([
      "sandbox-exec: execvp() of '/nope' failed: No such file or directory",
    ]);
  });

  it('仅凭非零退出码永远不能判为运行器失败', () => {
    const attribution = classifyExecution({ exitCode: 1, stderr: '' }, SEATBELT_LIKE);

    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.evidence).toEqual([]);
  });

  it('致命行出现但退出码不在闸门内 → 不判运行器失败', () => {
    const attribution = classifyExecution(
      { exitCode: 3, stderr: 'sandbox-exec: something looked wrong' },
      SEATBELT_LIKE,
    );

    expect(attribution.verdict).toBe('ordinary');
  });

  it('退出码为 0 时一律不判运行器失败——没启动起来的运行器不会报告成功', () => {
    const attribution = classifyExecution(
      { exitCode: 0, stderr: 'sandbox-exec: something looked wrong' },
      SEATBELT_LIKE,
    );

    expect(attribution.verdict).toBe('ordinary');
  });

  it('致命签名必须落在同一行内：拆到两行的碎片不算命中', () => {
    const attribution = classifyExecution(
      { exitCode: 71, stderr: 'sandbox-\nexec: execvp() failed' },
      SEATBELT_LIKE,
    );

    expect(attribution.verdict).toBe('ordinary');
  });

  it('未声明退出码闸门的规则退化为「非零即可」，但致命签名仍是必要条件', () => {
    const rules: ClassifierRules = {
      denialSignatures: [],
      runnerFailureRules: [{ fatalSignatures: ['bwrap: '] }],
    };

    expect(classifyExecution({ exitCode: 1, stderr: 'bwrap: no permissions' }, rules).verdict).toBe(
      'runner-failure',
    );
    expect(classifyExecution({ exitCode: 1, stderr: 'unrelated noise' }, rules).verdict).toBe(
      'ordinary',
    );
    expect(classifyExecution({ exitCode: 0, stderr: 'bwrap: no permissions' }, rules).verdict).toBe(
      'ordinary',
    );
  });

  it('被信号杀死（exitCode 为 null）时，未声明闸门的规则仍可命中，声明了闸门的则不命中', () => {
    const open: ClassifierRules = {
      denialSignatures: [],
      runnerFailureRules: [{ fatalSignatures: ['bwrap: '] }],
    };

    expect(
      classifyExecution({ exitCode: null, signal: 'SIGKILL', stderr: 'bwrap: died' }, open).verdict,
    ).toBe('runner-failure');
    expect(
      classifyExecution(
        { exitCode: null, signal: 'SIGKILL', stderr: 'sandbox-exec: died' },
        SEATBELT_LIKE,
      ).verdict,
    ).toBe('ordinary');
  });
});

describe('exec/classify 拒绝判定', () => {
  it('命中当前后端的拒绝方言 → 判为被限制拦下', () => {
    const attribution = classifyExecution(
      { exitCode: 1, stderr: 'touch: /etc/x: Operation not permitted\n' },
      SEATBELT_LIKE,
    );

    expect(attribution.verdict).toBe('denied');
    expect(attribution.evidence).toEqual(['touch: /etc/x: Operation not permitted']);
  });

  it('只匹配当前后端的方言：别的后端的方言原文不构成拒绝证据', () => {
    // EROFS（bwrap 只读绑定）与 EACCES（Landlock）都不是 Seatbelt 会产生的文本。
    const attribution = classifyExecution(
      { exitCode: 1, stderr: 'touch: /ws/x: Read-only file system\ncp: /ws/y: Permission denied' },
      SEATBELT_LIKE,
    );

    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.evidence).toEqual([]);
  });

  it('运行器失败优先于拒绝：命令根本没执行，与「限制挡住了它」是两回事', () => {
    const attribution = classifyExecution(
      {
        exitCode: 71,
        stderr: 'sandbox-exec: execvp() failed\ntouch: /etc/x: Operation not permitted',
      },
      SEATBELT_LIKE,
    );

    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual(['sandbox-exec: execvp() failed']);
  });
});

describe('exec/classify 证据与原始输出', () => {
  it('返回匹配到的证据行，且原始 stderr 一字不改地带回', () => {
    const stderr = 'noise\r\ntouch: /etc/x: Operation not permitted\r\ntrailing noise\n';

    const attribution = classifyExecution({ exitCode: 1, stderr }, SEATBELT_LIKE);

    expect(attribution.stderr).toBe(stderr);
    expect(attribution.evidence).toEqual(['touch: /etc/x: Operation not permitted']);
  });

  it('前台一次性收集与后台分块流式收集，归因结果完全一致——只有一个分类器', () => {
    const chunks = ['touch: /etc/', 'x: Operation not ', 'permitted\n'];
    const foreground = classifyExecution({ exitCode: 1, stderr: chunks.join('') }, SEATBELT_LIKE);

    let buffered = '';
    for (const chunk of chunks) {
      buffered += chunk;
    }
    const background = classifyExecution({ exitCode: 1, stderr: buffered }, SEATBELT_LIKE);

    expect(background).toEqual(foreground);
    expect(background.verdict).toBe('denied');
  });

  it('没有任何证据时 verdict 为 ordinary，证据表为空而不是省略', () => {
    const attribution = classifyExecution({ exitCode: 0, stderr: '' }, SEATBELT_LIKE);

    expect(attribution).toEqual({ verdict: 'ordinary', evidence: [], stderr: '' });
  });
});
