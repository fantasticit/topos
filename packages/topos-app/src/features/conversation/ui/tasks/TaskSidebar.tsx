import { Button } from 'antd';
import { useEffect } from 'react';
import { useTaskRequest } from './task-session-context.js';
import { useTaskManagement } from './task-management-context.js';
import { useTaskResource } from './use-task-resource.js';
import type { TaskViewFact } from '../../model/task-view.js';
import styles from './task-management.module.css';

/**
 * 任务列表的事实来源：读宿主的任务事实快照（标签、最近活动），交给列表做标签筛选与排序。
 * 列表本身由侧栏的工作区分组渲染；这里只在读取失败时给出重试。
 */
export function TaskSidebar({ collapsed = false }: { collapsed?: boolean }) {
  const management = useTaskManagement();
  const { runtime } = useTaskRequest();
  const resource = useTaskResource<{ items: TaskViewFact[]; incompleteWorkspaceIds: string[] }>(
    'task.attention.snapshot',
    {},
    'connection',
  );
  const reload = resource.load;
  const setFacts = management?.setFacts;
  useEffect(() => {
    setFacts?.(resource.value?.items ?? []);
  }, [resource.value, setFacts]);
  useEffect(
    () =>
      runtime.bridge?.subscribe((event) => {
        if (event.type === 'catalog' || event.type === 'status') {
          void reload();
        }
      }),
    [runtime.bridge, reload],
  );
  if (!management || collapsed || !resource.error) {
    return null;
  }
  return (
    <p className={styles.notice} role="alert">
      {resource.error}
      <Button type="text" onClick={() => void resource.load()}>
        重试
      </Button>
    </p>
  );
}
