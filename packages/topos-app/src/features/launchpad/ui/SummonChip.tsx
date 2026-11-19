import type { SummonRef } from '@topos/core/protocol';
import { Button } from '@topos/ui/controls.js';
import { useState } from 'react';

import { toneOfName } from '../../../shared/lib/agent-identity.js';
import { cx } from '../../../shared/lib/cx.js';
import { useDismiss } from '../../../shared/lib/use-dismiss.js';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import { AgentAvatar } from '../../../shared/ui/AgentAvatar.js';
import type { SummonPort } from '../application/use-summon.js';
import {
  cardAvatarOf,
  sameSummon,
  summonRefOfCard,
  summonLinesOf,
  type SummonCard,
} from '../model/summon-catalog.js';
import { SummonPicker } from './SummonPicker.js';
import styles from './summon.module.css';

/**
 * **这一段带着谁**：输入框下方那枚芯片。
 *
 * ## 为什么它必须在
 *
 * 召唤是一次会改变下一轮装配的状态变更（装谁的正文与随包扩展）。屏幕上说不出
 * 「我现在带着谁」的话，用户唯一能确认的办法是发一句话看它像不像那个人——而
 * "有时候像、有时候不像"正是这条链上最贵的那种模糊。
 *
 * ## 它住在工具条里「+」的右边，不塞进页脚那一排
 *
 * 与「+」同排是因为两者是一件事的两半：那个按钮是"去召唤"，这枚芯片是"现在带着谁"。
 * 分开摆在两行，用户要在两处各看一眼才知道这次运行是怎么配的。
 *
 * 但**不进页脚**：那两格（工作区、权限）是**常驻**的，回答的是「这次运行怎么装配的」；
 * 召唤是三态里只有一态才出现的东西。塞进去会让那一排的格数随会话变，而
 * `composer-entry-cells.test.tsx` 恰恰把「恰好两格」钉成了规格——那条规格是上一次
 * 有人往页脚加东西时留下的护栏，不该顺手拆掉。
 *
 * ## 目录里找不到它时仍然挂着
 *
 * 宿主报着「这一段带着 X」而目录里没有 X，说明这台机器上的包变了（卸了、改名了）。
 * 这时把芯片撤掉的话，屏幕会说「没召唤」，而运行时下一轮仍然会去装那一位——两边
 * 说的不是同一件事。挂着它，用户至少看得见那个标识、点得开、取消得掉。
 *
 * ## 后半句那个运行时名
 *
 * 会话绑到另一位发言者之后，这一枚要同时答「这是谁」与「它跑在哪」（
 * `openspec/changes/topos-summoned-external-composer` D2）。**给的是名字不是标识**：
 * 调用方在 `binding-identity.ts` 里把档案标识换成用户给那条运行时起的名字，查不到
 * 就不给这个入参——这一枚一个字都不许自己去编。**不给即后半句整个不出现**，
 * 内置运行方式那一档本来就没有"跑在哪"这一问。
 */
export function SummonChip(props: { summon: SummonPort; runtime?: string | undefined }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const close = (): void => {
    setOpen(false);
    setQuery('');
  };
  /*
   * **点外面就关掉**，与另外四个面板同一个 hook（`ComposerPermission` /
   * `ComposerPlus` / `ComposerWorkspace` / `ComposerModel`）。这一枚此前漏了，
   * 开着之后只能再点一次芯片才收得回去，而用户的第一反应永远是点别处。
   *
   * **必须在 `summoned === null` 那道早返回之前调**：hook 不许走条件路径。
   */
  const root = useDismiss(open, close);
  const summoned = props.summon.summoned;
  if (summoned === null) {
    return null;
  }
  const cards = [...props.summon.experts, ...props.summon.groups];
  const card = cards.find((one) => sameSummon(summonRefOfCard(one), summoned));
  return (
    <div className={styles.chipBar} data-summon-bar="true">
      {/* ref 挂在**包着按钮与面板的那一层**：只挂面板的话，点芯片本身会先被判成
          "点了外面"关掉、紧接着 click 又把它打开，切换就永远合不上。 */}
      <div className={styles.chipWrap} ref={root}>
        <Button
          type="text"
          htmlType="button"
          className={styles.chip ?? ''}
          data-summon-chip="true"
          data-summon-id={summoned.id}
          data-summon-kind={card?.kind}
          data-tone={toneOfName(summoned.id)}
          {...(props.runtime === undefined ? {} : { 'data-summon-runtime': props.runtime })}
          aria-expanded={open}
          onClick={() => {
            if (!open) {
              props.summon.onOpen?.();
            }
            setOpen(!open);
          }}
        >
          <AgentAvatar
            {...(card === undefined || cardAvatarOf(card) === undefined
              ? {}
              : { avatar: cardAvatarOf(card) })}
            icon={card?.kind === 'group' ? 'users-round' : 'bot'}
            size={13}
          />
          <span className={styles.chipLabel} data-summon-label="true">
            {labelOf(card, summoned)}
            {props.runtime === undefined ? null : (
              <span className={styles.chipRuntime}>{` · ${props.runtime}`}</span>
            )}
          </span>
        </Button>
        <DocumentOverlay anchor={root} open={open}>
          <div className={cx(styles.chipPanel)} data-summon-panel="true">
            <SummonPicker
              cards={cards}
              summoned={summoned}
              query={query}
              onQuery={setQuery}
              onPick={(ref) => {
                props.summon.onSummon?.(ref);
                close();
              }}
              {...(props.summon.onClear === undefined
                ? {}
                : {
                    onClear: () => {
                      props.summon.onClear?.();
                      close();
                    },
                  })}
            />
          </div>
        </DocumentOverlay>
      </div>
    </div>
  );
}

/**
 * 芯片上写什么。**目录里有就写卡片上那行大字**（`displayName`，缺席退到包 id），
 * 目录里没有就原样显示标识——认不出的原样显示，与 `agent-identity.ts` 同一条纪律。
 */
function labelOf(card: SummonCard | undefined, summoned: SummonRef): string {
  return card === undefined ? summoned.id : summonLinesOf(card).title;
}
