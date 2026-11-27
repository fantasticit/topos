import { useEffect, useState } from 'react';
import { Checkbox, Form, Input, Select, Spin } from 'antd';
import { EditorDialog } from '@topos/ui/v6.js';
import type { Companion, Conversation } from '../types.js';
import type { CompanionPort, Definition } from './port.js';

export function CreateDialog(props: {
  kind: string;
  port: CompanionPort;
  companions: Companion[];
  onClose: () => void;
  onCreated: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [definition, setDefinition] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const [definitions, setDefinitions] = useState<Definition[]>([]);
  const [models, setModels] = useState<{ value: string; label: string }[]>([]);
  const [model, setModel] = useState<string>();
  const [loading, setLoading] = useState(props.kind === 'create');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    if (props.kind !== 'create') {
      return;
    }
    void Promise.all([props.port.definitions(), props.port.models().catch(() => [])]).then(
      ([result, list]) => {
        if (current) {
          setDefinitions(result.items);
          setModels(list);
          setFailed(!result.available);
          setLoading(false);
        }
      },
      () => {
        if (current) {
          setFailed(true);
          setLoading(false);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [props.port, props.kind]);
  const valid =
    props.kind === 'create'
      ? Boolean(name.trim() && definition)
      : members.length >= 2 &&
        members.length <= 6 &&
        (props.kind === 'direct' ? members.length === 2 : Boolean(name.trim()));
  const submit = async () => {
    if (props.kind === 'create') {
      const one = await props.port.write<Companion>('companions.create', {
        name: name.trim(),
        definitionId: definition,
        ...(model ? { modelProfileId: model } : {}),
      });
      await props.onCreated(one.conversationId);
    } else {
      const one = await props.port.write<Conversation>('conversations.create', {
        name: name.trim(),
        kind: props.kind,
        participantIds: members,
      });
      await props.onCreated(one.id);
    }
  };
  return (
    <EditorDialog
      open
      title={
        ({ create: '新建伙伴', group: '新建群聊', direct: '伙伴间私聊' } as Record<string, string>)[
          props.kind
        ] ?? '伙伴'
      }
      onClose={props.onClose}
      onSubmit={submit}
      disabled={!valid || loading}
      submitLabel="创建"
    >
      {loading ? <Spin /> : null}
      <Form layout="vertical">
        {props.kind !== 'direct' ? (
          <Form.Item label="名称" required>
            <Input
              autoFocus
              aria-label="名称"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={64}
            />
          </Form.Item>
        ) : null}
        {props.kind === 'create' ? (
          <>
            <Form.Item label="角色定义" required>
              <Select
                aria-label="角色定义"
                value={definition || null}
                onChange={(value: string) => setDefinition(value)}
                options={definitions.map((one) => ({ value: one.id, label: one.name }))}
              />
            </Form.Item>
            {failed || (!loading && definitions.length === 0) ? (
              <p role="status">当前没有可用角色。请先在智能体目录创建角色，再重新打开。</p>
            ) : null}
            <Form.Item label="模型">
              <Select
                aria-label="模型"
                allowClear
                placeholder="工作区默认模型"
                value={model}
                onChange={setModel}
                options={models}
              />
            </Form.Item>
            <p>从角色定义创建独立副本，记录保存在当前工作区。</p>
          </>
        ) : (
          <Form.Item label="参与伙伴" required>
            <Checkbox.Group
              value={members}
              onChange={(values) => setMembers(values as string[])}
              options={props.companions
                .filter((one) => one.status === 'active')
                .map((one) => ({ value: one.id, label: one.name }))}
            />
            <p>
              {props.kind === 'direct'
                ? '选择两位伙伴，转交时需单次确认。'
                : '选择两至六位伙伴，每轮依次各回复一次。'}
            </p>
          </Form.Item>
        )}
      </Form>
    </EditorDialog>
  );
}
