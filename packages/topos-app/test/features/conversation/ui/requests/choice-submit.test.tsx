import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';

const request = {
  type: 'input' as const,
  prompt: '选择输出',
  choices: [
    { id: 'a', label: '文档' },
    { id: 'b', label: '表格' },
  ],
};
afterEach(cleanup);

it('单选先选择再提交，初始 Enter 不选择答案', async () => {
  const onAnswer = vi.fn();
  const user = userEvent.setup();
  const screen = render(<ComposerAnswer pending={{ id: 'q', request }} onAnswer={onAnswer} />);
  await user.keyboard('{Enter}');
  expect(onAnswer).not.toHaveBeenCalled();
  await user.click(screen.getAllByRole('radio')[1]!);
  expect(onAnswer).not.toHaveBeenCalled();
  await user.click(document.querySelector('[data-answer-submit]')!);
  expect(onAnswer).toHaveBeenCalledWith({
    type: 'input',
    outcome: 'answered',
    choiceId: 'b',
    value: '表格',
  });
});

it('多选使用复选框，未选时不能提交，取消选择不残留值', async () => {
  const onAnswer = vi.fn();
  const user = userEvent.setup();
  const screen = render(
    <ComposerAnswer
      pending={{ id: 'q', request: { ...request, multiple: true } }}
      onAnswer={onAnswer}
    />,
  );
  expect((document.querySelector('[data-answer-submit]') as HTMLButtonElement).disabled).toBe(true);
  const checks = screen.getAllByRole('checkbox');
  await user.click(checks[0]!);
  await user.click(checks[1]!);
  await user.click(checks[0]!);
  expect(onAnswer).not.toHaveBeenCalled();
  await user.click(document.querySelector('[data-answer-submit]')!);
  expect(onAnswer).toHaveBeenCalledWith({
    type: 'input',
    outcome: 'answered',
    choiceIds: ['b'],
    value: '表格',
  });
});

it('其他回答按需展开，切回选择后不提交旧草稿，IME 不提交', async () => {
  const onAnswer = vi.fn();
  const user = userEvent.setup();
  const screen = render(<ComposerAnswer pending={{ id: 'q', request }} onAnswer={onAnswer} />);
  expect(screen.queryByRole('textbox')).toBeNull();
  await user.click(document.querySelector('[data-answer-custom]')!);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '另外一种' } });
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', isComposing: true });
  expect(onAnswer).not.toHaveBeenCalled();
  await user.click(screen.getAllByRole('radio')[0]!);
  await user.click(document.querySelector('[data-answer-submit]')!);
  expect(onAnswer).toHaveBeenCalledWith({
    type: 'input',
    outcome: 'answered',
    choiceId: 'a',
    value: '文档',
  });
});

it('多选跨页保留已有选择，取消当前页项目不影响其他页', async () => {
  const onAnswer = vi.fn();
  const user = userEvent.setup();
  render(
    <ComposerAnswer
      pending={{
        id: 'pages',
        request: {
          ...request,
          multiple: true,
          choices: Array.from({ length: 7 }, (_, i) => ({ id: String(i), label: `材料 ${i}` })),
        },
      }}
      onAnswer={onAnswer}
    />,
  );
  await user.click(document.querySelector('[data-answer-choice="0"]')!);
  await user.click(document.querySelector('[data-answer-page="next"]')!);
  await user.click(document.querySelector('[data-answer-choice="5"]')!);
  await user.click(document.querySelector('[data-answer-choice="6"]')!);
  await user.click(document.querySelector('[data-answer-choice="5"]')!);
  await user.click(document.querySelector('[data-answer-submit]')!);
  expect(onAnswer).toHaveBeenCalledWith({
    type: 'input',
    outcome: 'answered',
    choiceIds: ['0', '6'],
    value: '材料 0、材料 6',
  });
});
