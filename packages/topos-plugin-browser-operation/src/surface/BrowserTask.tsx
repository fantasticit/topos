import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Input, Skeleton, type InputRef } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { authorizeNavigation, type TaskIdentity } from './browser-actions.js';
import { canOpen, type BrowserSettingsView } from './browser-status.js';
interface Status {
  ready: boolean;
  authorized?: boolean;
  origin?: string;
}
interface Page {
  title: string;
  url: string;
  text: string;
}
export function BrowserTask({ client }: { client: PluginSurfaceClient }) {
  const [task, setTask] = useState<TaskIdentity>();
  const [openable, setOpenable] = useState(false);
  const [status, setStatus] = useState<Status>();
  const [address, setAddress] = useState('');
  const [write, setWrite] = useState(false);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const invalidate = useCallback(() => {
    generation.current++;
  }, []);
  const lock = useRef(false);
  const taskRef = useRef<TaskIdentity | undefined>(undefined);
  const addressRef = useRef<InputRef>(null);
  const ready = status?.ready === true;
  // 连上浏览器后下一步是填网址：焦点直接放进网址框，免得用户以为网站已在打开（S-BROWSER-01）。
  useEffect(() => {
    if (ready) {
      addressRef.current?.focus();
    }
  }, [ready]);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const target = (await client.call('conversation.current')) as TaskIdentity;
      const [settings, state] = await Promise.all([
        client.callControl('browser-operation.settings.read'),
        client.callControl('browser-operation.read', { taskId: target.sessionId }),
      ]);
      if (current !== generation.current) {
        return;
      }
      taskRef.current = target;
      setTask(target);
      // 能不能打开只看后端侦测结果；路径由后端解析，前端不再持有。
      const usable = canOpen((settings as BrowserSettingsView).status);
      setOpenable(usable);
      setStatus(state as Status);
      setError('');
      await client.report({ active: usable });
    } catch {
      if (current === generation.current) {
        setError('浏览器状态读取失败，请重试。');
        void client.report({ active: false }).catch(() => undefined);
      }
    }
  }, [client]);
  useEffect(() => {
    void refresh();
    return () => {
      invalidate();
      if (taskRef.current) {
        void client
          .callControl('browser-operation.cancel', { taskId: taskRef.current.sessionId })
          .catch(() => undefined);
      }
    };
  }, [client, refresh, invalidate]);
  const run = async (action: () => Promise<unknown>, inspect = false) => {
    if (!task || lock.current) {
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    const current = generation.current;
    try {
      const result = await action();
      if (current !== generation.current) {
        return;
      }
      if (inspect) {
        setPage(result as Page);
      }
      const state = (await client.callControl('browser-operation.read', {
        taskId: task.sessionId,
      })) as Status;
      if (current === generation.current) {
        setStatus(state);
      }
    } catch {
      if (current === generation.current) {
        setError('操作未完成。请检查程序、网站和当前任务，重新授权后重试。');
      }
    } finally {
      lock.current = false;
      if (current === generation.current) {
        setBusy(false);
      }
    }
  };
  const stop = async () => {
    if (!task) {
      return;
    }
    generation.current++;
    setBusy(true);
    setError('');
    try {
      await client.callControl('browser-operation.cancel', { taskId: task.sessionId });
      setStatus({ ready: false });
      setPage(undefined);
    } catch {
      setError('未能确认浏览器已停止，请检查独立浏览器窗口后重试。');
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };
  return (
    <main className="q4-product q4-product-workspace">
      {error && (
        <div role="alert">
          {error}
          <Button onClick={() => void refresh()}>重新读取</Button>
        </div>
      )}
      {!status && !error && <Skeleton active={false} />}

      {status && !status.ready && (
        <div>
          <p role="status" data-browser-openable={String(openable)}>
            {openable
              ? '浏览器尚未连接。'
              : '尚未找到可用的浏览器。请在浏览器操作设置中查看检测结果。'}
          </p>
          <Button
            disabled={!openable || !task || busy}
            loading={busy}
            onClick={() =>
              void run(() =>
                client.callControl('browser-operation.open', { taskId: task!.sessionId }),
              )
            }
          >
            打开独立浏览器
          </Button>
        </div>
      )}
      {status?.ready ? (
        <>
          <div className="q4-product-toolbar">
            <Input
              ref={addressRef}
              aria-label="页面地址"
              placeholder="输入要打开的网址"
              value={address}
              disabled={busy}
              onChange={(event) => {
                setAddress(event.target.value);
                setPage(undefined);
              }}
            />
            <Button
              disabled={!status?.ready || !address.trim() || busy}
              onClick={() => void run(() => authorizeNavigation(client, task!, address, write))}
            >
              允许并打开
            </Button>
          </div>
          <Checkbox
            checked={write}
            disabled={busy}
            onChange={(event) => setWrite(event.target.checked)}
          >
            允许点击和填写普通字段
          </Checkbox>
          <p className="q4-product-note">
            仅授权当前网站与当前任务，最长五分钟。密码、文件上传及表单提交不在本次授权范围内。
          </p>
          <SettingsGroup title="当前授权">
            <SettingsRow
              title={status?.authorized ? '已授权' : '未授权'}
              description={status?.origin ?? '请确认网站后授权。'}
            >
              <Button
                disabled={!status?.ready || busy || !status.authorized}
                onClick={() =>
                  void run(
                    () =>
                      client.callControl('browser-operation.execute', {
                        taskId: task!.sessionId,
                        action: { kind: 'inspect' },
                      }),
                    true,
                  )
                }
              >
                读取页面
              </Button>
            </SettingsRow>
          </SettingsGroup>
          {page && (
            <article>
              <h2>{page.title}</h2>
              <p className="q4-product-note">{page.url}</p>
              <p className="q4-product-result">{page.text}</p>
            </article>
          )}
          <div className="q4-product-toolbar">
            <Button disabled={!status?.ready} onClick={() => void stop()}>
              停止并关闭浏览器
            </Button>
          </div>
          <p className="q4-product-note">
            可直接在独立浏览器窗口中手动操作；返回本应用后请重新确认网站与授权。
          </p>
        </>
      ) : null}
    </main>
  );
}
