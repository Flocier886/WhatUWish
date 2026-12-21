import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoAgents } from '@/mocks/runtime-fixtures';
import { AppError } from '@/gateways/app-error';
import type { InjectRunResult } from '@/gateways/RuntimeEventApiDataSource';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import { consumeComposerFocusRequest, requestComposerFocus } from '@/features/conversation/user-input';
import { TaskComposer } from './TaskComposer';

vi.mock('@/gateways/ConversationFileApi', () => ({
  conversationFileApi: {
    upload: vi.fn(), list: vi.fn(), metadata: vi.fn(), remove: vi.fn(), content: vi.fn(),
  },
}));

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
    expect(onSubmit).toHaveBeenCalledWith('生成行动建议');
    expect(onSubmit.mock.calls[0]).toHaveLength(1);
    expect(screen.getByLabelText('消息')).toHaveValue('');
  });

  it('S2b：工具行显示实测上下文占用，未配置窗口时仍显示已用 token', () => {
    const { rerender } = render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} contextUsage={{
        promptTokens: 750, completionTokens: null, maxTokens: 1000, used: 750, source: 'measured', cacheStatus: 'REPORTED',
      }} />);
    expect(screen.getByTestId('context-ring')).toHaveTextContent('75%');
    rerender(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} contextUsage={{
        promptTokens: 6400, completionTokens: null, maxTokens: null, used: 6400, source: 'measured', cacheStatus: 'NOT_SUPPORTED',
      }} />);
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveTextContent('6.4k tokens');
    expect(ring.textContent).not.toContain('%');
  });

  it('S2b：REPORTED 且 cachedPromptTokens=0 时显示 0 tokens，不退化成“已上报”', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} cachedPromptTokens={0} contextUsage={{
        promptTokens: 23918, completionTokens: 5, maxTokens: null, used: 23918, source: 'measured', cacheStatus: 'REPORTED',
      }} />);
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveTextContent('23.9k tokens');
    expect(ring).toHaveTextContent('缓存：0 tokens');
    expect(ring.getAttribute('aria-label')).toContain('缓存：0 tokens');
  });

  it('P3：终态上下文不再显示“等待汇总/等待用量”', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} cachedPromptTokens={null} contextSettled contextUsage={{
        promptTokens: 23918, completionTokens: 5, maxTokens: null, used: 23918, source: 'measured', cacheStatus: 'REPORTED',
      }} />);
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveTextContent('23.9k tokens');
    expect(ring).not.toHaveTextContent('等待汇总');
  });

  it('T-178：上下文用量在动作行、发送按钮左侧，不在左侧工具行', () => {
    const { container } = render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} contextUsage={{
        promptTokens: 750, completionTokens: null, maxTokens: 1000, used: 750, source: 'measured', cacheStatus: 'REPORTED',
      }} />);
    const ring = screen.getByTestId('context-ring');
    const actions = container.querySelector<HTMLElement>('.wb-composer-actions');
    const tools = container.querySelector<HTMLElement>('.wb-composer-tools');
    const send = screen.getByRole('button', { name: '发送消息' });
    expect(actions).not.toBeNull();
    expect(tools).not.toBeNull();
    expect(actions!.contains(ring)).toBe(true);
    expect(tools!.contains(ring)).toBe(false);
    // chip 位于发送按钮之前，紧邻主动作。
    expect(ring.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('T-178：停止态上下文 chip 仍在动作行、停止按钮左侧，停止回调不变', async () => {
    const user = userEvent.setup();
    const onCancelRun = vi.fn();
    const { container } = render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-context" onCancelRun={onCancelRun} onSelect={vi.fn()} onSubmit={vi.fn()} contextUsage={{
        promptTokens: 6400, completionTokens: null, maxTokens: null, used: 6400, source: 'measured', cacheStatus: 'NOT_SUPPORTED',
      }} />);
    const ring = screen.getByTestId('context-ring');
    const actions = container.querySelector<HTMLElement>('.wb-composer-actions');
    const stop = screen.getByRole('button', { name: '停止运行' });
    expect(actions!.contains(ring)).toBe(true);
    expect(ring.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(stop);
    expect(onCancelRun).toHaveBeenCalledWith('run-context');
  });

  it('普通用户界面不再出现“最大步数 / 运行设置”', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false} onSelect={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.queryByRole('button', { name: '运行设置' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('最大步数')).not.toBeInTheDocument();
    expect(screen.queryByText('最大步数')).not.toBeInTheDocument();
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
      expect(onSubmit).toHaveBeenCalledWith('尚未发送的草稿');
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

  it('409 已有运行中的任务时显示安全文案并可打开该任务', async () => {
    const user = userEvent.setup();
    const onOpenRunningRun = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue({
      ok: false,
      sessionId: 'session-1',
      conflict: { activeRunId: 'run-active', activeSessionId: 'session-1' },
    });
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} onOpenRunningRun={onOpenRunningRun} />);

    await user.type(screen.getByLabelText('消息'), '不要丢的草稿');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText('当前会话已有运行中的任务，请等待完成或先停止')).toBeInTheDocument();
    expect(screen.queryByText('发送失败，消息和附件已保留，请重试。')).not.toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toHaveValue('不要丢的草稿');

    await user.click(screen.getByRole('button', { name: '打开正在运行的任务' }));
    expect(onOpenRunningRun).toHaveBeenCalledWith('/c/session-1?run=run-active&panel=process');
  });

  it('409 缺少 details 时不显示打开按钮，保持通用发送失败', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue({ ok: false, sessionId: 'session-1' });
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} onOpenRunningRun={vi.fn()} />);

    await user.type(screen.getByLabelText('消息'), '普通失败');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText('发送失败，消息和附件已保留，请重试。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开正在运行的任务' })).not.toBeInTheDocument();
    expect(screen.queryByText('当前会话已有运行中的任务，请等待完成或先停止')).not.toBeInTheDocument();
  });

  it('使用自绘浮层切换 Agent，而不是依赖原生 select', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false} onSelect={onSelect} onSubmit={vi.fn()} />);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '研究分析 Agent' }));
    const menu = screen.getByRole('menu', { name: '选择可用 Agent' });
    expect(within(menu).getByRole('menuitem', { name: /研究分析 Agent/ })).toHaveAttribute('aria-current', 'true');

    await user.click(within(menu).getByRole('menuitem', { name: /课程运营 Agent/ }));
    expect(onSelect).toHaveBeenCalledWith('course-ops-agent');
  });

  it('T-229：Agent picker Esc 关闭并归还焦点，键盘选中后焦点回 trigger', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false} onSelect={onSelect} onSubmit={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: '研究分析 Agent' });
    trigger.focus();

    await user.keyboard('{Enter}');
    expect(screen.getByRole('menu', { name: '选择可用 Agent' })).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: '选择可用 Agent' })).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    await user.keyboard('{Enter}');
    await user.keyboard('{Tab}');
    const firstOption = screen.getAllByRole('menuitem')[0];
    expect(firstOption).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('research-react-agent');
    expect(screen.queryByRole('menu', { name: '选择可用 Agent' })).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('T-229：更多操作面板 Esc 关闭并把焦点归还触发按钮', async () => {
    const user = userEvent.setup();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false} onSelect={vi.fn()} onSubmit={vi.fn()} />);
    const more = screen.getByRole('button', { name: '更多操作' });
    await user.click(more);
    const panel = screen.getByRole('menu', { name: '更多操作' });
    expect(panel).toBeInTheDocument();
    expect(more).toHaveAttribute('aria-expanded', 'true');

    within(panel).getByRole('menuitem', { name: '会话文件' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: '更多操作' })).not.toBeInTheDocument();
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(more).toHaveFocus();

    // 外部点击关闭保持不变
    await user.click(more);
    expect(screen.getByRole('menu', { name: '更多操作' })).toBeInTheDocument();
    await user.click(screen.getByLabelText('消息'));
    expect(screen.queryByRole('menu', { name: '更多操作' })).not.toBeInTheDocument();
  });

  it('T-228：DropdownMenu Agent/工具菜单支持方向键/Home/End 与 aria-haspopup=menu', async () => {
    const user = userEvent.setup();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false} onSelect={vi.fn()} onSubmit={vi.fn()} />);

    const agentTrigger = screen.getByRole('button', { name: '研究分析 Agent' });
    expect(agentTrigger).toHaveAttribute('aria-haspopup', 'menu');
    await user.click(agentTrigger);
    const agentMenu = screen.getByRole('menu', { name: '选择可用 Agent' });
    expect(agentTrigger).toHaveAttribute('aria-controls', agentMenu.id);
    const agentItems = within(agentMenu).getAllByRole('menuitem');
    agentItems[0].focus();
    await user.keyboard('{ArrowDown}');
    expect(agentItems[1]).toHaveFocus();
    await user.keyboard('{End}');
    expect(agentItems[agentItems.length - 1]).toHaveFocus();
    await user.keyboard('{Home}');
    expect(agentItems[0]).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(agentItems[agentItems.length - 1]).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(agentTrigger).toHaveFocus();

    const more = screen.getByRole('button', { name: '更多操作' });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    await user.click(more);
    const toolsMenu = screen.getByRole('menu', { name: '更多操作' });
    expect(toolsMenu).toBeInTheDocument();
    // 浏览器等现有原生控件保留在面板内、role=menu 外，避免 menu 下出现非法 button 子项。
    expect(within(toolsMenu).queryByRole('button', { name: /Agent 浏览器/ })).not.toBeInTheDocument();
    expect(toolsMenu.closest('.wb-tools-panel')).not.toBeNull();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '附件' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('button', { name: /Agent 浏览器/ })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('menuitem', { name: '附件' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(more).toHaveFocus();
  });

  it('T-237：文件预览 Esc 只关模态，不关闭背景会话文件面板且焦点回预览触发点', async () => {
    const user = userEvent.setup();
    vi.mocked(conversationFileApi.list).mockResolvedValue([fileView('file-1', '报告.txt', 'session-1')]);
    const { container } = render(<div id="root"><TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      sessionId="session-1" onSelect={vi.fn()} onSubmit={vi.fn()} /></div>);
    const root = container.querySelector<HTMLElement>('#root')!;

    await user.click(screen.getByRole('button', { name: '更多操作' }));
    await user.click(screen.getByRole('menuitem', { name: '会话文件' }));
    const previewTrigger = await screen.findByRole('button', { name: '查看 报告.txt' });
    expect(root.querySelector('.wb-composer-files-panel')).not.toBeNull();

    await user.click(previewTrigger);
    expect(await screen.findByRole('dialog', { name: '报告.txt' })).toBeInTheDocument();
    expect(root).toHaveAttribute('inert');
    expect(root).toHaveAttribute('aria-hidden', 'true');

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(root.querySelector('.wb-composer-files-panel')).not.toBeNull();
    expect(root).not.toHaveAttribute('inert');
    expect(root).not.toHaveAttribute('aria-hidden');
    await waitFor(() => expect(previewTrigger).toHaveFocus());
  });
});

