import { Alert } from 'antd';

import { type MemoryRecordProblemView } from '../model/memory-types.js';

/** 读取异常说明影响与恢复方式，不把存储路径作为用户操作入口。 */
export function MemoryProblemsAlert(props: {
  readonly problems: readonly Pick<MemoryRecordProblemView, 'code'>[];
  readonly kind?: 'record' | 'proposal' | 'history';
}) {
  if (props.problems.length === 0) {
    return null;
  }
  const kind = props.kind ?? 'record';
  const name = { record: '记忆', proposal: '记忆建议', history: '历史记录' }[kind];
  const incompatible = props.problems.some((problem) => problem.code === 'unsupported-version');
  const unreadable = props.problems.some((problem) => problem.code === 'corrupt-record');
  return (
    <Alert
      type="warning"
      showIcon
      data-memory-record-problems={kind === 'record' ? props.problems.length : undefined}
      data-memory-proposal-problems={kind === 'proposal' ? props.problems.length : undefined}
      data-memory-history-problems={kind === 'history' ? props.problems.length : undefined}
      title={`部分${name}无法读取`}
      description={
        <>
          {incompatible ? (
            <p>部分数据的格式与当前应用不兼容，请使用支持该格式的应用版本打开。</p>
          ) : null}
          {unreadable ? <p>部分数据读取失败或内容不完整，已暂时跳过。</p> : null}
          <p>
            {kind === 'history'
              ? '其余记录仍可查看。您可以关闭后重新打开，尝试再次读取。'
              : '其余内容仍可使用。您可以刷新状态，尝试再次读取。'}
          </p>
        </>
      }
    />
  );
}
