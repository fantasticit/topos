import { useEffect, useRef, useState } from 'react';
import { Button, Input, Spin, Switch, Tabs } from 'antd';
import { SettingsGroup } from '@topos/ui/v6.js';
import type { Companion } from '../types.js';
import type { CompanionPort } from './port.js';
import { MemoryView } from './MemoryView.js';
import { AvatarField } from './AvatarField.js';
import styles from './surface.module.css';

type ToolItem = { id: string; name: string; available: boolean; toolNames?: string[] };
/** 编辑保留在当前实例；串行自动保存，失败不丢失草稿。 */
export function ProfileView({
  port,
  companion,
  view,
  navigate,
  refreshed,
}: {
  port: CompanionPort;
  companion: Companion;
  view: string;
  navigate: (view: string) => void;
  refreshed: () => Promise<void>;
}) {
  const [name, setName] = useState(companion.name);
  const [instructions, setInstructions] = useState(companion.definition.persona.body);
  const [avatar, setAvatar] = useState(companion.avatar);
  const [tools, setTools] = useState(companion.definition.persona.tools);
  const [available, setAvailable] = useState<ToolItem[]>();
  const [status, setStatus] = useState('');
  const revision = useRef(companion.revision);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const saved = useRef(JSON.stringify({ name, instructions, avatar, tools }));
  const mounted = useRef(true);
  const [retry, setRetry] = useState(0);
  const composing = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    void port
      .reportState({
        dirty: saved.current !== JSON.stringify({ name, instructions, avatar, tools }),
        composing: composing.current,
        pendingWrites: status === 'saving' ? 1 : 0,
      })
      .catch(() => undefined);
  }, [port, name, instructions, avatar, tools, status, retry]);
  useEffect(() => {
    let current = true;
    void port.read<ToolItem[]>('companions.tools').then(
      (items) => {
        if (current) {
          setAvailable(items);
        }
      },
      () => {
        if (current) {
          setAvailable([]);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [port]);
  useEffect(() => {
    const value = JSON.stringify({ name, instructions, avatar, tools });
    if (saved.current === value || !name.trim() || !instructions.trim()) {
      return;
    }
    const timer = setTimeout(() => {
      if (composing.current) {
        return;
      }
      setStatus('saving');
      queue.current = queue.current
        .catch(() => undefined)
        .then(async () => {
          const result = await port.write<Companion>('companions.update', {
            id: companion.id,
            expectedRevision: revision.current,
            name: name.trim(),
            instructions,
            tools,
            ...(avatar ? { avatar } : {}),
          });
          revision.current = result.revision;
          saved.current = value;
          await port.read('companions.ensure-main', { id: companion.id });
          if (mounted.current) {
            setStatus('saved');
          }
          await refreshed();
        })
        .catch(() => {
          if (mounted.current) {
            setStatus('failed');
          }
        });
    }, 600);
    return () => clearTimeout(timer);
  }, [port, companion.id, name, instructions, avatar, tools, retry, refreshed]);
  return (
    <div className={styles.scroll}>
      <Tabs
        activeKey={view}
        onChange={(next) => {
          const editing = port.editingState();
          if (editing.dirty || editing.composing || editing.pendingWrites) {
            setStatus('blocked');
            return;
          }
          navigate(next);
        }}
        items={[
          { key: 'profile', label: '基本资料' },
          { key: 'memory', label: '记忆' },
          { key: 'capabilities', label: '能力' },
        ]}
      />
      <div role="status">
        {status === 'saving' ? '正在保存…' : null}
        {status === 'saved' ? '已保存' : null}
        {status === 'blocked' ? '请先完成当前编辑并等待保存，再切换设置。' : null}
        {status === 'failed' ? (
          <>
            更改尚未保存，草稿已保留。<Button onClick={() => setRetry((n) => n + 1)}>重试</Button>
            <Button
              onClick={() => {
                void port
                  .read<Companion>('companions.get', { id: companion.id })
                  .then((current) => {
                    revision.current = current.revision;
                    const next = {
                      name: current.name,
                      instructions: current.definition.persona.body,
                      avatar: current.avatar,
                      tools: current.definition.persona.tools,
                    };
                    saved.current = JSON.stringify(next);
                    setName(next.name);
                    setInstructions(next.instructions);
                    setAvatar(next.avatar);
                    setTools(next.tools);
                    setStatus('');
                  })
                  .catch(() => setStatus('failed'));
              }}
            >
              重新读取并放弃草稿
            </Button>
          </>
        ) : null}
      </div>
      {view === 'profile' ? (
        <SettingsGroup title="基本资料">
          <AvatarField name={name} value={avatar} onChange={setAvatar} />
          <label>
            名称
            <Input
              value={name}
              maxLength={64}
              aria-label="伙伴名称"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {!name.trim() ? <p role="alert">请填写名称。</p> : null}
          <label>
            人设与指令
            <Input.TextArea
              value={instructions}
              aria-label="人设与指令"
              maxLength={16384}
              autoSize={{ minRows: 4, maxRows: 12 }}
              onCompositionStart={() => {
                composing.current = true;
                setRetry((n) => n + 1);
              }}
              onCompositionEnd={() => {
                composing.current = false;
                setRetry((n) => n + 1);
              }}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>
          {!instructions.trim() ? <p role="alert">请填写人设与指令。</p> : null}
        </SettingsGroup>
      ) : null}
      {view === 'memory' ? <MemoryView port={port} companionId={companion.id} /> : null}
      {view === 'capabilities' ? (
        <SettingsGroup
          title="可用工具与插件"
          description="仅影响当前伙伴的后续运行，不改变全局插件设置。"
        >
          {available === undefined ? <Spin /> : null}
          {available?.length === 0 ? <p>当前宿主未提供可用工具目录。</p> : null}
          {available?.map((one) => (
            <div className={styles.listRow} key={one.id}>
              <span>{one.name}</span>
              <Switch
                aria-label={one.name}
                checked={(one.toolNames ?? [one.id]).every((id) => tools.includes(id))}
                disabled={!one.available}
                onChange={(enabled) =>
                  setTools((previous) =>
                    enabled
                      ? [...new Set([...previous, ...(one.toolNames ?? [one.id])])]
                      : previous.filter((id) => !(one.toolNames ?? [one.id]).includes(id)),
                  )
                }
              />
            </div>
          ))}
        </SettingsGroup>
      ) : null}
    </div>
  );
}