function fileView(fileId: string, name: string, sessionId: string): ConversationFile {
  return {
    fileId, sessionId, name, mimeType: 'text/plain', size: 3, status: 'READY',
    createdAt: '2026-12-01T00:00:00Z', downloadSupported: true,
  };
}

function chooseFile(name = 'notes.txt') {
  fireEvent.change(screen.getByLabelText('选择附件'), {
    target: { files: [new File(['abc'], name, { type: 'text/plain' })] },
  });
}

describe('TaskComposer 空会话附件（KI-UX-003）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(conversationFileApi.list).mockResolvedValue([]);
  });

  it('空会话点击附件直接打开选择器，选择后进入待发送且不创建会话', async () => {
    const user = userEvent.setup();
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const onEnsureSession = vi.fn().mockResolvedValue('session-new');
    try {
      render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
        onSelect={vi.fn()} onSubmit={vi.fn()} onEnsureSession={onEnsureSession} />);

      await user.click(screen.getByRole('button', { name: '更多操作' }));
      await user.click(screen.getByRole('menuitem', { name: '附件' }));
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/没有上传凭据/)).not.toBeInTheDocument();

      chooseFile();
      expect(await screen.findByText('待发送')).toBeInTheDocument();
      expect(screen.getByText('notes.txt')).toBeInTheDocument();
      expect(screen.getByText('附件将在发送时上传，刷新页面会丢失。')).toBeInTheDocument();
      expect(conversationFileApi.upload).not.toHaveBeenCalled();
      expect(onEnsureSession).not.toHaveBeenCalled();
    } finally {
      clickSpy.mockRestore();
    }
  });

  it('首次发送按“建会话 → 上传 → 启动 Run”执行并携带新会话 fileId', async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    const onEnsureSession = vi.fn(async () => { order.push('ensure'); return 'session-new'; });
    vi.mocked(conversationFileApi.upload).mockImplementation(async (sessionId, file, onProgress) => {
      order.push(`upload:${sessionId}`);
      onProgress(100);
      return fileView('file-1', file.name, sessionId);
    });
    const onSubmit = vi.fn(async (_task: string, _fileIds?: string[], sessionIdOverride?: string) => {
      order.push(`submit:${sessionIdOverride ?? ''}`);
      return true;
    });
    const onSendPending = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} onEnsureSession={onEnsureSession} onSendPending={onSendPending} />);

    await user.type(screen.getByLabelText('消息'), '带附件的新任务');
    chooseFile();
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(order).toEqual(['ensure', 'upload:session-new', 'submit:session-new']);
    expect(onSubmit).toHaveBeenCalledWith('带附件的新任务', ['file-1'], 'session-new');
    // pending 阶段只按真实步骤推进，附件状态同样来自真实队列。
    expect(onSendPending.mock.calls.map((call) => call[1])).toEqual([
      'preparing-session', 'uploading-attachments', 'starting-agent',
    ]);
    expect(onSendPending.mock.calls[0][2]).toEqual([{ name: 'notes.txt', status: '待发送' }]);
    expect(onSendPending.mock.calls[1][2]).toEqual([{ name: 'notes.txt', status: '上传中' }]);
    expect(onSendPending).toHaveBeenLastCalledWith('带附件的新任务', 'starting-agent', [{ name: 'notes.txt', status: '已就绪' }]);
  });

  it('上传失败不启动 Run，保留草稿与附件，重试成功后复用已建会话', async () => {
    const user = userEvent.setup();
    const onEnsureSession = vi.fn().mockResolvedValue('session-new');
    vi.mocked(conversationFileApi.upload)
      .mockRejectedValueOnce(new Error('上传连接失败，请重试。'))
      .mockImplementation(async (sessionId, file) => fileView('file-1', file.name, sessionId));
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} onEnsureSession={onEnsureSession} />);

    await user.type(screen.getByLabelText('消息'), '带附件的新任务');
    chooseFile();
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText('附件上传失败，消息和附件已保留，请重试。')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('notes.txt')).toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toHaveValue('带附件的新任务');
    const sendButton = screen.getByRole('button', { name: '发送消息' });
    expect(sendButton).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '重试 notes.txt' }));
    expect(await screen.findByText('已就绪')).toBeInTheDocument();
    expect(sendButton).toBeEnabled();

    await user.click(sendButton);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('带附件的新任务', ['file-1'], 'session-new'));
    expect(onEnsureSession).toHaveBeenCalledTimes(1);
  });

  it('已有会话仍立即上传，发送时不传 sessionIdOverride', async () => {
    const user = userEvent.setup();
    const onEnsureSession = vi.fn();
    vi.mocked(conversationFileApi.upload).mockImplementation(async (sessionId, file) => fileView('file-9', file.name, sessionId));
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" sessionId="session-x" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} onEnsureSession={onEnsureSession} />);

    await user.type(screen.getByLabelText('消息'), '已有会话任务');
    chooseFile();
    await waitFor(() => expect(conversationFileApi.upload).toHaveBeenCalledWith('session-x', expect.any(File), expect.any(Function)));
    expect(await screen.findByText('已就绪')).toBeInTheDocument();
    // 已有会话不在本地暂存，不显示“发送时上传”提示。
    expect(screen.queryByText('附件将在发送时上传，刷新页面会丢失。')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('已有会话任务', ['file-9']));
    expect(onEnsureSession).not.toHaveBeenCalled();
  });
});

