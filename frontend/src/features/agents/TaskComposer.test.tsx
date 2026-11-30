import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { demoAgents } from '@/mocks/runtime-fixtures';
import { TaskComposer } from './TaskComposer';

describe('TaskComposer', () => {
  it('阻止未选择 Agent 或空消息的发送', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<TaskComposer agents={demoAgents} submitting={false} onSelect={vi.fn()} onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(screen.getByRole('alert')).toHaveTextContent('请选择一个可用 Agent');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('用选择的 ReAct Agent 发送结构化 command 并清空输入', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false} onSelect={onSelect} onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText('消息'), '生成行动建议');
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(onSubmit).toHaveBeenCalledWith('生成行动建议', 10);
    expect(screen.getByLabelText('消息')).toHaveValue('');
  });

  it('提交中按 Enter 不会重复发送', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting onSelect={vi.fn()} onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText('消息'), '再次发送{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('消息')).toHaveValue('再次发送');
  });

  it('运行中把发送按钮替换为停止入口，点击不弹确认且草稿保留', async () => {
    const user = userEvent.setup();
    const onCancelRun = vi.fn();
    const onSubmit = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onCancelRun={onCancelRun} onSelect={vi.fn()} onSubmit={onSubmit} />);

    expect(screen.queryByRole('button', { name: '发送消息' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('消息'), '停止前的草稿');
    await user.click(screen.getByRole('button', { name: '停止运行' }));
    expect(onCancelRun).toHaveBeenCalledWith('run-live');
    expect(screen.getByLabelText('消息')).toHaveValue('停止前的草稿');

    await user.type(screen.getByLabelText('消息'), '{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('正在停止时输入仍可编辑，2 秒后提示等待并允许再次点击', () => {
    vi.useFakeTimers();
    try {
      const onCancelRun = vi.fn();
      render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
        activeRunId="run-live" cancelling onCancelRun={onCancelRun} onSelect={vi.fn()} onSubmit={vi.fn()} />);

      expect(screen.getByRole('status')).toHaveTextContent('正在停止当前运行…');
      expect(screen.getByRole('button', { name: '正在停止运行' })).toBeDisabled();
      fireEvent.change(screen.getByLabelText('消息'), { target: { value: '停止中的草稿' } });
      expect(screen.getByLabelText('消息')).toHaveValue('停止中的草稿');

      act(() => { vi.advanceTimersByTime(2000); });
      expect(screen.getByRole('status')).toHaveTextContent('仍在等待服务端确认停止');
      const retry = screen.getByRole('button', { name: '重试停止运行' });
      expect(retry).toBeEnabled();
      fireEvent.click(retry);
      expect(onCancelRun).toHaveBeenCalledWith('run-live');
    } finally {
      vi.useRealTimers();
    }
  });

  it('draftKey 草稿写入本地存储、重新挂载后恢复，发送成功后清除', async () => {
    window.localStorage.removeItem('test:draft');
    try {
      const user = userEvent.setup();
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      const { unmount } = render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
        onSelect={vi.fn()} onSubmit={onSubmit} draftKey="test:draft" />);

      await user.type(screen.getByLabelText('消息'), '尚未发送的草稿');
      expect(window.localStorage.getItem('test:draft')).toBe('尚未发送的草稿');

      unmount();
      render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
        onSelect={vi.fn()} onSubmit={onSubmit} draftKey="test:draft" />);
      expect(screen.getByLabelText('消息')).toHaveValue('尚未发送的草稿');

      await user.click(screen.getByRole('button', { name: '发送消息' }));
      expect(onSubmit).toHaveBeenCalledWith('尚未发送的草稿', 10);
      expect(window.localStorage.getItem('test:draft')).toBeNull();
      expect(screen.getByLabelText('消息')).toHaveValue('');
    } finally {
      window.localStorage.removeItem('test:draft');
    }
  });

  it('发送失败时保留草稿，方便重试', async () => {
    window.localStorage.removeItem('test:draft-keep');
    try {
      const user = userEvent.setup();
      render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
        onSelect={vi.fn()} onSubmit={vi.fn().mockResolvedValue(false)} draftKey="test:draft-keep" />);

      await user.type(screen.getByLabelText('消息'), '失败也要留下');
      await user.click(screen.getByRole('button', { name: '发送消息' }));

      expect(screen.getByRole('alert')).toHaveTextContent('发送失败');
      expect(window.localStorage.getItem('test:draft-keep')).toBe('失败也要留下');
    } finally {
      window.localStorage.removeItem('test:draft-keep');
    }
  });

  it('使用自绘浮层切换 Agent，而不是依赖原生 select', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false} onSelect={onSelect} onSubmit={vi.fn()} />);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '研究分析 Agent' }));
    const menu = screen.getByRole('listbox', { name: '选择可用 Agent' });
    expect(within(menu).getByRole('option', { name: /研究分析 Agent/ })).toHaveAttribute('aria-selected', 'true');

    await user.click(within(menu).getByRole('option', { name: /课程运营 Agent/ }));
    expect(onSelect).toHaveBeenCalledWith('course-ops-agent');
  });
});
