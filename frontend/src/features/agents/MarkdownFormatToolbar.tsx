import { Bold, ChevronDown, Code, Heading2, Italic, List, ListOrdered, Type } from 'lucide-react';
import {
  Fragment, forwardRef, useImperativeHandle, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
} from 'react';
import { Button, IconButton } from '@/components/ui';
import type { MarkdownFormatKind } from './markdownFormat';

const ACTIONS: Array<{ kind: MarkdownFormatKind; label: string; Icon: typeof Bold }> = [
  { kind: 'bold', label: '加粗', Icon: Bold },
  { kind: 'italic', label: '斜体', Icon: Italic },
  { kind: 'code', label: '行内代码', Icon: Code },
  { kind: 'ul', label: '无序列表', Icon: List },
  { kind: 'ol', label: '有序列表', Icon: ListOrdered },
  { kind: 'heading', label: '标题（二级）', Icon: Heading2 },
];

export interface MarkdownFormatToolbarHandle {
  /** 键盘展开后把焦点送到第一个格式按钮。 */
  focusFirst(): void;
}

interface MarkdownFormatToolbarProps {
  id: string;
  open: boolean;
  disabled?: boolean;
  onFormat(kind: MarkdownFormatKind): void;
}

/**
 * B · 按需展开格式行：默认 hidden，展开后位于 textarea 与底部动作行之间。
 * 工具条内使用 roving tabindex，整条只有一个 Tab 停靠点。
 */
export const MarkdownFormatToolbar = forwardRef<MarkdownFormatToolbarHandle, MarkdownFormatToolbarProps>(
  function MarkdownFormatToolbar({ id, open, disabled = false, onFormat }, ref) {
    const [active, setActive] = useState(0);
    const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

    useImperativeHandle(ref, () => ({
      focusFirst() {
        setActive(0);
        buttonRefs.current[0]?.focus();
      },
    }), []);

    function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
      const last = ACTIONS.length - 1;
      let next: number | undefined;
      if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
      else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = last;
      if (next === undefined) return;
      event.preventDefault();
      setActive(next);
      buttonRefs.current[next]?.focus();
    }

    return <div id={id} className="wb-format-row" role="toolbar" aria-label="Markdown 格式"
      aria-orientation="horizontal" hidden={!open}>
      {ACTIONS.map(({ kind, label, Icon }, index) => <Fragment key={kind}>
        {index === 3 && <span className="wb-format-sep" aria-hidden="true" />}
        <IconButton
          ref={(element) => { buttonRefs.current[index] = element; }}
          size="sm"
          className="wb-format-button"
          label={label}
          tabIndex={index === active ? 0 : -1}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onFocus={() => setActive(index)}
          onKeyDown={(event) => handleKeyDown(event, index)}
          onClick={() => onFormat(kind)}>
          <Icon size={16} aria-hidden="true" />
        </IconButton>
      </Fragment>)}
    </div>;
  },
);

interface MarkdownFormatTriggerProps {
  open: boolean;
  controls: string;
  disabled?: boolean;
  onClick(event: ReactMouseEvent<HTMLButtonElement>): void;
}

/** 底部工具行最左侧的 disclosure 触发按钮；可见文字“格式”即可访问名称。 */
export const MarkdownFormatTrigger = forwardRef<HTMLButtonElement, MarkdownFormatTriggerProps>(
  function MarkdownFormatTrigger({ open, controls, disabled = false, onClick }, ref) {
    return <Button
      ref={ref}
      type="button"
      size="sm"
      variant="ghost"
      className="wb-format-trigger"
      aria-expanded={open}
      aria-controls={controls}
      title="Markdown 格式"
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      leadingIcon={<Type size={15} aria-hidden="true" />}
      trailingIcon={<ChevronDown className="wb-format-chevron" size={14} aria-hidden="true" />}>
      格式
    </Button>;
  },
);