/** 文件内容只为占位；size 用 defineProperty 模拟，避免真的分配 32 MB。 */
function fileOfSize(name: string, size: number, content = 'abc'): File {
  const file = new File([content], name, { type: 'text/plain' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function dragData(files: File[] = [], types: string[] = ['Files']) {
  return {
    files,
    types,
    items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
  };
}

function selectFiles(files: File[]) {
  fireEvent.change(screen.getByLabelText('选择附件'), { target: { files } });
}

describe('TaskComposer 附件队列（拖拽 / 粘贴 / 校验 / 字数）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(conversationFileApi.list).mockResolvedValue([]);
  });

  it('选择两个文件产生两个队列项，空会话仍只登记待发送', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);

    selectFiles([new File(['a'], 'a.txt', { type: 'text/plain' }), new File(['b'], 'b.txt', { type: 'text/plain' })]);

    expect(screen.getByText('a.txt')).toBeInTheDocument();
    expect(screen.getByText('b.txt')).toBeInTheDocument();
    expect(screen.getAllByText('待发送')).toHaveLength(2);
    expect(conversationFileApi.upload).not.toHaveBeenCalled();
  });

  it('拖入两个文件显示投放层，拖拽中不闪烁，放下后入队且投放层消失', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);
    const textarea = screen.getByLabelText('消息');
    const more = screen.getByRole('button', { name: '更多操作' });
    const files = [new File(['a'], 'drop-a.txt', { type: 'text/plain' }), new File(['b'], 'drop-b.txt', { type: 'text/plain' })];

    fireEvent.dragEnter(textarea, { dataTransfer: dragData(files) });
    expect(screen.getByText('松开以上传文件')).toBeInTheDocument();
    fireEvent.dragOver(textarea, { dataTransfer: dragData(files) });
    expect(screen.getByText('松开以上传文件')).toBeInTheDocument();

    // 在子元素之间移动：dragenter 子元素后 dragleave 原元素，投放层不能闪烁消失。
    fireEvent.dragEnter(more, { dataTransfer: dragData(files) });
    fireEvent.dragLeave(textarea, { dataTransfer: dragData(files) });
    expect(screen.getByText('松开以上传文件')).toBeInTheDocument();

    fireEvent.drop(more, { dataTransfer: dragData(files) });
    expect(screen.queryByText('松开以上传文件')).not.toBeInTheDocument();
    expect(screen.getByText('drop-a.txt')).toBeInTheDocument();
    expect(screen.getByText('drop-b.txt')).toBeInTheDocument();
    expect(screen.getAllByText('待发送')).toHaveLength(2);
  });

  it('非文件拖拽不显示投放层也不入队，默认行为放行', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);
    const textarea = screen.getByLabelText('消息');

    fireEvent.dragEnter(textarea, { dataTransfer: dragData([], ['text/plain']) });
    fireEvent.dragOver(textarea, { dataTransfer: dragData([], ['text/plain']) });
    expect(screen.queryByText('松开以上传文件')).not.toBeInTheDocument();

    const notPrevented = fireEvent.drop(textarea, { dataTransfer: dragData([], ['text/plain']) });
    expect(notPrevented).toBe(true);
    expect(screen.queryByText('待发送')).not.toBeInTheDocument();
  });

  it('粘贴文件入队且不阻止默认；纯文本粘贴完全放行', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);
    const textarea = screen.getByLabelText('消息');

    const filePaste = fireEvent.paste(textarea, {
      clipboardData: { files: [new File(['png'], 'shot.png', { type: 'image/png' })], types: ['Files'] },
    });
    expect(filePaste).toBe(true);
    expect(screen.getByText('shot.png')).toBeInTheDocument();
    expect(screen.getByText('待发送')).toBeInTheDocument();

    const textPaste = fireEvent.paste(textarea, {
      clipboardData: { files: [], types: ['text/plain'], getData: () => '纯文本' },
    });
    expect(textPaste).toBe(true);
    expect(screen.getAllByText('待发送')).toHaveLength(1);
    expect(screen.queryByText('纯文本')).not.toBeInTheDocument();
  });

  it('逐文件校验：超限与空文件显示错误且只有有效文件上传', async () => {
    vi.mocked(conversationFileApi.upload).mockImplementation(async (sessionId, file) =>
      fileView(`file-${file.name}`, file.name, sessionId));
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" sessionId="session-x" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);

    selectFiles([
      fileOfSize('big.bin', 32 * 1024 * 1024 + 1),
      fileOfSize('empty.txt', 0, ''),
      new File(['ok'], 'ok.txt', { type: 'text/plain' }),
    ]);

    expect(await screen.findByText('文件超过 32 MB')).toBeInTheDocument();
    expect(screen.getByText('不能上传空文件')).toBeInTheDocument();
    await waitFor(() => expect(conversationFileApi.upload).toHaveBeenCalledTimes(1));
    expect(vi.mocked(conversationFileApi.upload).mock.calls[0][1].name).toBe('ok.txt');
    // 校验失败项保留在队列中，但不提供没有意义的重试入口。
    expect(screen.getByText('big.bin')).toBeInTheDocument();
    expect(screen.getByText('empty.txt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重试 big.bin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重试 empty.txt' })).not.toBeInTheDocument();
  });

  it('附件可移除，移除后空会话回到无附件状态', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);
    selectFiles([new File(['abc'], 'remove-me.txt', { type: 'text/plain' })]);
    expect(screen.getByText('remove-me.txt')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '移除本轮附件 remove-me.txt' }));

    expect(screen.queryByText('remove-me.txt')).not.toBeInTheDocument();
    expect(screen.queryByText('附件将在发送时上传，刷新页面会丢失。')).not.toBeInTheDocument();
  });

  it('输入上限 8000：7200 才显示计数，超过 8000 不再增长', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);
    const textarea = screen.getByLabelText('消息') as HTMLTextAreaElement;
    expect(textarea).toHaveAttribute('maxLength', '8000');

    fireEvent.change(textarea, { target: { value: 'a'.repeat(7199) } });
    expect(screen.queryByText(/\/ 8000$/)).not.toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: 'a'.repeat(7200) } });
    expect(screen.getByText('7200 / 8000')).toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: 'a'.repeat(8001) } });
    expect(textarea.value).toHaveLength(8000);
    expect(screen.getByText('8000 / 8000')).toBeInTheDocument();
  });
});

