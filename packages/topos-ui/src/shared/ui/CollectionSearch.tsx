import { createPortal } from 'react-dom';
import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { Input, type InputRef } from 'antd';
import { Search as MagnifyingGlass, X } from '../../icons.js';
import { ActionButton } from './v6-controls.js';
import styles from './collection-shell.module.css';

/** 嵌套集合可把搜索投影到所在页面的页头，查询仍由集合拥有。 */
export const CollectionSearchHost = createContext<HTMLElement | null>(null);

/** 搜索状态属于当前集合；组合输入与上层退出操作分别认领 Esc。 */
export function CollectionSearch(props: {
  readonly label: string;
  readonly query: string;
  readonly onQuery: (value: string) => void;
  readonly presentation?: 'field' | 'expandable' | undefined;
}) {
  const host = useContext(CollectionSearchHost);
  const [expanded, setExpanded] = useState(false);
  const field = useRef<InputRef>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (expanded) {
      field.current?.focus();
    }
  }, [expanded]);
  const visible = props.presentation !== 'expandable' || expanded || props.query !== '';
  const close = () => {
    if (props.query !== '') {
      props.onQuery('');
    }
    setExpanded(false);
    trigger.current?.focus();
  };
  const content = (
    <div
      className={styles.search}
      data-expanded={visible}
      onBlur={(event) => {
        if (
          props.presentation === 'expandable' &&
          props.query === '' &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setExpanded(false);
        }
      }}
    >
      {props.presentation !== 'expandable' ? null : (
        <ActionButton
          ref={trigger}
          emphasis="icon"
          shape="circle"
          aria-label={props.label}
          aria-expanded={visible}
          aria-controls={id}
          icon={<MagnifyingGlass size={17} />}
          onClick={() => {
            if (visible) {
              close();
            } else {
              setExpanded(true);
            }
          }}
        />
      )}
      <div className={styles.searchField} hidden={!visible}>
        <Input
          ref={field}
          id={id}
          aria-label={props.label}
          placeholder={props.label}
          type="search"
          value={props.query}
          prefix={props.presentation === 'expandable' ? undefined : <MagnifyingGlass size={16} />}
          suffix={
            props.presentation === 'expandable' ? (
              <button
                type="button"
                className={styles.searchClose}
                aria-label={props.query ? '清除并关闭搜索' : '关闭搜索'}
                onClick={(event) => {
                  event.stopPropagation();
                  close();
                }}
              >
                <X size={14} />
              </button>
            ) : undefined
          }
          onChange={(event) => props.onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (
              props.presentation !== 'expandable' ||
              event.key !== 'Escape' ||
              event.nativeEvent.isComposing ||
              event.repeat
            ) {
              return;
            }
            event.stopPropagation();
            event.preventDefault();
            close();
          }}
        />
      </div>
    </div>
  );
  return host === null ? content : createPortal(content, host);
}
