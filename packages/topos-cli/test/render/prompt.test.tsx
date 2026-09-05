/**
 * 应答面板：审批与提问（tasks 4.2）。
 *
 * 这是整个 TUI 里**唯一接受按键**的地方，因此本文件里分量最重的一条是否定式的：
 *
 * > **未绑定的按键不得被当成任何一种选择——尤其不能当成允许。**
 *
 * 审批面板上一个"顺手回车"的默认动作，等于把边界交给肌肉记忆；而一个把任意
 * 按键都吞成"允许"的面板，比没有审批更危险。三个可按的结局各占一个键，
 * 没有默认键，其余一律不作数。
 *
 * 另一条：**组件不持有结局。** 按键只往上抛一个答案，结局由随后到达的事件带回来。
 * 组件自己记一份"我已经批了"，就会出现界面说已批、运行仍在等的错位。
 *
 * 键位映射抽成了纯函数（`applyPromptKey`），因此绝大多数用例不必渲染整棵树；
 * 真渲染留给"按键确实接上了"这一件只有渲染才验得出来的事。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';

import {
  ANSWER_LIMIT,
  APPROVAL_KEYS,
  ActivePromptPanel,
  FrozenPromptRow,
  PromptPanel,
  applyPromptKey,
} from '@/render/prompt.js';
import { APPROVAL_CHOICES, PROMPT_OUTCOMES } from '@/render/types.js';
import type { ApprovalPromptView, PromptAnswer, PromptView } from '@/render/types.js';

interface KeyFacts {
  readonly escape: boolean;
  readonly return: boolean;
  readonly backspace: boolean;
  readonly delete: boolean;
}

const NO_KEY: KeyFacts = { escape: false, return: false, backspace: false, delete: false };

const APPROVAL_BODY: ApprovalPromptView = {
  kind: 'approval',
  boundary: {
    kind: 'path-outside',
    subject: '/etc/hosts',
    detail: '/ws',
    access: 'write',
    enforcedBy: 'policy',
  },
  toolName: 'Bash',
  callId: 'c1',
};

const APPROVAL: PromptView = {
  id: 'p1',
  body: APPROVAL_BODY,
};

const GOVERNED_APPROVAL: PromptView = {
  ...APPROVAL,
  body: {
    ...APPROVAL_BODY,
    kind: 'approval',
    approvalMode: 'standard',
    approvalModeSource: 'workspace-override',
    target: 'bash · /ws · SHA-256 abc',
    candidates: [
      { id: 'allow-call', key: 'a', label: '允许一次', decision: 'allowed-once', choice: 'allow' },
      {
        id: 'allow-session',
        key: 't',
        label: '本次任务期间允许此类操作',
        decision: 'allowed-once',
        choice: 'allow-session',
      },
      {
        id: 'allow-workspace',
        key: 'w',
        label: '当前工作区始终允许此类操作',
        decision: 'allowed-once',
        choice: 'allow-workspace',
      },
      { id: 'reject-call', key: 'd', label: '拒绝本次', decision: 'rejected', choice: 'reject' },
      {
        id: 'deny-workspace',
        key: 'x',
        label: '在当前工作区始终拒绝此类操作',
        decision: 'rejected',
        choice: 'deny-workspace',
      },
    ],
  },
};

function choicePrompt(): PromptView {
  return {
    id: 'p2',
    body: {
      kind: 'input',
      question: '选一个',
      choices: [
        { id: 'left', label: '左' },
        { id: 'right', label: '右' },
      ],
      allowCustom: false,
      multiple: false,
      multiline: false,
      defaultValue: undefined,
    },
  };
}

function freeTextPrompt(defaultValue?: string): PromptView {
  return {
    id: 'p3',
    body: {
      kind: 'input',
      question: '写点什么',
      choices: [],
      allowCustom: false,
      multiple: false,
      multiline: true,
      defaultValue,
    },
  };
}

describe('审批：三个键，没有默认键', () => {
  it('结构化审批的 q 与 Esc 都取消且不提交候选编号', () => {
    for (const [input, key] of [
      ['q', NO_KEY],
      ['', { ...NO_KEY, escape: true }],
    ] as const) {
      expect(applyPromptKey(GOVERNED_APPROVAL, '', input, key).answer).toEqual({
        kind: 'approval',
        choice: 'cancel',
      });
    }
  });
  it('结构化审批候选各自使用独立键位并保留候选编号', () => {
    expect(applyPromptKey(GOVERNED_APPROVAL, '', 'w', NO_KEY).answer).toEqual({
      kind: 'approval',
      choice: 'allow-workspace',
      candidateId: 'allow-workspace',
    });
    expect(applyPromptKey(GOVERNED_APPROVAL, '', 'x', NO_KEY).answer).toEqual({
      kind: 'approval',
      choice: 'deny-workspace',
      candidateId: 'deny-workspace',
    });
  });
  it('三个键各自映射到一个结局，且三者互不相同', () => {
    const answers = [APPROVAL_KEYS.allow, APPROVAL_KEYS.reject, APPROVAL_KEYS.cancel].map(
      (key) => applyPromptKey(APPROVAL, '', key, NO_KEY).answer,
    );

    expect(answers).toEqual([
      { kind: 'approval', choice: 'allow' },
      { kind: 'approval', choice: 'reject' },
      { kind: 'approval', choice: 'cancel' },
    ]);
  });

  it('三个键位互不相同——同一个键映射到两个结局就是键位表写错了', () => {
    expect(new Set(Object.values(APPROVAL_KEYS)).size).toBe(APPROVAL_CHOICES.length);
  });

  it('**未绑定的按键一律不作数**，回车尤其不是"允许"', () => {
    const strays = ['\r', ' ', 'y', 'n', 'A', '1', '\t', ''];
    const results = strays.map((input) =>
      applyPromptKey(APPROVAL, '', input, { ...NO_KEY, return: input === '\r' }),
    );

    // 有一条漏成了 answer，边界就被肌肉记忆按掉了。
    expect(results.map((result) => result.answer)).toEqual(strays.map(() => undefined));
  });

  it('未绑定的按键也不会悄悄改草稿——审批面板上根本没有草稿', () => {
    expect(applyPromptKey(APPROVAL, '', 'z', NO_KEY)).toEqual({});
  });

  it('Esc 是取消，不是允许——退出的方向只许是安全的那一边', () => {
    expect(applyPromptKey(APPROVAL, '', '', { ...NO_KEY, escape: true }).answer).toEqual({
      kind: 'approval',
      choice: 'cancel',
    });
  });
});

describe('提问：选择题按序号', () => {
  it('多选题用逗号分隔序号，回车一次提交全部 choiceIds', () => {
    const prompt: PromptView = {
      id: 'multiple',
      body: {
        kind: 'input',
        question: '选择标签',
        choices: [
          { id: 'a', label: '甲' },
          { id: 'b', label: '乙' },
        ],
        allowCustom: false,
        multiple: true,
        multiline: false,
        defaultValue: undefined,
      },
    };

    expect(applyPromptKey(prompt, '', '1,2', NO_KEY).draft).toBe('1,2');
    expect(applyPromptKey(prompt, '1,2', '', { ...NO_KEY, return: true }).answer).toEqual({
      kind: 'input',
      outcome: 'answered',
      value: '甲、乙',
      choiceId: undefined,
      choiceIds: ['a', 'b'],
    });
  });

  it('多选题尚未选择时，回车不会提交空答案', () => {
    const prompt: PromptView = {
      id: 'multiple-empty',
      body: {
        kind: 'input',
        question: '选择标签',
        choices: [
          { id: 'a', label: '甲' },
          { id: 'b', label: '乙' },
        ],
        allowCustom: false,
        multiple: true,
        multiline: false,
        defaultValue: undefined,
      },
    };

    expect(applyPromptKey(prompt, '', '', { ...NO_KEY, return: true })).toEqual({});
  });

  it('序号选中对应的选项，答复带上它的 id', () => {
    expect(applyPromptKey(choicePrompt(), '', '2', NO_KEY).answer).toEqual({
      kind: 'input',
      outcome: 'answered',
      value: '右',
      choiceId: 'right',
    });
  });

  it('越界的序号与非数字都不作数，不会误选一个', () => {
    const strays = ['0', '3', 'x', ''];

    expect(strays.map((input) => applyPromptKey(choicePrompt(), '', input, NO_KEY).answer)).toEqual(
      strays.map(() => undefined),
    );
  });

  it('Esc 取消一道选择题，且不带任何被选中的痕迹', () => {
    expect(applyPromptKey(choicePrompt(), '', '', { ...NO_KEY, escape: true }).answer).toEqual({
      kind: 'input',
      outcome: 'cancelled',
      value: undefined,
      choiceId: undefined,
    });
  });
});

describe('提问：自由输入', () => {
  it('带辅助选项的自由输入仍可提交普通值，也能显式选择省略', () => {
    const prompt: PromptView = {
      id: 'mixed',
      body: {
        kind: 'input',
        question: '可选备注',
        choices: [
          { id: 'empty', label: '提交空字符串' },
          { id: 'omit', label: '不提供此项' },
        ],
        allowCustom: true,
        multiple: false,
        multiline: false,
        defaultValue: undefined,
      },
    };

    expect(applyPromptKey(prompt, '', '正常内容', NO_KEY).draft).toBe('正常内容');
    expect(applyPromptKey(prompt, '正常内容', '', { ...NO_KEY, return: true }).answer).toEqual({
      kind: 'input',
      outcome: 'answered',
      value: '正常内容',
      choiceId: undefined,
    });
    expect(applyPromptKey(prompt, ':2', '', { ...NO_KEY, return: true }).answer).toEqual({
      kind: 'input',
      outcome: 'answered',
      value: '不提供此项',
      choiceId: 'omit',
    });
  });

  /**
   * **裸序号在自由输入题里就是自由文本，不许当成选中。**
   *
   * 这条守的是一个真实消费者：`@topos/plugin-mcp` 的 elicitation 给一个**可选数值
   * 字段**问出来的题就长这样——`allowCustom: true`，外加一个「不提供此项」的辅助选项。
   * 而用户想填的值就是数字 `1`。
   *
   * 让自由文本分支去认纯序号（曾经是「命令行上输入 1 被判成拒绝」那条口子的候选修法），
   * 这里就会把 `1` 吞成「不提供此项」——一个用户明明给过的值静默消失，MCP 服务器收到
   * 的是一份缺字段的表单。那条口子最终选的是另一条路：让那道确认题不带 `allowCustom`
   * （见 `@topos/plugin-subagent` 的 `confirmRequest`），本条是它的反例锚点。
   *
   * 断言里同时钉住 `value` 与 `choiceId`：只看 `value` 的话，一个"既选中、又把标签
   * 之外的原文写进 value"的实现照样通过。
   */
  it('自由输入题里的裸序号是值本身，不会被当成选中某一项', () => {
    const prompt: PromptView = {
      id: 'optional-number',
      body: {
        kind: 'input',
        question: '重试次数（可不填）',
        choices: [{ id: 'omit', label: '不提供此项' }],
        allowCustom: true,
        multiple: false,
        multiline: false,
        defaultValue: undefined,
      },
    };

    expect(applyPromptKey(prompt, '', '1', NO_KEY).draft).toBe('1');
    expect(applyPromptKey(prompt, '1', '', { ...NO_KEY, return: true }).answer).toEqual({
      kind: 'input',
      outcome: 'answered',
      value: '1',
      choiceId: undefined,
    });
  });

  it('敲字进草稿，回车提交草稿', () => {
    const typed = applyPromptKey(freeTextPrompt(), '你', '好', NO_KEY);
    const submitted = applyPromptKey(freeTextPrompt(), '你好', '', { ...NO_KEY, return: true });

    expect(typed.draft).toBe('你好');
    expect(submitted.answer).toEqual({
      kind: 'input',
      outcome: 'answered',
      value: '你好',
      choiceId: undefined,
    });
  });

  it('草稿为空时回车用默认值；连默认值都没有时提交空串而不是 undefined', () => {
    expect(
      applyPromptKey(freeTextPrompt('缺省答案'), '', '', { ...NO_KEY, return: true }).answer,
    ).toEqual({ kind: 'input', outcome: 'answered', value: '缺省答案', choiceId: undefined });
    expect(applyPromptKey(freeTextPrompt(), '', '', { ...NO_KEY, return: true }).answer).toEqual({
      kind: 'input',
      outcome: 'answered',
      value: '',
      choiceId: undefined,
    });
  });

  it('退格与删除都删掉最后一个字符；空草稿上退格不出错', () => {
    expect(applyPromptKey(freeTextPrompt(), 'abc', '', { ...NO_KEY, backspace: true }).draft).toBe(
      'ab',
    );
    expect(applyPromptKey(freeTextPrompt(), 'abc', '', { ...NO_KEY, delete: true }).draft).toBe(
      'ab',
    );
    expect(applyPromptKey(freeTextPrompt(), '', '', { ...NO_KEY, backspace: true }).draft).toBe('');
  });

  it('**粘贴进来的换行进正文，单独敲下的回车才是提交**', () => {
    const pasted = applyPromptKey(freeTextPrompt(), '', '第一行\r\n第二行', {
      ...NO_KEY,
      return: true,
    });

    // ink 6 没有 usePaste，靠"一次来了多于一个字符"分辨；判错这条，
    // 粘贴一段多行文本会在第一个换行处被当成提交送出去。
    expect(pasted.answer).toBeUndefined();
    expect(pasted.draft).toBe('第一行\n第二行');
  });

  it('粘贴时的退格标志也不作数——那不是有人按了退格', () => {
    expect(
      applyPromptKey(freeTextPrompt(), 'abc', 'xy', { ...NO_KEY, backspace: true }).draft,
    ).toBe('abcxy');
  });

  it('草稿有上限：一次回答不是一份文档', () => {
    const long = 'x'.repeat(ANSWER_LIMIT + 100);

    expect(applyPromptKey(freeTextPrompt(), '', long, NO_KEY).draft?.length).toBe(ANSWER_LIMIT);
  });

  it('空输入既不提交也不改草稿', () => {
    expect(applyPromptKey(freeTextPrompt(), 'abc', '', NO_KEY)).toEqual({});
  });
});