describe('TaskComposer 运行中指导键盘路径（T-20261212-136）', () => {
  const queued = (): InjectRunResult => ({ accepted: true, mode: 'queued', runId: 'run-live' });

  it('有 activeRunId 且输入非空时显示键盘提示，Ctrl+Enter 触发加入指导', async () => {
    const user = userEvent.setup();
    const onInjectRun = vi.fn().mockResolvedValue(queued());
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={onInjectRun} onCancelRun={vi.fn()} onSelect={vi.fn()} onSubmit={vi.fn()} />);

    expect(screen.queryByText(/运行中：点击“加入指导”/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('消息'), '补充指导');
    expect(screen.getByText(/运行中：点击“加入指导”，或按 Ctrl\/Cmd\+Enter/)).toBeInTheDocument();
    expect(screen.getByText('Ctrl/Cmd+Enter 加入指导')).toBeInTheDocument();

    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(onInjectRun).toHaveBeenCalledWith('run-live', '补充指导'));
    expect(screen.getByLabelText('消息')).toHaveValue('');
    expect(screen.getByText('指导已加入，将在下一步生效。')).toBeInTheDocument();
  });

  it('运行中 Enter 不发送，给出可发现反馈并保留文字', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onInjectRun = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={onInjectRun} onCancelRun={vi.fn()} onSelect={vi.fn()} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText('消息'), '不要误发{Enter}');

    expect(onSubmit).not.toHaveBeenCalled();
    expect(onInjectRun).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter 不会发送消息/)).toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toHaveValue('不要误发');
  });

  it('输入为空时 Backspace 移除最后一个附件；有文字时 Backspace 正常删字', async () => {
    const user = userEvent.setup();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);
    selectFiles([
      new File(['a'], 'first.txt', { type: 'text/plain' }),
      new File(['b'], 'second.txt', { type: 'text/plain' }),
    ]);
    const textarea = screen.getByLabelText('消息');
    expect(screen.getByText('first.txt')).toBeInTheDocument();
    expect(screen.getByText('second.txt')).toBeInTheDocument();

    textarea.focus();
    fireEvent.keyDown(textarea, { key: 'Backspace' });
    expect(screen.queryByText('second.txt')).not.toBeInTheDocument();
    expect(screen.getByText('first.txt')).toBeInTheDocument();
    expect(textarea).toHaveFocus();

    await user.type(textarea, 'abc');
    await user.keyboard('{Backspace}');
    expect(textarea).toHaveValue('ab');
    expect(screen.getByText('first.txt')).toBeInTheDocument();
  });

  it('草稿未能持久化时就地提示刷新会丢失', () => {
    const { rerender } = render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} draft="很长草稿" onDraftChange={vi.fn()}
      draftPersistence={{ persisted: false, reason: 'entry-limit' }} />);
    expect(screen.getByText('草稿较长，当前只保存在本页内存中，刷新后会丢失。')).toBeInTheDocument();

    rerender(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} draft="很长草稿" onDraftChange={vi.fn()}
      draftPersistence={{ persisted: true }} />);
    expect(screen.queryByText(/刷新后会丢失/)).not.toBeInTheDocument();
  });
});

