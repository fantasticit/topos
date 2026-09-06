import { Alert } from 'antd';

import { type MemoryRecordProblemView } from '@/features/memory/model/memory-types.js';

/** 单条坏文档不遮蔽健康记忆；问题明细留在同一页供用户定位。 */
export function MemoryProblemsAlert(props: {
  readonly problems: readonly MemoryRecordProblemView[];
}) {
  if (props.problems.length === 0) {
    return null;
  }
  return (
    <Alert
      type="warning"
      showIcon
      data-memory-record-problems={props.problems.length}
      title="部分记忆无法读取"
      description={
        <ul>
          {props.problems.map((problem) => (
            <li key={`${problem.scope}:${problem.key}`}>{problem.message}</li>
          ))}
        </ul>
      }
    />
  );
}
