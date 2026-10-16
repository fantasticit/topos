/**
 * 流程模板的解析（tasks 1.1 ~ 1.6）。
 *
 * 本文件钉住的不是「能读出几个步骤」，而是**读错时会怎样**。流程的全部价值在于
 * 「确定性从写死的代码移到树上的约束」，因此一条约束凭空消失且无人发现，是这里
 * 最贵的失败形态。三条硬性质各有专门用例：
 *
 *  1. **元数据里一个字的正文都没有**——渐进加载不是优化，是上下文预算的前提。
 *  2. **标记是词法匹配**：正文里写「这一步是必经的」不产生任何约束。
 *  3. **未知标记必须报错**：把 `[必经]` 拼成 `[必须]` 的模板若被静默放过，
 *     那条硬约束就消失得毫无征兆。
 */
import { describe, expect, it } from 'vitest';

import { parseWorkflowMeta, parseWorkflowTemplate } from '@/parse';
import { WORKFLOW_MARKERS, WorkflowError, type WorkflowErrorCode } from '@/types';

/** 取回抛出的 `WorkflowError` 本身——只断言"抛了"会漏掉 code 与 known 两处契约。 */
function caught(run: () => unknown): WorkflowError {
  try {
    run();
  } catch (error) {
    if (error instanceof WorkflowError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望抛出 WorkflowError，但调用正常返回了——静默放过正是本文件要防的事');
}

function expectCode(run: () => unknown, code: WorkflowErrorCode): WorkflowError {
  const error = caught(run);
  expect(error.code).toBe(code);
  return error;
}

const FRONTMATTER = ['---', 'description: 代码评审的标准流程', 'whenToUse: 有人提了 PR 时', '---'];

function template(...bodyLines: string[]): string {
  return [...FRONTMATTER, '', ...bodyLines, ''].join('\n');
}

describe('流程模板：元数据', () => {
  it('读出名称 / 描述 / 适用场景三项', () => {
    const meta = parseWorkflowMeta(template('## 跑测试'), 'review');

    expect(meta.name).toBe('review');
    expect(meta.description).toBe('代码评审的标准流程');
    expect(meta.whenToUse).toBe('有人提了 PR 时');
  });

  it('元数据里一个字的正文都没有——正文几百行也一样', () => {
    // 这条是渐进加载的全部意义：几十个流程的正文全灌进初始上下文，
    // 上下文还没开始干活就没了，而模型真正需要先知道的只有"有哪些流程、何时用"。
    const body: string[] = [];
    for (let index = 0; index < 300; index += 1) {
      body.push(`## 步骤${index} [必经]`, `这一段是正文，含独有标记 BODYMARK${index}。`);
    }
    const meta = parseWorkflowMeta(template(...body), 'review');

    const serialized = JSON.stringify(meta);
    expect(serialized).not.toContain('BODYMARK');
    expect(serialized).not.toContain('步骤0');
    expect(serialized).not.toContain('必经');
    // 元数据只有这三个键——将来往里加字段必须先过这条。
    expect(Object.keys(meta).sort()).toEqual(['description', 'name', 'whenToUse']);
  });

  it('whenToUse 可缺席，缺席时字段不存在而不是空串', () => {
    const meta = parseWorkflowMeta(
      ['---', 'description: 只有描述', '---', '', '## 一步'].join('\n'),
      'minimal',
    );

    expect(meta.whenToUse).toBeUndefined();
    expect(Object.keys(meta).sort()).toEqual(['description', 'name']);
  });

  it('frontmatter 里写了 name 就必须与登记名一致——复制粘贴忘了改名不许悄悄顶替', () => {
    const text = ['---', 'name: other', 'description: 描述', '---', '', '## 一步'].join('\n');

    expectCode(() => parseWorkflowMeta(text, 'review'), 'workflow-invalid');
  });

  it('没有 frontmatter：报错，不拿第一行标题当描述凑合', () => {
    expectCode(() => parseWorkflowMeta('## 一步\n', 'review'), 'workflow-invalid');
  });

  it('description 缺失或为空：报错，不填缺省', () => {
    const missing = ['---', 'whenToUse: 什么时候', '---', '', '## 一步'].join('\n');
    const blank = ['---', 'description:   ', '---', '', '## 一步'].join('\n');

    expectCode(() => parseWorkflowMeta(missing, 'review'), 'workflow-invalid');
    expectCode(() => parseWorkflowMeta(blank, 'review'), 'workflow-invalid');
  });

  it('frontmatter 里的未知键要报错——拼错 whenToUse 会让这个流程永远选不中', () => {
    const text = ['---', 'description: 描述', 'whenToUsee: 手滑', '---', '', '## 一步'].join('\n');

    const error = expectCode(() => parseWorkflowMeta(text, 'review'), 'workflow-invalid');
    expect(error.message).toContain('whenToUsee');
  });

  it('frontmatter 里解析不了的行要报错，不跳过', () => {
    const text = ['---', 'description: 描述', '这行不是 键: 值', '---', '', '## 一步'].join('\n');

    expectCode(() => parseWorkflowMeta(text, 'review'), 'workflow-invalid');
  });
});

describe('流程模板：步骤与层级', () => {
  it('标题层级落成 depth，且步骤数组保持书写顺序', () => {
    const parsed = parseWorkflowTemplate(
      template('# 评审', '## 读代码', '### 读 diff', '### 读上下文', '## 写结论'),
      'review',
    );

    expect(parsed.steps.map((step) => [step.title, step.depth])).toEqual([
      ['评审', 0],
      ['读代码', 1],
      ['读 diff', 2],
      ['读上下文', 2],
      ['写结论', 1],
    ]);
  });

  it('顺序有语义：同层兄弟不许被重排——「必经阻塞后继」全靠它', () => {
    const parsed = parseWorkflowTemplate(template('## 乙', '## 甲', '## 丙'), 'review');

    expect(parsed.steps.map((step) => step.title)).toEqual(['乙', '甲', '丙']);
  });

  it('层级基线取第一个标题，不要求非得从 # 开始', () => {
    const parsed = parseWorkflowTemplate(template('## 甲', '### 甲一', '## 乙'), 'review');

    expect(parsed.steps.map((step) => step.depth)).toEqual([0, 1, 0]);
  });

  it('层级跳跃（# 直接到 ###）报错，不擅自补一层', () => {
    expectCode(
      () => parseWorkflowTemplate(template('# 甲', '### 甲一'), 'review'),
      'workflow-invalid',
    );
  });

  it('后面的标题比基线还浅时报错——depth 不许出现负数', () => {
    expectCode(
      () => parseWorkflowTemplate(template('## 甲', '# 更浅'), 'review'),
      'workflow-invalid',
    );
  });

  it('一个步骤都没有时报错，不返回空模板', () => {
    expectCode(
      () => parseWorkflowTemplate(template('这里全是散文，没有任何标题。'), 'review'),
      'workflow-invalid',
    );
  });

  it('围栏代码块里的 # 不是步骤——否则一段 shell 示例会凭空长出几个工作项', () => {
    const parsed = parseWorkflowTemplate(
      template('## 跑测试', '```bash', '# 这是 shell 注释 [必须]', 'npm test', '```', '## 写结论'),
      'review',
    );

    expect(parsed.steps.map((step) => step.title)).toEqual(['跑测试', '写结论']);
  });

  it('标题只剩标记、正文没有标题文字时报错', () => {
    expectCode(() => parseWorkflowTemplate(template('## [必经]'), 'review'), 'workflow-invalid');
  });

  it('同名步骤允许存在——标题是人看的标签，标识由实例化时生成', () => {
    const parsed = parseWorkflowTemplate(template('## 跑测试', '## 跑测试'), 'review');

    expect(parsed.steps).toHaveLength(2);
  });

  it('未缩进的段落不产生步骤：层级只从标题来', () => {
    const parsed = parseWorkflowTemplate(
      template('## 唯一一步', '- 列表项一', '- 列表项二', '普通段落'),
      'review',
    );

    expect(parsed.steps.map((step) => step.title)).toEqual(['唯一一步']);
  });
});

describe('流程模板：标记是词法匹配', () => {
  it('四种标记逐个落成字段', () => {
    const parsed = parseWorkflowTemplate(
      template('## 甲 [必经]', '## 乙 [需审批]', '## 丙 [并行]', '## 丁 [专家:reviewer]', '## 戊'),
      'review',
    );
    const [jia, yi, bing, ding, wu] = parsed.steps;

    expect(jia?.required).toBe(true);
    expect(yi?.needsApproval).toBe(true);
    expect(bing?.parallelChildren).toBe(true);
    expect(ding?.expert).toBe('reviewer');
    // 没写标记就一个约束都没有——缺省不是 false 而是"不存在"，
    // 免得实例化时分不清"作者说了不必经"与"作者没说"。
    expect(wu?.required).toBeUndefined();
    expect(wu?.needsApproval).toBeUndefined();
    expect(wu?.parallelChildren).toBeUndefined();
    expect(wu?.expert).toBeUndefined();
    // 标记从标题里摘掉，不留在工作项标题上。
    expect(parsed.steps.map((step) => step.title)).toEqual(['甲', '乙', '丙', '丁', '戊']);
  });

  it('一个步骤可以带多个标记', () => {
    const parsed = parseWorkflowTemplate(
      template('## 上线 [必经] [需审批] [专家:releaser]'),
      'release',
    );
    const [step] = parsed.steps;

    expect(step?.required).toBe(true);
    expect(step?.needsApproval).toBe(true);
    expect(step?.expert).toBe('releaser');
    expect(step?.title).toBe('上线');
  });

  it('同一个标记写两遍报错——重复只可能是手滑，静默去重会盖住 [专家:a] [专家:b] 这种真冲突', () => {
    expectCode(
      () => parseWorkflowTemplate(template('## 甲 [必经] [必经]'), 'review'),
      'workflow-invalid',
    );
    expectCode(
      () => parseWorkflowTemplate(template('## 甲 [专家:a] [专家:b]'), 'review'),
      'workflow-invalid',
    );
  });

  it('专家名接受全角冒号——中文输入法下的冒号不是语义差别', () => {
    const parsed = parseWorkflowTemplate(template('## 甲 [专家：reviewer]'), 'review');

    expect(parsed.steps[0]?.expert).toBe('reviewer');
  });

  it('专家名为空或含路径形状时报错——[专家:x] 的 x 会被拿去拼文件路径', () => {
    expectCode(
      () => parseWorkflowTemplate(template('## 甲 [专家:]'), 'review'),
      'workflow-invalid',
    );
    expectCode(
      () => parseWorkflowTemplate(template('## 甲 [专家:../../etc/passwd]'), 'review'),
      'workflow-invalid',
    );
  });

  it('不校验专家是否存在——那是实例化时的事，解析层没有专家名册', () => {
    const parsed = parseWorkflowTemplate(template('## 甲 [专家:nobody-has-this-name]'), 'review');

    expect(parsed.steps[0]?.expert).toBe('nobody-has-this-name');
  });

  it('未知标记必须报错，且报错里列出认识哪几个', () => {
    // 全文件最重要的一条：把 [必经] 拼成 [必须] 的模板若被静默放过，
    // 「未完成时后继不得开始」这条硬约束就凭空消失，且没有任何地方会报错。
    const error = expectCode(
      () => parseWorkflowTemplate(template('## 甲 [必须]'), 'review'),
      'workflow-unknown-marker',
    );

    expect(error.message).toContain('必须');
    expect(error.known).toEqual([...WORKFLOW_MARKERS]);
  });

  it('任何方括号都得是认识的标记——半个字都不许放过', () => {
    expectCode(
      () => parseWorkflowTemplate(template('## 甲 [随便写点什么]'), 'review'),
      'workflow-unknown-marker',
    );
    expectCode(
      () => parseWorkflowTemplate(template('## 甲 [必 经]'), 'review'),
      'workflow-unknown-marker',
    );
    expectCode(
      () => parseWorkflowTemplate(template('## 甲 [expert:reviewer]'), 'review'),
      'workflow-unknown-marker',
    );
  });

  it('方括号内外的空白不算差别——不可见的空格不该变成一条报错', () => {
    const parsed = parseWorkflowTemplate(template('## 甲 [ 必经 ] [专家: reviewer ]'), 'review');

    expect(parsed.steps[0]?.required).toBe(true);
    expect(parsed.steps[0]?.expert).toBe('reviewer');
  });

  it('不依赖自然语言理解：正文里说「这一步是必经的」不产生任何约束', () => {
    // spec 明写的 MUST NOT。一旦解析器开始"读懂"句子，同一份模板在两次运行里
    // 可能给出不同的约束，而"这条约束是怎么来的"就再也答不上来了。
    const parsed = parseWorkflowTemplate(
      template(
        '## 跑测试',
        '这一步是必经的，必须完成后才能继续；上线前还需审批，可以并行处理，由专家 reviewer 负责。',
        '## 写结论',
      ),
      'review',
    );

    for (const step of parsed.steps) {
      expect(step.required).toBeUndefined();
      expect(step.needsApproval).toBeUndefined();
      expect(step.parallelChildren).toBeUndefined();
      expect(step.expert).toBeUndefined();
    }
  });

  it('标题之外的方括号不解析也不报错——正文里的链接与示例不该炸掉整份模板', () => {
    const parsed = parseWorkflowTemplate(
      template('## 跑测试', '参考 [文档](https://127.0.0.1/doc)，另见 [必须] 这种写法的反例。'),
      'review',
    );

    expect(parsed.steps).toHaveLength(1);
    expect(parsed.steps[0]?.required).toBeUndefined();
  });

  it('模板里同时给出元数据与步骤，两者互不污染', () => {
    const parsed = parseWorkflowTemplate(template('## 甲 [必经]'), 'review');

    expect(parsed.meta.description).toBe('代码评审的标准流程');
    expect(parsed.steps[0]?.required).toBe(true);
  });
});

describe('流程模板：交给专家的步骤是一片叶子', () => {
  it('[专家:x] 的步骤带子步骤时报错，且指名是哪一步', () => {
    let caught: unknown;
    try {
      parseWorkflowTemplate(
        template('## 审计 [专家:security]', '### 审计子步', '## 收尾'),
        'review',
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(WorkflowError);
    expect((caught as WorkflowError).code).toBe('workflow-invalid');
    expect((caught as WorkflowError).message).toContain('审计');
  });

  it('没有子步骤的 [专家:x] 照常解析，后面跟同级或更浅的步骤都行', () => {
    const parsed = parseWorkflowTemplate(
      template('## 准备', '### 审计 [专家:security]', '### 复核', '## 收尾 [专家:releaser]'),
      'review',
    );

    expect(parsed.steps.map((step) => step.expert)).toEqual([
      undefined,
      'security',
      undefined,
      'releaser',
    ]);
  });

  it('普通步骤的子步骤不受影响', () => {
    const parsed = parseWorkflowTemplate(
      template('## 审计', '### 审计子步 [专家:security]'),
      'review',
    );

    expect(parsed.steps).toHaveLength(2);
  });
});