describe('TaskComposer 运行中加入指导（T-20261210-86）', () => {
  const injected = (mode: InjectRunResult['mode'], accepted = false): InjectRunResult =>
    ({ accepted, mode, runId: 'run-live' });

  it('只有 activeRunId 且输入非空时才显示“加入指导”，首页不显示', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onSelect={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.queryByRole('button', { name: '加入指导' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('消息'), '补充指导');
    expect(screen.getByRole('button', { name: '加入指导' })).toBeInTheDocument();
    unmount();

    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);
    await user.type(screen.getByLabelText('消息'), '普通任务');
    expect(screen.queryByRole('button', { name: '加入指导' })).not.toBeInTheDocument();
  });

  it('390 结构：加入指导在独立动作行，文本不换行且非绝对定位', async () => {
    const user = userEvent.setup();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={vi.fn()} onCancelRun={vi.fn()} onSelect={vi.fn()} onSubmit={vi.fn()} />);
    await user.type(screen.getByLabelText('消息'), '指导');

    const button = screen.getByRole('button', { name: '加入指导' });
    expect(button).toBeVisible();
    expect(button).toHaveClass('wb-inject-button');
    expect(button).toHaveTextContent(/^加入指导$/);
    expect(button.style.position).not.toBe('absolute');
    // 动作组与工具区分行，停止按钮与指导同组；命中区仍需 W5 真实指针复验。
    expect(button.closest('.wb-composer-tools')).toBeNull();
    const actions = button.closest('.wb-composer-actions');
    expect(actions).not.toBeNull();
    expect(actions?.contains(screen.getByRole('button', { name: '停止运行' }))).toBe(true);
  });

  it('queued：调用一次正确 runId+text，清空输入并显示成功提示，停止入口仍在', async () => {
    const user = userEvent.setup();
    const onInjectRun = vi.fn().mockResolvedValue(injected('queued', true));
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={onInjectRun} onCancelRun={vi.fn()} onSelect={vi.fn()} onSubmit={vi.fn()} />);

    await user.type(screen.getByLabelText('消息'), '  先查官方文档  ');
    await user.click(screen.getByRole('button', { name: '加入指导' }));

    await waitFor(() => expect(onInjectRun).toHaveBeenCalledTimes(1));
    expect(onInjectRun).toHaveBeenCalledWith('run-live', '先查官方文档');
    expect(screen.getByLabelText('消息')).toHaveValue('');
    expect(screen.getByText('指导已加入，将在下一步生效。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeInTheDocument();
  });

  it.each([
    ['new_run', '当前运行已结束，可作为新消息发送。'],
    ['cancelling', '正在停止，未加入指导。'],
    ['waiting_user_input', '正在等待你的回答，请先回答。'],
  ] as const)('拒绝模式 %s：保留文字并显示对应提示，不出现成功样式', async (mode, message) => {
    const user = userEvent.setup();
    const onInjectRun = vi.fn().mockResolvedValue(injected(mode));
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={onInjectRun} onSelect={vi.fn()} onSubmit={vi.fn()} />);

    await user.type(screen.getByLabelText('消息'), '保留的指导文字');
    await user.click(screen.getByRole('button', { name: '加入指导' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toHaveValue('保留的指导文字');
    expect(screen.queryByText('指导已加入，将在下一步生效。')).not.toBeInTheDocument();
  });

  it('404：保留文字并提示运行已结束/刷新状态', async () => {
    const user = userEvent.setup();
    const onInjectRun = vi.fn().mockRejectedValue(new AppError({
      status: 404, code: 'NOT_FOUND', message: '运行不存在或已被删除', retryable: false, action: 'BACK',
    }));
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={onInjectRun} onSelect={vi.fn()} onSubmit={vi.fn()} />);

    await user.type(screen.getByLabelText('消息'), '不能丢的文字');
    await user.click(screen.getByRole('button', { name: '加入指导' }));

    expect(await screen.findByText('运行不存在或已结束，已刷新状态。')).toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toHaveValue('不能丢的文字');
  });

  it('400/网络错误：保留文字并给出可重试的就地错误', async () => {
    const user = userEvent.setup();
    const onInjectRun = vi.fn()
      .mockRejectedValueOnce(new AppError({
        status: 400, code: 'VALIDATION_FAILED', message: '指导内容不能为空', retryable: false, action: 'FIX_INPUT',
      }))
      .mockRejectedValueOnce(new AppError({
        status: 0, code: 'NETWORK_ERROR', message: '网络不可用', retryable: true, action: 'RETRY',
      }));
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={onInjectRun} onSelect={vi.fn()} onSubmit={vi.fn()} />);

    await user.type(screen.getByLabelText('消息'), '待重试文字');
    await user.click(screen.getByRole('button', { name: '加入指导' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('指导内容无效，请修改后重试。');
    expect(screen.getByLabelText('消息')).toHaveValue('待重试文字');

    await user.click(screen.getByRole('button', { name: '加入指导' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('网络不可用，指导未加入，文字已保留，可重试。');
    expect(screen.getByLabelText('消息')).toHaveValue('待重试文字');
  });

  it('提交中禁用防重复：按钮显示“正在加入…”且再次点击不重复请求', async () => {
    const user = userEvent.setup();
    let resolveInject: (value: InjectRunResult) => void = () => undefined;
    const onInjectRun = vi.fn().mockImplementation(() => new Promise<InjectRunResult>((resolve) => {
      resolveInject = resolve;
    }));
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={onInjectRun} onSelect={vi.fn()} onSubmit={vi.fn()} />);

    await user.type(screen.getByLabelText('消息'), '提交中的指导');
    await user.click(screen.getByRole('button', { name: '加入指导' }));
    const busy = await screen.findByRole('button', { name: '正在加入…' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(busy);
    expect(onInjectRun).toHaveBeenCalledTimes(1);

    await act(async () => { resolveInject(injected('queued', true)); });
    expect(await screen.findByText('指导已加入，将在下一步生效。')).toBeInTheDocument();
  });

  it('T-20261212-148 编辑模式条单行可关闭；Esc 取消模式且不发送', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const onSubmit = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit}
      draft="第三轮问题" onDraftChange={vi.fn()}
      supersedeBanner={{ text: '编辑并重跑 · 将替换最后一轮', dismissLabel: '取消编辑并重跑模式', onDismiss }} />);

    expect(screen.getByRole('button', { name: '取消编辑并重跑模式' }))
      .toHaveTextContent('编辑并重跑 · 将替换最后一轮');
    await user.type(screen.getByLabelText('消息'), '{Escape}');
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('消息')).toHaveValue('第三轮问题');

    onDismiss.mockClear();
    await user.click(screen.getByRole('button', { name: '取消编辑并重跑模式' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('T-20261212-148 替代失败展示具体文案并保留草稿', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue({
      ok: false, message: '这一轮已被替代，已刷新会话。',
    });
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit}
      draft="被替代的输入" onDraftChange={vi.fn()}
      supersedeBanner={{ text: '编辑并重跑 · 将替换最后一轮', dismissLabel: '取消编辑并重跑模式', onDismiss: vi.fn() }} />);

    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('这一轮已被替代，已刷新会话。');
    expect(screen.getByLabelText('消息')).toHaveValue('被替代的输入');
  });

  it('Enter 不触发 inject，草稿保留', async () => {
    const user = userEvent.setup();
    const onInjectRun = vi.fn().mockResolvedValue(injected('queued', true));
    const onSubmit = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      activeRunId="run-live" onInjectRun={onInjectRun} onSubmit={onSubmit} onSelect={vi.fn()} />);

    await user.type(screen.getByLabelText('消息'), '运行中按回车{Enter}');

    expect(onInjectRun).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('消息')).toHaveValue('运行中按回车');
  });
});

describe('TaskComposer HITL 焦点返回（T-20261213-173）', () => {
  afterEach(() => {
    // 清理模块级 token，避免跨用例把焦点带进下一个渲染。
    consumeComposerFocusRequest();
  });

  function renderComposer() {
    return render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} />);
  }

  it('composer 聚焦事件把焦点移到 #task-input 并保持', async () => {
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    expect(textarea).not.toHaveFocus();

    act(() => requestComposerFocus());

    await waitFor(() => expect(textarea).toHaveFocus());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
    expect(textarea).toHaveFocus();
  });

  it('用户已把焦点移到其它控件时不抢回 composer', async () => {
    render(<>
      <button type="button">其它控件</button>
      <TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
        onSelect={vi.fn()} onSubmit={vi.fn()} />
    </>);
    const other = screen.getByRole('button', { name: '其它控件' });
    other.focus();

    act(() => requestComposerFocus());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });

    expect(other).toHaveFocus();
    expect(screen.getByLabelText('消息')).not.toHaveFocus();
  });

  it('Dock 卸载后才挂载时用 token 补聚焦', async () => {
    act(() => requestComposerFocus());
    renderComposer();
    await waitFor(() => expect(screen.getByLabelText('消息')).toHaveFocus());
  });
});

