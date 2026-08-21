/**
 * 输入框页脚那一排里的团队一格。
 *
 * ## 为什么凭据在这里，而不是编辑器里的一枚芯片
 *
 * 带不带团队是**装配事实**——它决定这次运行装不装黑板、装不装编排权闸门、系统提示词
 * 里有没有团章，与"在哪个工作区""什么权限"完全同类，而与"我对模型说了什么"无关。
 * 做成 mention 会让它变成一段模型可看可不看的文本，而文本改变不了上面三样。
 *
 * 此前它只活在 `+` 号那一档里：菜单一关，屏幕上再没有任何东西说明这条会话带着团队。
 *
 * ## 没带团队时显示一个中性态，而不是整格消失
 *
 * 整格消失表达不出"没带"——用户分不清"这条会话没带团队"和"这个版本压根没有团队
 * 这回事"。而且消失之后就没有入口可点，换团队又得绕回 `+` 号。
 *
 * **真该整格不摆的只有一种**：宿主根本不支持选团队（没有 `onPick`）。那时摆一个点了
 * 没反应的入口比不摆更糟——与 `onUpload` 同一条规矩。这一判在调用方（`ComposerFooter`）。
 */
import { useState } from 'react';
import { Button } from 'antd';
import { ChevronDown, ChevronUp, UsersRound } from 'lucide-react';

import type { TeamChoice } from './ComposerPlus.js';
import { cx } from './cx.js';
import { useDismiss } from './use-dismiss.js';
import styles from './composer-menu.module.css';

const NONE_LABEL = '不带团队';

export function ComposerTeam(props: {
  teams: readonly TeamChoice[];
  /** 当下带着哪个。`null` = 不带。 */
  current: string | null;
  onPick: (name: string | null) => void;
  /** 打开这一格时重新取一次清单：模型可能刚刚 `team_create` 出一个新的。 */
  onOpen?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const root = useDismiss(open, () => {
    setOpen(false);
  });
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        htmlType="button"
        className={styles.pill ?? ''}
        data-team-pick="true"
        data-team-name={props.current ?? ''}
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            props.onOpen?.();
          }
        }}
      >
        <UsersRound size={14} />
        <span className={styles.label}>{props.current ?? NONE_LABEL}</span>
        <Chevron size={14} />
      </Button>
      {open ? (
        <div className={styles.panel} data-team-footer-menu="true">
          <div className={styles.list}>
            {[{ id: '', builtin: false }, ...props.teams].map((team) => (
              <Button
                key={team.id === '' ? '__none__' : team.id}
                type="text"
                htmlType="button"
                block
                className={cx(styles.row, (props.current ?? '') === team.id && styles.rowActive)}
                data-team-id={team.id}
                data-team-builtin={String(team.builtin)}
                data-team-current={String((props.current ?? '') === team.id)}
                onClick={() => {
                  // **空串在这里翻成 `null`**：「没选过」与「选了不带」是两种状态，
                  // 空串表达不出后者，而后者要压过环境变量里那个初始值。
                  props.onPick(team.id === '' ? null : team.id);
                  setOpen(false);
                }}
              >
                <span className={styles.copy}>
                  <span className={styles.name}>{team.id === '' ? NONE_LABEL : team.id}</span>
                  {team.builtin ? <span className={styles.summary}>包自带</span> : null}
                </span>
              </Button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
