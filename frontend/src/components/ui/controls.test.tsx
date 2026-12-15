import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { Input } from './Input';
import { Select } from './Select';
import { Textarea } from './Textarea';

describe('Button', () => {
  it('默认渲染为 button 并触发点击', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>保存更改</Button>);
    expect(screen.getByRole('button', { name: '保存更改' })).toHaveAttribute('type', 'button');
    await user.click(screen.getByRole('button', { name: '保存更改' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('loading 时 aria-busy、禁用且显示进行时文案', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button loading loadingLabel="正在保存…" onClick={onClick}>保存更改</Button>);
    const button = screen.getByRole('button', { name: /正在保存/ });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toBeDisabled();
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('禁用时不触发；键盘可聚焦并触发可用按钮', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(<Button disabled onClick={onClick}>删除会话</Button>);
    await user.tab();
    expect(screen.getByRole('button', { name: '删除会话' })).not.toHaveFocus();
    rerender(<Button variant="danger" onClick={onClick}>删除会话</Button>);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('IconButton', () => {
  it('用 aria-label 暴露动作并可点击', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<IconButton label="收起会话导航" onClick={onClick}><span aria-hidden="true">X</span></IconButton>);
    const button = screen.getByRole('button', { name: '收起会话导航' });
    expect(button).toHaveAttribute('title', '收起会话导航');
    await user.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('disabled 时不触发', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<IconButton label="刷新" disabled onClick={onClick}><span aria-hidden="true">R</span></IconButton>);
    await user.click(screen.getByRole('button', { name: '刷新' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('支持键盘 Space 触发并保留尺寸属性', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<IconButton label="打开更多" size="sm" variant="secondary" onClick={onClick}><span aria-hidden="true">+</span></IconButton>);
    await user.tab();
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: '打开更多' })).toHaveAttribute('data-size', 'sm');
  });
});

describe('Input', () => {
  it('label 关联输入并回传值', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Input label="邮箱" value="" onChange={onChange} />);
    const input = screen.getByLabelText('邮箱');
    await user.type(input, 'a');
    expect(onChange).toHaveBeenCalled();
  });

  it('错误时 aria-invalid 并关联错误文案', () => {
    render(<Input label="邮箱" value="bad" error="邮箱缺少 @，请补全后重试。" onChange={() => {}} />);
    const input = screen.getByLabelText('邮箱');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('邮箱缺少 @，请补全后重试。');
    expect(screen.getByRole('alert')).toHaveTextContent('邮箱缺少 @，请补全后重试。');
  });

  it('search 变体支持按钮与 Esc 清除', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(<Input label="搜索会话" hideLabel variant="search" clearable clearLabel="清除会话搜索" value="预算" onChange={() => {}} onClear={onClear} />);
    const input = screen.getByRole('searchbox', { name: '搜索会话' });
    await user.click(screen.getByRole('button', { name: '清除会话搜索' }));
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClear).toHaveBeenCalledTimes(2);
  });
});

describe('Textarea', () => {
  it('label 关联并保留换行输入', () => {
    const onChange = vi.fn();
    render(<Textarea label="回答" value="" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('回答'), { target: { value: '第一行\n第二行' } });
    expect(onChange).toHaveBeenCalled();
  });

  it('错误时 aria-invalid 且描述包含帮助与错误', () => {
    render(<Textarea label="任务" value="" help="最多 2000 字。" error="任务不能为空。" onChange={() => {}} />);
    const textarea = screen.getByLabelText('任务');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(textarea).toHaveAccessibleDescription('最多 2000 字。 任务不能为空。');
  });

  it('显示字数并在禁用时不可输入', () => {
    render(<Textarea label="备注" value="abc" maxLength={10} showCount disabled onChange={() => {}} />);
    expect(screen.getByText('3 / 10')).toBeInTheDocument();
    expect(screen.getByLabelText('备注')).toBeDisabled();
  });
});

describe('Select', () => {
  function Harness() {
    const [value, setValue] = useState<string>();
    return <Select label="选择 Agent" options={[{ value: 'a', label: '写作 Agent' }, { value: 'b', label: '分析 Agent' }]}
      value={value} onChange={setValue} />;
  }

  it('点击打开列表并选择选项', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: '选择 Agent' });
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('option', { name: '写作 Agent' }));
    expect(screen.getByRole('combobox', { name: '选择 Agent' })).toHaveTextContent('写作 Agent');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('键盘打开、移动、Enter 选择、Esc 关闭', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: '选择 Agent' });
    trigger.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(screen.getByRole('combobox', { name: '选择 Agent' })).toHaveTextContent('分析 Agent');
    await user.keyboard('{ArrowDown}{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('禁用时不能打开', async () => {
    const user = userEvent.setup();
    render(<Select label="选择 Agent" disabled options={[]} onChange={() => {}} />);
    const trigger = screen.getByRole('combobox', { name: '选择 Agent' });
    await user.click(trigger);
    expect(trigger).toBeDisabled();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