describe('T-20261214-181 对话引用 chips 与发送序列化', () => {
  const selections = [{
    id: 'selection-1', text: '助手回答里的关键一段', sourceLabel: '第 1 轮 · 助手回答',
  }];

  it('输入框上方显示引用 chip，可删除；不渲染下载/尾块原文', async () => {
    const onRemove = vi.fn().mockReturnValue({ ok: true });
    const { container } = render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} conversationSelections={selections}
      onRemoveConversationSelection={onRemove} />);

    expect(screen.getByLabelText('引用的对话片段')).toBeInTheDocument();
    expect(screen.getByText('第 1 轮 · 助手回答')).toBeInTheDocument();
    expect(screen.getByText('助手回答里的关键一段')).toBeInTheDocument();
    expect(container.textContent).not.toContain('userselect');
    // chip 在 textarea 之前（输入框上方）。
    const chips = screen.getByLabelText('引用的对话片段');
    const textarea = screen.getByLabelText('消息');
    expect(chips.compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.setup().click(screen.getByRole('button', { name: /移除引用/ }));
    expect(onRemove).toHaveBeenCalledWith('selection-1');
  });

  it('发送时先保留正文再拼尾块，成功后清空输入与引用', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClear = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} conversationSelections={selections}
      onClearConversationSelections={onClear} />);

    await user.type(screen.getByLabelText('消息'), '结合这段继续');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    const sent = onSubmit.mock.calls[0][0] as string;
    expect(sent.startsWith('结合这段继续\n\n# userselect:\n```userselect\n')).toBe(true);
    expect(sent).toContain('"text":"助手回答里的关键一段"');
    expect(sent).not.toContain('sourceLabel');
    expect(screen.getByLabelText('消息')).toHaveValue('');
    expect(onClear).toHaveBeenCalledOnce();
  });

  it('正文为空但有引用也能发送，发送内容只有尾块', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} conversationSelections={selections} />);

    await user.click(screen.getByRole('button', { name: '发送消息' }));
    const sent = onSubmit.mock.calls[0][0] as string;
    expect(sent.startsWith('# userselect:\n```userselect\n')).toBe(true);
    expect(screen.queryByText('请输入消息或引用一段对话。')).not.toBeInTheDocument();
  });

  it('发送失败时保留引用，不清空', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn().mockResolvedValue(false)} conversationSelections={selections}
      onClearConversationSelections={onClear} />);

    await user.type(screen.getByLabelText('消息'), '会失败');
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByText('助手回答里的关键一段')).toBeInTheDocument();
  });
});