describe('接上按键的面板（真渲染）', () => {
  /** 让 React 把这一轮状态更新提交到帧上。不等这一下读到的是上一帧。 */
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

  /** 渲染一块活面板，返回它上报过的全部答案。 */
  function mount(prompt: PromptView): {
    readonly answers: { id: string; answer: PromptAnswer }[];
    readonly stdin: { write: (data: string) => void };
    readonly frameAt: () => string | undefined;
    unmount(): void;
  } {
    const answers: { id: string; answer: PromptAnswer }[] = [];
    const instance = render(
      <ActivePromptPanel
        prompt={prompt}
        ascii
        onAnswer={(id, answer) => answers.push({ id, answer })}
      />,
    );
    return {
      answers,
      stdin: instance.stdin,
      frameAt: instance.lastFrame,
      unmount: instance.unmount,
    };
  }

  it('按下允许键，面板把答案连同请求 id 一起交上去', () => {
    const panel = mount(APPROVAL);
    panel.stdin.write(APPROVAL_KEYS.allow);
    panel.unmount();

    expect(panel.answers).toEqual([{ id: 'p1', answer: { kind: 'approval', choice: 'allow' } }]);
  });

  it('按下未绑定的键，面板一句话都不上报', () => {
    const panel = mount(APPROVAL);
    for (const stray of ['y', ' ', '1']) {
      panel.stdin.write(stray);
    }
    panel.unmount();

    expect(panel.answers).toEqual([]);
  });

  it('**组件不持有结局**：按过之后面板还是原样，等事件流把结局带回来', async () => {
    const panel = mount(APPROVAL);
    await flush();
    const before = panel.frameAt();
    panel.stdin.write(APPROVAL_KEYS.reject);
    await flush();
    const after = panel.frameAt();
    panel.unmount();

    // 自己记一份"我已经批了"，就会出现界面说已批、运行仍在等的错位。
    expect(after).toBe(before);
  });

  it('自由输入敲下的字进了面板，回车把它交上去', async () => {
    const panel = mount(freeTextPrompt());
    panel.stdin.write('嗨');
    await flush();
    const typedFrame = panel.frameAt();
    panel.stdin.write('\r');
    panel.unmount();

    expect(typedFrame).toContain('嗨');
    expect(panel.answers.map((each) => each.answer)).toEqual([
      { kind: 'input', outcome: 'answered', value: '嗨', choiceId: undefined },
    ]);
  });

  it('提交之后草稿清空——下一道题不会带着上一道的残句', async () => {
    const panel = mount(freeTextPrompt());
    panel.stdin.write('第一次');
    await flush();
    expect(panel.frameAt()).toContain('第一次');

    panel.stdin.write('\r');
    await flush();
    const afterSubmit = panel.frameAt();
    panel.unmount();

    expect(afterSubmit).not.toContain('第一次');
  });
});

