import { createPortal } from 'react-dom';
import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { Input, type InputRef } from 'antd';
import { Search as MagnifyingGlass } from '../../icons.js';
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
  const content = (
    <div className={styles.search} data-expanded={visible}>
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
            setExpanded(true);
            field.current?.focus();
          }}
        />
      )}
      <Input
        ref={field}
        id={id}
        hidden={!visible}
        aria-label={props.label}
        type="search"
        value={props.query}
        prefix={props.presentation === 'expandable' ? undefined : <MagnifyingGlass size={16} />}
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
          if (props.query !== '') {
            props.onQuery('');
          } else if (props.presentation === 'expandable') {
            setExpanded(false);
            trigger.current?.focus();
          }
        }}
      />
    </div>
  );
  return host === null ? content : createPortal(content, host);
}