describe('T-20261214-193 网页元素 chips 与发送序列化', () => {
  const selections = [{
    id: 'selection-1', text: '助手回答里的关键一段', sourceLabel: '第 1 轮 · 助手回答',
  }];
  const codeComments = [{
    id: 'code-comment-1', sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
    startLine: 21, endLine: 24, selectedText: 'export function run() {}', comment: '这里要处理空数组', inComposer: true,
  }];
  const webElements = [{
    id: 'web-element-1', pageUrl: 'https://shop.example.com/autumn', pageTitle: '纸白咖啡',
    tagName: 'button', accessibleName: '加入购物车', selector: '#buy-button',
    text: '加入购物车', inComposer: true, capturedAt: 1,
  }];

  it('正文为空但只有网页元素也能发送，内容只有 web 尾块，成功后清空', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClear = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} webElements={webElements}
      onClearWebElements={onClear} />);

    expect(screen.getByRole('group', { name: '引用的网页元素' })).toBeInTheDocument();
    expect(screen.getByText('button · 加入购物车')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    const sent = onSubmit.mock.calls[0][0] as string;
    expect(sent.startsWith('# Web page elements:\n\n## Element 1\n')).toBe(true);
    expect(sent).toContain('URL: https://shop.example.com/autumn');
    expect(sent).not.toContain('# userselect:');
    expect(sent).not.toContain('# Code comments:');
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('消息')).toHaveValue('');
  });

  it('三类顺序：正文 → 选段 → 代码评论 → 网页元素，成功后清空三类 chips', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClearSelections = vi.fn();
    const onClearCodeComments = vi.fn();
    const onClearWebElements = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} conversationSelections={selections}
      codeComments={codeComments} webElements={webElements}
      onClearConversationSelections={onClearSelections}
      onClearCodeComments={onClearCodeComments} onClearWebElements={onClearWebElements} />);

    await user.type(screen.getByLabelText('消息'), '按这些调整');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    const sent = onSubmit.mock.calls[0][0] as string;
    const body = sent.indexOf('按这些调整');
    const selection = sent.indexOf('# userselect:');
    const code = sent.indexOf('# Code comments:');
    const web = sent.indexOf('# Web page elements:');
    expect(body).toBe(0);
    expect(selection).toBeGreaterThan(body);
    expect(code).toBeGreaterThan(selection);
    expect(web).toBeGreaterThan(code);
    expect(onClearSelections).toHaveBeenCalledOnce();
    expect(onClearCodeComments).toHaveBeenCalledOnce();
    expect(onClearWebElements).toHaveBeenCalledOnce();
  });

  it('发送失败时保留网页元素 chip，不清空', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn().mockResolvedValue(false)} webElements={webElements}
      onClearWebElements={onClear} />);

    await user.type(screen.getByLabelText('消息'), '会失败');
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByText('button · 加入购物车')).toBeInTheDocument();
  });

  it('空正文+仅网页元素的 pending 显示计数占位，不暴露协议', async () => {
    const user = userEvent.setup();
    const onSendPending = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn().mockResolvedValue(undefined)}
      webElements={webElements} onSendPending={onSendPending} />);

    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(onSendPending.mock.calls[0][0]).toBe('1 个网页元素');
    expect(onSendPending.mock.calls[0][0]).not.toContain('#');
    expect(onSendPending.mock.calls[0][0]).not.toContain('URL:');
  });

  it('网页元素 chip 删除回调交给页面', async () => {
    const onRemove = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} webElements={webElements}
      onRemoveWebElement={onRemove} />);

    await userEvent.setup().click(screen.getByRole('button', { name: '移除网页元素：button · 加入购物车' }));
    expect(onRemove).toHaveBeenCalledWith('web-element-1');
  });
});