describe('呈现', () => {
  it('URL 提问把待访问地址呈现在终端中', () => {
    const prompt = {
      id: 'url-input',
      body: {
        kind: 'input',
        question: '完成授权后确认',
        choices: [],
        allowCustom: false,
        multiple: false,
        multiline: false,
        defaultValue: undefined,
        url: 'https://localhost/authorize',
      },
    } as unknown as PromptView;
    const instance = render(<PromptPanel prompt={prompt} draft="" ascii />);
    const frame = instance.lastFrame() ?? '';
    instance.unmount();

    expect(frame).toContain('https://localhost/authorize');
  });

  it('审批面板把三个键位都画出来——没画出来的键等于不存在', () => {
    const instance = render(<PromptPanel prompt={APPROVAL} draft="" ascii />);
    const frame = instance.lastFrame() ?? '';
    instance.unmount();

    expect(Object.values(APPROVAL_KEYS).every((key) => frame.includes(`[${key}]`))).toBe(true);
  });

  it('边界的结构化字段各占各的位置，不被拼成一句自由文本', () => {
    const instance = render(<PromptPanel prompt={APPROVAL} draft="" ascii />);
    const frame = instance.lastFrame() ?? '';
    instance.unmount();

    // 主对象、次要事实、工具名三者都要在，缺一样用户就得去别处找。
    expect(['/etc/hosts', '/ws', 'Bash'].every((fact) => frame.includes(fact))).toBe(true);
  });

  /**
   * 真端点上第一次真实审批当场暴露的缺陷：越界路径动辄五六十个字符，
   * 而面板此前把徽标、边界类别、路径、工作区根排成 flex 行里的兄弟节点，
   * 于是它们各自收缩、各自内部折行，画出来是**几列平行的碎字**——
   * 字段一个不少，可人读不出"哪个工具越了哪条边界"。
   *
   * 判据落在**内容有没有被拆散**上，不落在具体排版：抹掉全部空白之后，
   * 路径必须仍是一段连续文本。碎成多列时它中间夹着别的字段，这条就不成立。
   */
  it('路径长到要折行时，界面上的它仍是**一段连续的路径**，不会被切成几列碎字', () => {
    const long = '/tmp/topos-outside-1786718914941/deeply/nested/marker-file-name.txt';
    const prompt: PromptView = {
      id: 'p9',
      body: {
        kind: 'approval',
        boundary: {
          kind: 'path-outside',
          subject: long,
          detail: '/private/tmp/topos-home-abcdef/users/local/workspaces/live/files',
          access: 'read',
          enforcedBy: 'policy',
        },
        toolName: 'Bash',
        callId: 'c1',
      },
    };
    const instance = render(<PromptPanel prompt={prompt} draft="" ascii />);
    const squashed = (instance.lastFrame() ?? '').replace(/\s+/gu, '');
    instance.unmount();

    expect(squashed).toContain(long);
    expect(squashed).toContain('Bash');
  });

  it('选择题画出全部选项；自由输入题画出当前草稿', () => {
    const choices = render(<PromptPanel prompt={choicePrompt()} draft="被忽略" ascii />);
    const free = render(<PromptPanel prompt={freeTextPrompt()} draft="草稿在此" ascii />);
    const choiceFrame = choices.lastFrame() ?? '';
    const freeFrame = free.lastFrame() ?? '';
    choices.unmount();
    free.unmount();

    expect(['左', '右'].every((label) => choiceFrame.includes(label))).toBe(true);
    expect(choiceFrame).not.toContain('被忽略');
    expect(freeFrame).toContain('草稿在此');
  });

  it('已有结局的那一行：五种结局画出来互不相同', () => {
    const frames = PROMPT_OUTCOMES.map((outcome) => {
      const instance = render(
        <FrozenPromptRow
          prompt={{
            kind: 'prompt',
            id: 'p1',
            body: APPROVAL.body,
            outcome,
            detail: undefined,
          }}
          ascii
        />,
      );
      const frame = instance.lastFrame() ?? '';
      instance.unmount();
      return frame;
    });

    // 「没人可问」与「被否决」画成同一行，用户就会去改一个根本不存在的决定。
    expect(new Set(frames).size).toBe(PROMPT_OUTCOMES.length);
  });

  it('回看时带上当时答了什么', () => {
    const instance = render(
      <FrozenPromptRow
        prompt={{
          kind: 'prompt',
          id: 'p1',
          body: freeTextPrompt().body,
          outcome: 'answered',
          detail: '当时这么答的',
        }}
        ascii
      />,
    );
    const frame = instance.lastFrame() ?? '';
    instance.unmount();

    expect(frame).toContain('当时这么答的');
  });
});
