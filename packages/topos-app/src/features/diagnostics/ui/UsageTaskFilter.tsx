import { useState } from 'react';
import { SelectField } from '@topos/ui/v6.js';
import { useSystemSettings } from '../application/system-context.js';
import { taskKey } from '../model/system-page.js';
export function UsageTaskFilter({
  onChange,
}: {
  onChange(scope: { workspaceId?: string; sessionId?: string }): void;
}) {
  const { tasks } = useSystemSettings();
  const [index, setIndex] = useState('');
  return (
    <SelectField
      label="任务范围"
      value={index}
      onChange={(event) => {
        const value = event.target.value;
        setIndex(value);
        const task = tasks.find((one) => taskKey(one) === value);
        onChange(task ? { workspaceId: task.workspaceId, sessionId: task.sessionId } : {});
      }}
    >
      <option value="">全部任务</option>
      {index && !tasks.some((one) => taskKey(one) === index) ? (
        <option value={index} disabled>
          所选任务已不可用
        </option>
      ) : null}
      {tasks.map((task) => (
        <option value={taskKey(task)} key={taskKey(task)}>
          {task.title || '未命名任务'}
        </option>
      ))}
    </SelectField>
  );
}
