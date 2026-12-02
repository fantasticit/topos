import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Alert, Empty, Select } from 'antd';
import { Button, Switch } from '@topos/ui/controls.js';
import { randomSurfaceId } from '@topos/plugin-ui-api';
import { ConnectorDetail } from './ConnectorDetail.js';
import { OwnedPopconfirm } from '@topos/ui/shared/ui/OwnedPopconfirm.js';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import type { Connection, ConnectorListing } from '../model/connector-types.js';
import { CONNECTION_HEALTH } from '../model/connector-center-state.js';
import styles from './connector-center.module.css';

const DELIVERY: Record<string, string> = {
  pending: '等待发送',
  sending: '正在发送',
  accepted: '平台已接受',
  uncertain: '发送结果不确定',
  failed: '发送失败',
  'waiting-user': '等待新消息',
  cancelled: '已取消',
  paused: '已暂停',
};
export function ConnectorManagement(props: {
  inline?: boolean | undefined;
  preferences?: ReactNode;
  connection: Connection;
  data: ConnectorListing;
  busy: boolean;
  operation?: string | undefined;
  error: string;
  onClose: () => void;
  onUpdate: (receive: boolean, send: boolean) => void;
  onRemove: () => void;
  onReauthorize: () => void;
  onTest: (bindingId: string, requestId: string) => void;
  onRetry: (id: string, confirmed?: boolean) => void;
}) {
  const [target, setTarget] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [resendingId, setResendingId] = useState<string>();
  const active = useWaitIndicator(props.busy);
  const one = props.connection;
  const bindings = props.data.bindings.filter((binding) => binding.connectionId === one.id);
  return (
    <ConnectorDetail inline={props.inline} title={one.name} onClose={props.onClose}>
      <div className={styles.setup}>
        {props.error === '' ? null : <Alert type="error" title={props.error} showIcon />}
        <p>
          {CONNECTION_HEALTH[one.health]} ·{' '}
          {props.data.workspaces.find((w) => w.id === one.workspaceId)?.name ?? '工作区不可用'}
        </p>
        <div className={styles.setting}>
          <div>
            <strong>接收任务</strong>
            <p>暂停后不再接受新任务，正在执行的任务继续运行。</p>
          </div>
          <Switch
            aria-label="接收任务"
            checked={one.receive}
            loading={active && props.operation === 'receive'}
            aria-busy={props.operation === 'receive'}
            disabled={props.busy}
            onChange={(receive) => props.onUpdate(receive, one.send)}
          />
        </div>
        <div className={styles.setting}>
          <div>
            <strong>发送消息</strong>
            <p>恢复发送后，历史未发送消息仍需逐条选择重试。</p>
          </div>
          <Switch
            aria-label="发送消息"
            checked={one.send}
            loading={active && props.operation === 'send'}
            aria-busy={props.operation === 'send'}
            disabled={props.busy}
            onChange={(send) => props.onUpdate(one.receive, send)}
          />
        </div>
        <div className={styles.toolbar}>
          <Button disabled={props.busy} onClick={props.onReauthorize}>
            重新授权与配置
          </Button>
          <OwnedPopconfirm
            classNames={{ root: styles.deleteConfirm ?? '' }}
            title="删除此连接？"
            description="删除连接后将停止接收任务并清除凭据，历史对话保留。"
            open={deleting}
            onOpenChange={(open) => {
              if (!props.busy) {
                setDeleting(open);
              }
            }}
            placement="bottomRight"
            autoAdjustOverflow
            okText="确认删除"
            cancelText="取消"
            okButtonProps={{
              danger: true,
              loading: active && props.operation === 'remove',
              disabled: props.busy,
            }}
            cancelButtonProps={{ disabled: props.busy }}
            onConfirm={props.onRemove}
            onCancel={() => setDeleting(false)}
          >
            <Button danger disabled={props.busy}>
              删除连接
            </Button>
          </OwnedPopconfirm>
        </div>
        {props.preferences}
        <h3>发送测试</h3>
        <p className={styles.note}>请先从允许的账号发来一条文字消息，再选择已建立的会话。</p>
        <div className={styles.toolbar}>
          <Select
            aria-label="测试收件会话"
            value={target}
            options={bindings.map((binding) => ({
              value: binding.id,
              label: `${binding.group ? '群' : '成员'} ${binding.conversation}`,
            }))}
            onChange={setTarget}
          />
          <WaitButton
            disabled={
              target === undefined || !one.send || (props.busy && props.operation !== 'test')
            }
            waiting={props.operation === 'test'}
            onClick={() => {
              if (target !== undefined) {
                props.onTest(target, randomSurfaceId());
              }
            }}
          >
            发送一条测试消息
          </WaitButton>
        </div>
        <h3>投递记录</h3>
        <p className={styles.note}>“平台已接受”不代表对方已读。结果不确定的消息不会自动重发。</p>
        <div className={styles.deliveries}>
          {props.data.deliveries
            .filter((d) => d.connectionId === one.id)
            .slice(-30)
            .reverse()
            .map((delivery) => (
              <div className={styles.delivery} key={delivery.id}>
                <div>
                  <span>{delivery.text.slice(0, 100)}</span>
                  <small>
                    {new Date(delivery.createdAt).toLocaleString()} · {DELIVERY[delivery.state]}
                  </small>
                  {delivery.state === 'waiting-user' ? (
                    <small>请先从微信向机器人发送一条新消息，再重试这条结果。</small>
                  ) : null}
                  {delivery.state === 'uncertain' ? (
                    <small>请先核对收件端；再次发送可能产生重复消息。</small>
                  ) : null}
                </div>
                {['failed', 'waiting-user', 'paused'].includes(delivery.state) ? (
                  <WaitButton
                    disabled={
                      !one.send || (props.busy && props.operation !== `delivery:${delivery.id}`)
                    }
                    waiting={props.operation === `delivery:${delivery.id}`}
                    onClick={() => props.onRetry(delivery.id)}
                  >
                    重试
                  </WaitButton>
                ) : null}
                {delivery.state === 'uncertain' ? (
                  <Button
                    disabled={!one.send || props.busy}
                    onClick={() => setResendingId(delivery.id)}
                  >
                    核对后重新发送
                  </Button>
                ) : null}
              </div>
            ))}
        </div>
        {props.data.deliveries.some((d) => d.connectionId === one.id) ? null : (
          <Empty description="暂无投递记录" />
        )}
      </div>
      {resendingId !== undefined &&
        props.data.deliveries.some(
          (delivery) => delivery.id === resendingId && delivery.state === 'uncertain',
        ) && (
          <Alert
            type="warning"
            title="请先核对收件端，继续发送可能产生重复消息。"
            action={
              <>
                <BackButton onClick={() => setResendingId(undefined)}>返回</BackButton>
                <WaitButton
                  disabled={props.busy && props.operation !== `delivery:${resendingId}`}
                  waiting={props.operation === `delivery:${resendingId}`}
                  onClick={() => props.onRetry(resendingId, true)}
                >
                  确认重新发送
                </WaitButton>
              </>
            }
          />
        )}
    </ConnectorDetail>
  );
}
