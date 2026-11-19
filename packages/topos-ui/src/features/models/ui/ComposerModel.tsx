import { Button } from '../../../illustrated/controls.js';
import { CaretDown, Check, Pencil } from '@phosphor-icons/react';
import { useState } from 'react';

import { type ListedModel } from '../../../platform/host/contracts/model-listings.js';
import styles from '../../../shared/ui/composer-menu.module.css';
import { cx } from '../../../shared/lib/cx.js';
import { useDismiss } from '../../../shared/lib/use-dismiss.js';
import { DocumentOverlay } from '../../../shared/ui/DocumentOverlay.js';
import { composerCapabilityLabel } from '../model/model-capability.js';
import { compatibleChatModels } from '../model/model-compatibility.js';

/**
 * 面板往哪个方向开、贴哪一边。
 *
 * **"我在页面的哪个位置"是调用方的知识**，不是这个组件的。输入框工具条在屏幕底部、
 * 控件靠右，向上开、右对齐是对的；同一个组件摆进一张表单的左上区域，这两条就把面板
 * 甩到了容器外面（实测：面板左沿 74px，压在侧栏上，只剩 82px 露在正文区里）。
 *
 * 缺省是 `'up-end'`，即输入框工具条今天的行为——不传这个参数的调用点一个像素都不变。
 */
export type ComposerModelPlacement = 'up-end' | 'up-start' | 'down-start';

function channelGroups(models: readonly ListedModel[]) {
  const groups = new Map<string, ListedModel[]>();
  for (const model of models) {
    groups.set(model.channelId, [...(groups.get(model.channelId) ?? []), model]);
  }
  return [...groups].map(([channelId, entries]) => ({
    channelId,
    label: entries[0]?.channelDisplayName ?? '',
    entries,
  }));
}

export function ComposerModel(props: {
  models: readonly ListedModel[];
  currentModelId: string | null;
  placement?: ComposerModelPlacement | undefined;
  /**
   * 这一侧真正剩下的高度（像素）。**不给即用面板自带的 `min(360px, 50vh)`。**
   *
   * 与 `placement` 同一条理由，而且是同一次量测的另一半：「我在页面的哪个位置」是调用方
   * 的知识。插件编辑页那三个菜单都调了 `useMenuFloat()`，扩展能力与专家两个把量出来的
   * `maxHeight` 收进了面板，**这一格此前只用了 `side`，量出来的高度被扔掉**——于是
   * 1366×768 / 1280×720 的笔记本上（正文滚动区约 620px，按钮滚到中段时任一侧只剩约
   * 290px）面板要 360px，被裁掉的正是底部那颗「配置自定义模型」。开发者的大屏上
   * （852px 可用）塞得进，所以看不出来。
   *
   * 缺省仍是不传——输入框工具条那两个调用点一个像素都不变。
   */
  maxHeight?: number | undefined;
  /**
   * 一个都没选中时按钮上写什么。**不给即什么都不写**。
   *
   * 输入框工具条那一侧永远有一个当前模型，因此这一格在那里从来不会空；而插件
   * 编辑页的缺省就是「不指定，交给宿主用它的默认档案」——空着的后果是工具行上挂着
   * 一颗只有箭头的钮，用户认不出它是什么。缺省仍是不传，主界面一个像素都不变。
   */
  placeholder?: string | undefined;
  onSelect: (profileId: string) => void;
  onConfigure: () => void;
}) {
  const placement: ComposerModelPlacement = props.placement ?? 'up-end';
  const models = compatibleChatModels(props.models);
  const groups = channelGroups(models);
  const [open, setOpen] = useState(false);
  const root = useDismiss(open, () => {
    setOpen(false);
  });
  // 待分类的迁移模型不能再次选择，但它若已是默认值，标题仍必须如实显示。
  const current = props.models.find((model) => model.id === props.currentModelId);
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        className={styles.pill ?? ''}
        data-composer-model="true"
        title={current?.displayName}
        data-model-id={current?.id ?? ''}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <span className={styles.label}>{current?.displayName ?? props.placeholder ?? ''}</span>
        <CaretDown size={14} />
      </Button>
      <DocumentOverlay anchor={root} open={open}>
        <div
          className={cx(
            styles.panel,
            styles.modelPanel,
            placement === 'up-end' && styles.fromEnd,
            placement === 'down-start' && styles.fromBelow,
          )}
          data-model-menu="true"
          /*
           * **量出来的那个数直接写成内联 `max-height`。** 不与自带那个 `min(360px, 50vh)`
           * 取小：那个上限想说的本来就是"别把整屏吃掉"，而"这一侧真正剩多少"是同一件事
           * 更准的说法；两个同时生效只会让它在小屏上仍旧被裁。面板内部那张列表本来就滚
           * （`.list` 是 `overflow: auto`），收窄不会丢掉底下那颗出口。
           */
          {...(props.maxHeight === undefined ? {} : { style: { maxHeight: props.maxHeight } })}
        >
          <div className={styles.list}>
            {groups.map((group) => (
              <div key={group.channelId} data-model-channel-group={group.channelId}>
                <div className={styles.sectionLabel}>{group.label}</div>
                {group.entries.map((model) => {
                  const selected = model.id === props.currentModelId;
                  return (
                    <Button
                      key={model.id}
                      type="text"
                      block
                      className={cx(styles.row, selected && styles.rowActive)}
                      data-model-option={model.id}
                      data-model-current={String(selected)}
                      onClick={() => {
                        props.onSelect(model.id);
                        setOpen(false);
                      }}
                    >
                      <span className={styles.name}>{model.displayName}</span>
                      <span className={styles.capability} data-model-capability={model.id}>
                        {composerCapabilityLabel(model)}
                      </span>
                      {selected ? <Check size={14} className={styles.trail ?? ''} /> : null}
                    </Button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className={styles.actions}>
            <Button
              type="text"
              block
              className={styles.row ?? ''}
              data-model-configure="true"
              onClick={() => {
                setOpen(false);
                props.onConfigure();
              }}
            >
              <Pencil size={14} />
              <span>配置自定义模型</span>
            </Button>
          </div>
        </div>
      </DocumentOverlay>
    </div>
  );
}