describe('T-20261214-185 代码评论 chips 与发送序列化', () => {
  const selections = [{
    id: 'selection-1', text: '助手回答里的关键一段', sourceLabel: '第 1 轮 · 助手回答',
  }];
  const codeComments = [{
    id: 'code-comment-1', sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
    startLine: 21, endLine: 24, selectedText: 'export function run() {}', comment: '这里要处理空数组', inComposer: true,
  }];

  it('发送顺序：正文（截到 8000）→ 对话选段 → 代码评论；成功后清空两类 chips', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClearSelections = vi.fn();
    const onClearCodeComments = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} conversationSelections={selections}
      codeComments={codeComments}
      onClearConversationSelections={onClearSelections} onClearCodeComments={onClearCodeComments} />);

    const body = 'x'.repeat(8000);
    fireEvent.change(screen.getByLabelText('消息'), { target: { value: body } });
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    const sent = onSubmit.mock.calls[0][0] as string;
    expect(sent.startsWith(`${body}\n\n# userselect:\n\`\`\`userselect\n`)).toBe(true);
    const selectionIndex = sent.indexOf('# userselect:');
    const commentIndex = sent.indexOf('# Code comments:');
    expect(commentIndex).toBeGreaterThan(selectionIndex);
    expect(sent).toContain('## Comment 1\nFile: src/demo.ts\nSide: R\nLines: 21-24\n');
    expect(sent).toContain('Selected text:\n```\nexport function run() {}\n```\nComment:\n这里要处理空数组');
    expect(sent).not.toContain('inComposer');
    expect(onClearSelections).toHaveBeenCalledOnce();
    expect(onClearCodeComments).toHaveBeenCalledOnce();
  });

  it('正文为空但只有代码评论也能发送，内容只有代码评论尾块', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClear = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} codeComments={codeComments}
      onClearCodeComments={onClear} />);

    expect(screen.getByRole('group', { name: '输入框上下文' })).toBeInTheDocument();
    expect(screen.getByText('demo.ts · 第 21–24 行')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    const sent = onSubmit.mock.calls[0][0] as string;
    expect(sent.startsWith('# Code comments:\n\n## Comment 1\n')).toBe(true);
    expect(sent).not.toContain('# userselect:');
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.queryByText(/请输入消息或引用一段对话/)).not.toBeInTheDocument();
  });

  it('发送失败时保留代码评论 chips，不清空', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn().mockResolvedValue(false)} codeComments={codeComments}
      onClearCodeComments={onClear} />);

    await user.type(screen.getByLabelText('消息'), '会失败');
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByText('demo.ts · 第 21–24 行')).toBeInTheDocument();
  });

  it('chip 删除回调交给页面，移除后由页面保留注释并显示“加入输入框”', async () => {
    const onRemoveCodeComment = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} codeComments={codeComments}
      onRemoveCodeComment={onRemoveCodeComment} />);

    await userEvent.setup().click(screen.getByRole('button', { name: '移除代码评论：demo.ts 第 21–24 行' }));
    expect(onRemoveCodeComment).toHaveBeenCalledWith('code-comment-1');
  });

  it('聚合超限原因显示在输入框下方', () => {
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={vi.fn()} contextBudgetNotice="代码评论和对话引用合计最多 24 条，请先移除一条引用。" />);
    expect(screen.getByText('代码评论和对话引用合计最多 24 条，请先移除一条引用。')).toBeInTheDocument();
  });

  it('P2-2 空正文+仅上下文发送：pending 显示两类计数占位，不空白也不含协议', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onSendPending = vi.fn();
    render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
      onSelect={vi.fn()} onSubmit={onSubmit} conversationSelections={selections}
      codeComments={codeComments} onSendPending={onSendPending} />);

    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(onSendPending).toHaveBeenCalled();
    expect(onSendPending.mock.calls[0][0]).toBe('引用 1 段对话 · 1 条代码评论');
    expect(onSendPending.mock.calls[0][0]).not.toContain('#');
    expect(onSendPending.mock.calls[0][0]).not.toContain('File:');
  });
});
