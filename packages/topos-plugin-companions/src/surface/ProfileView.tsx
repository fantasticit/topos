import { TOOL_CATEGORIES, toolCatalogPresentation } from '@topos/ui/tool-catalog.js';
import { editableInstructions } from '../profile-defaults.js';
import { useEffect, useRef, useState } from 'react';
import { Button, Spin, Switch, Tabs } from 'antd';
import { SettingsGroup } from '@topos/ui/v6.js';
import type { Companion } from '../types.js';
import type { CompanionPort } from './port.js';
import { MemoryView } from './MemoryView.js';
import { BasicProfileFields } from './BasicProfileFields.js';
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
  const [instructions, setInstructions] = useState(
    editableInstructions(companion.definition.persona.body),
  );
  const [avatar, setAvatar] = useState(companion.avatar);
  const [tools, setTools] = useState(companion.definition.persona.tools);
  const [available, setAvailable] = useState<ToolItem[]>();
  const [status, setStatus] = useState('');
  const refreshRef = useRef(refreshed);
  refreshRef.current = refreshed;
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
            avatar: avatar ?? null,
          });
          revision.current = result.revision;
          saved.current = value;
          await port.read('companions.ensure-main', { id: companion.id });
          if (mounted.current) {
            setStatus('saved');
          }
          await refreshRef.current();
        })
        .catch(() => {
          if (mounted.current) {
            setStatus('failed');
          }
        });
    }, 600);
    return () => clearTimeout(timer);
  }, [port, companion.id, name, instructions, avatar, tools, retry]);
  return (
    <div className={`${styles.scroll} ${styles.profile}`}>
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
      <div className={styles.saveStatus} role="status" aria-live="polite">
        {status === '' ? '更改将自动保存' : null}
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
                      instructions: editableInstructions(current.definition.persona.body),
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
        <section aria-label="基本资料">
          <BasicProfileFields
            name={name}
            instructions={instructions}
            avatar={avatar}
            onName={setName}
            onInstructions={setInstructions}
            onAvatar={setAvatar}
            onCompositionStart={() => {
              composing.current = true;
              setRetry((n) => n + 1);
            }}
            onCompositionEnd={() => {
              composing.current = false;
              setRetry((n) => n + 1);
            }}
          />
          {!name.trim() ? <p role="alert">请填写名称。</p> : null}
          {!instructions.trim() ? <p role="alert">请填写人设与指令。</p> : null}
        </section>
      ) : null}
      {view === 'memory' ? <MemoryView port={port} companionId={companion.id} /> : null}
      {view === 'capabilities' ? (
        <SettingsGroup
          framed={false}
          title="可用工具与插件"
          description="仅影响当前伙伴的后续运行，不改变全局插件设置。"
        >
          {available === undefined ? <Spin /> : null}
          {available?.length === 0 ? <p>当前宿主未提供可用工具目录。</p> : null}
          <div className={styles.toolGroups}>
            {TOOL_CATEGORIES.map((group) => {
              const items =
                available?.filter(
                  (one) => toolCatalogPresentation(one.id, one.name).category === group.id,
                ) ?? [];
              return items.length ? (
                <section key={group.id}>
                  <h3>{group.title}</h3>
                  <div className={styles.toolList}>
                    {items.map((one) => (
                      <div className={styles.listRow} key={one.id}>
                        <span>{toolCatalogPresentation(one.id, one.name).title}</span>
                        <Switch
                          aria-label={toolCatalogPresentation(one.id, one.name).title}
                          checked={(one.toolNames ?? [one.id]).every((id) => tools.includes(id))}
                          disabled={!one.available}
                          onChange={(enabled) =>
                            setTools((previous) =>
                              enabled
                                ? [...new Set([...previous, ...(one.toolNames ?? [one.id])])]
                                : previous.filter(
                                    (id) => !(one.toolNames ?? [one.id]).includes(id),
                                  ),
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                </section>
              ) : null;
            })}
          </div>
        </SettingsGroup>
      ) : null}
    </div>
  );
}
