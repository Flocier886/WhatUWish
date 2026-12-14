import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoAgents } from '@/mocks/runtime-fixtures';
import { TaskComposer } from '@/features/agents/TaskComposer';
import type {
  VoiceErrorEventLike, VoiceResultEventLike, VoiceResultLike, VoiceResultListLike,
} from './useSpeechRecognition';
import voiceControlCss from './VoiceInputControl.module.css?raw';

/** 仅模拟 Web Speech API 形状；真实麦克风/权限/识别质量由 W5 NOT_RUN 覆盖。 */
class FakeSpeechRecognition {
  static instances: FakeSpeechRecognition[] = [];
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onstart: (() => void) | null = null;
  onresult: ((event: VoiceResultEventLike) => void) | null = null;
  onerror: ((event: VoiceErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn<() => void>(() => undefined);
  stop = vi.fn<() => void>(() => { this.onend?.(); });
  abort = vi.fn<() => void>(() => { this.onend?.(); });

  constructor() {
    FakeSpeechRecognition.instances.push(this);
  }

  emitStart() {
    act(() => { this.onstart?.(); });
  }

  emitInterim(text: string) {
    this.emitResults([{ isFinal: false, 0: { transcript: text } }]);
  }

  emitFinal(text: string) {
    this.emitResults([{ isFinal: true, 0: { transcript: text } }]);
  }

  emitResults(results: VoiceResultLike[], resultIndex = 0) {
    act(() => {
      this.onresult?.({
        resultIndex,
        results: results as unknown as VoiceResultListLike,
      });
    });
  }

  emitError(error: string) {
    act(() => { this.onerror?.({ error }); });
  }

  emitEnd() {
    act(() => { this.onend?.(); });
  }
}

const originalConsoleError = console.error;

function setSecureContext(value: boolean) {
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value });
}

function setSpeechApi(api: unknown) {
  const target = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  if (api) {
    target.SpeechRecognition = api;
    delete target.webkitSpeechRecognition;
  } else {
    delete target.SpeechRecognition;
    delete target.webkitSpeechRecognition;
  }
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

function setPermissionState(state: 'granted' | 'denied' | 'prompt' | null) {
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: state === null ? undefined : {
      query: vi.fn().mockResolvedValue({ state, onchange: null }),
    },
  });
}

function renderComposer(props: Partial<ComponentProps<typeof TaskComposer>> = {}) {
  const onSubmit = vi.fn().mockResolvedValue(true);
  const result = render(
    <TaskComposer
      agents={demoAgents}
      selectedAgentId="research-react-agent"
      submitting={false}
      onSelect={vi.fn()}
      onSubmit={props.onSubmit ?? onSubmit}
      {...props}
    />,
  );
  return { ...result, onSubmit };
}

beforeEach(() => {
  FakeSpeechRecognition.instances = [];
  setSecureContext(true);
  setSpeechApi(FakeSpeechRecognition);
  setOnline(true);
  setPermissionState('prompt');
  document.documentElement.lang = 'zh-CN';
});

afterEach(() => {
  setSpeechApi(undefined);
  vi.restoreAllMocks();
  console.error = originalConsoleError;
});

describe('语音输入：能力探测与入口降级', () => {
  it('不支持 Web Speech API 时不渲染假按钮，更多操作给出原因与替代浏览器', async () => {
    setSpeechApi(undefined);
    const { container } = renderComposer();
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('[data-voice-entry]')).toBeNull();
    expect(screen.queryByRole('button', { name: /语音/ })).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: '更多操作' }));
    expect(screen.getByText('此浏览器不支持 Web Speech API。请使用 Chrome 或 Edge，或继续用键盘输入。')).toBeInTheDocument();
    // 静态说明不是 disabled 按钮。
    expect(screen.queryByRole('button', { name: /语音输入不可用/ })).not.toBeInTheDocument();
  });

  it('非安全上下文不渲染入口，更多操作说明需要 HTTPS 或 localhost', async () => {
    setSecureContext(false);
    const { container } = renderComposer();
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('[data-voice-entry]')).toBeNull();

    await userEvent.setup().click(screen.getByRole('button', { name: '更多操作' }));
    expect(screen.getByText('语音输入需要 HTTPS 或 localhost。请改用键盘输入，或在安全连接下打开。')).toBeInTheDocument();
  });

  it('离线时入口 disabled 且原因常驻可见，恢复在线后可重试', async () => {
    setOnline(false);
    renderComposer();
    const entry = screen.getByRole('button', { name: '开始语音输入' });
    expect(entry).toBeDisabled();
    expect(screen.getByText('当前离线，语音输入不可用')).toBeInTheDocument();
    expect(screen.getByText('连接恢复后再试；当前仍可继续用键盘输入和发送。')).toBeInTheDocument();

    act(() => {
      setOnline(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByRole('button', { name: '开始语音输入' })).toBeEnabled();
    expect(screen.queryByText('当前离线，语音输入不可用')).not.toBeInTheDocument();
  });

  it('输入框位于 disabled fieldset 时不渲染语音入口、不弹权限', async () => {
    const { container } = render(
      <fieldset disabled>
        <TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
          onSelect={vi.fn()} onSubmit={vi.fn()} />
      </fieldset>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('[data-voice-entry]')).toBeNull();
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
  });

  it('权限预检 denied：入口可点但预检提示可见，按下后不创建/启动识别', async () => {
    setPermissionState('denied');
    renderComposer();
    expect(await screen.findByText('麦克风权限被拒绝')).toBeInTheDocument();
    const entry = screen.getByRole('button', { name: '开始语音输入' });
    expect(entry).toBeEnabled();

    fireEvent.click(entry);
    expect(await screen.findByRole('alert')).toHaveTextContent('麦克风权限被拒绝');
    expect(screen.getByRole('alert')).toHaveTextContent('请在地址栏的网站设置中允许麦克风');
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
  });

  it('入口通过 aria-describedby 提供 D-083 完整隐私与草稿说明', () => {
    renderComposer();
    const entry = screen.getByRole('button', { name: '开始语音输入' });
    const helpId = entry.getAttribute('aria-describedby');
    expect(helpId).toBeTruthy();
    const help = document.getElementById(helpId ?? '') as HTMLElement;
    expect(help).toHaveTextContent('WhatUWish 不上传或保存音频');
    expect(help).toHaveTextContent('部分浏览器会把音频交给其语音服务商');
    expect(help).toHaveTextContent('转写文字只会进入当前草稿');
  });
});

describe('语音输入：状态机、插入与撤销', () => {
  it('请求→监听→中间结果不写草稿→final 写光标处→停止完成→撤销恢复', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();
    const textarea = screen.getByLabelText('消息');
    await user.type(textarea, '前文');

    const entry = screen.getByRole('button', { name: '开始语音输入' });
    expect(entry).toHaveAttribute('aria-pressed', 'false');
    await user.click(entry);

    expect(within(screen.getByRole('group', { name: '语音输入' })).getByText('正在请求麦克风权限…')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '语音输入' })).getByText('浏览器内转写 · 不上传音频')).toBeInTheDocument();
    const requestingEntry = screen.getByRole('button', { name: '正在请求麦克风权限' });
    expect(requestingEntry).toHaveAttribute('aria-disabled', 'true');
    expect(requestingEntry).toHaveAttribute('aria-pressed', 'false');
    expect(requestingEntry).not.toBeDisabled();
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    const engine = FakeSpeechRecognition.instances[0];
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(engine.continuous).toBe(true);
    expect(engine.interimResults).toBe(true);
    expect(engine.maxAlternatives).toBe(1);
    expect(engine.lang).toBe('zh-CN');

    engine.emitStart();
    expect(within(screen.getByRole('group', { name: '语音输入' })).getByText('正在听写…')).toBeInTheDocument();
    const listeningEntry = screen.getByRole('button', { name: '停止语音输入，正在听写' });
    expect(listeningEntry).toHaveAttribute('aria-pressed', 'true');

    engine.emitInterim('中间句子');
    expect(screen.getByText('中间结果（尚未写入输入框）')).toBeInTheDocument();
    expect(screen.getByText('中间句子')).toBeInTheDocument();
    expect(screen.getByText('中间结果（尚未写入输入框）').closest('[data-voice-interim]'))
      .toHaveAttribute('aria-hidden', 'true');
    // interim 永不写入草稿。
    expect(textarea).toHaveValue('前文');

    engine.emitFinal('最终一句');
    expect(textarea).toHaveValue('前文最终一句');
    expect(screen.queryByText('中间结果（尚未写入输入框）')).not.toBeInTheDocument();
    // 不自动发送。
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '停止' }));
    expect(engine.stop).toHaveBeenCalled();
    expect(screen.getByText('听写完成')).toBeInTheDocument();
    expect(screen.getByText('文字已插入输入框，不会自动发送；可继续编辑或直接发送。')).toBeInTheDocument();
    expect(textarea).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '撤销本次听写' }));
    expect(textarea).toHaveValue('前文');
    expect(screen.queryByText('听写完成')).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('有选区时替换选区，撤销恢复被替换文本', async () => {
    const user = userEvent.setup();
    renderComposer();
    const textarea = screen.getByLabelText('消息') as HTMLTextAreaElement;
    await user.type(textarea, '甲乙丙');
    textarea.focus();
    textarea.setSelectionRange(1, 2);
    fireEvent.select(textarea);

    await user.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('新');
    expect(textarea).toHaveValue('甲新丙');

    await user.click(screen.getByRole('button', { name: '停止' }));
    await user.click(screen.getByRole('button', { name: '撤销本次听写' }));
    expect(textarea).toHaveValue('甲乙丙');
  });

  it('取消保留用户手动编辑：只移除本次插入片段', () => {
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    fireEvent.change(textarea, { target: { value: 'A' } });

    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('语音');
    expect(textarea).toHaveValue('A语音');

    fireEvent.change(textarea, { target: { value: 'A语音手改' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    expect(engine.abort).toHaveBeenCalled();
    expect(textarea).toHaveValue('A手改');
    expect(screen.queryByText('听写完成')).not.toBeInTheDocument();
    expect(screen.getByText('已取消本次听写，本次插入的文字已移除。')).toBeInTheDocument();
  });

  it('无法定位本次插入时保留草稿并提示手动删除，不整体清空', () => {
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    fireEvent.change(textarea, { target: { value: 'A' } });

    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('语音');
    // 用户改掉了插入片段正文，无法精确定位。
    fireEvent.change(textarea, { target: { value: 'A语X音手改' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    expect(textarea).toHaveValue('A语X音手改');
    expect(screen.getByText('部分听写文字无法自动撤销，请手动删除。')).toBeInTheDocument();
  });

  it('拉丁字母相邻补空格，中文不补；不自动发送，发送仍只带草稿正文', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();
    const textarea = screen.getByLabelText('消息') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'hello' } });

    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    fireEvent.focus(textarea);
    textarea.setSelectionRange(5, 5);
    fireEvent.select(textarea);
    engine.emitFinal('world');
    expect(textarea).toHaveValue('hello world');

    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('hello world');
    expect(onSubmit.mock.calls[0]).toHaveLength(1);
  });

  it('IME 组合期间 final 排队，compositionend 后才写入草稿', async () => {
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    fireEvent.compositionStart(textarea);

    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('组合结束后写入');
    expect(textarea).toHaveValue('');

    fireEvent.compositionEnd(textarea);
    await waitFor(() => expect(textarea).toHaveValue('组合结束后写入'));
  });

  it('超过 8,000 字不静默截断，提示先删减草稿', async () => {
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    const longDraft = 'x'.repeat(7999);
    fireEvent.change(textarea, { target: { value: longDraft } });

    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('一二');

    expect(textarea).toHaveValue(longDraft);
    expect(await screen.findByText('听写结果会让输入超过 8,000 字')).toBeInTheDocument();
    expect(screen.getByText('请先删减草稿，再重新听写。')).toBeInTheDocument();
    expect(engine.stop).toHaveBeenCalled();
  });

  it('空/纯空白 final 不写入草稿；空消息仍不会发送', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();
    const textarea = screen.getByLabelText('消息');
    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('   ');
    expect(textarea).toHaveValue('');
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('请输入消息或引用一段对话。')).toBeInTheDocument();
  });
});

describe('语音输入：错误、恢复与隐私', () => {
  it('4 秒无 onstart 进入启动超时错误并 aborted 不永远转圈', () => {
    vi.useFakeTimers();
    try {
      renderComposer();
      fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
      const engine = FakeSpeechRecognition.instances[0];
      expect(engine.start).toHaveBeenCalledTimes(1);
      expect(within(screen.getByRole('group', { name: '语音输入' })).getByText('正在请求麦克风权限…')).toBeInTheDocument();

      act(() => { vi.advanceTimersByTime(4000); });
      expect(screen.getByRole('alert')).toHaveTextContent('麦克风没有响应');
      expect(screen.getByRole('alert')).toHaveTextContent('浏览器没有在 4 秒内开始识别');
      expect(engine.abort).toHaveBeenCalled();
      expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('意外 onend 不自动重启，保留已插入文字并提示中断', () => {
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('已说的内容');
    engine.emitEnd();

    expect(screen.getByText('听写已中断')).toBeInTheDocument();
    expect(screen.getByText('听写已中断').closest('[role="status"]')).not.toBeNull();
    expect(textarea).toHaveValue('已说的内容');
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '开始语音输入' })).toBeInTheDocument();
  });

  it('用户停止后的 aborted 不显示错误', () => {
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('保留');
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    engine.emitError('aborted');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('听写完成')).toBeInTheDocument();
    expect(textarea).toHaveValue('保留');
  });

  it.each([
    ['not-allowed', '麦克风权限被拒绝'],
    ['audio-capture', '没有找到可用的麦克风'],
    ['network', '语音识别服务不可用'],
    ['no-speech', '没有检测到语音'],
    ['language-not-supported', '不支持当前语言的语音识别'],
  ] as const)('错误码 %s 映射为可读标题、下一步与重试动作', (code, title) => {
    renderComposer();
    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitError(code);

    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument();
    if (code === 'language-not-supported') {
      expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
    } else {
      expect(screen.getByRole('button', { name: /重试|重新开始/ })).toBeInTheDocument();
    }
  });

  it('错误文案与日志不含 transcript', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const transcript = '机密听写内容';
    renderComposer();
    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal(transcript);
    engine.emitError('network');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('语音识别服务不可用');
    expect(alert.textContent).not.toContain(transcript);
    const logged = [...logSpy.mock.calls, ...errorSpy.mock.calls]
      .flat()
      .map((value) => String(value))
      .join(' ');
    expect(logged).not.toContain(transcript);
  });

  it('运行中允许语音输入但不自动发送/不自动加入指导', () => {
    const onSubmit = vi.fn();
    const onInjectRun = vi.fn();
    const onCancelRun = vi.fn();
    renderComposer({ activeRunId: 'run-live', onSubmit, onInjectRun, onCancelRun });
    const textarea = screen.getByLabelText('消息');

    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();
    engine.emitFinal('运行中的补充');
    expect(textarea).toHaveValue('运行中的补充');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onInjectRun).not.toHaveBeenCalled();
    expect(onCancelRun).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '加入指导' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeInTheDocument();
  });
});

describe('语音输入：键盘、焦点、ARIA 与结构', () => {
  it('入口 Tab 可达，Enter 开始，Esc 停止并把焦点还给输入框', async () => {
    const user = userEvent.setup();
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    const entry = screen.getByRole('button', { name: '开始语音输入' });
    entry.focus();
    await user.keyboard('{Enter}');
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();

    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(engine.stop).toHaveBeenCalled();
    expect(screen.getByText('已停止听写。')).toBeInTheDocument();
    expect(textarea).toHaveFocus();
  });

  it('键盘开始后 requesting→listening 焦点留在入口，Space 再次停止并归还输入框', async () => {
    const user = userEvent.setup();
    renderComposer();
    const textarea = screen.getByLabelText('消息');
    const entry = screen.getByRole('button', { name: '开始语音输入' });
    entry.focus();
    await user.keyboard('{Enter}');

    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    const engine = FakeSpeechRecognition.instances[0];
    expect(engine.start).toHaveBeenCalledTimes(1);
    const requesting = screen.getByRole('button', { name: '正在请求麦克风权限' });
    expect(requesting).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    expect(requesting).toHaveAttribute('aria-disabled', 'true');
    expect(requesting).toHaveAttribute('aria-pressed', 'false');

    // requesting 阶段重复 Space 不触发重复 start，焦点仍在入口。
    await user.keyboard(' ');
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(requesting).toHaveFocus();

    engine.emitStart();
    const listening = screen.getByRole('button', { name: '停止语音输入，正在听写' });
    expect(listening).toHaveFocus();
    expect(listening).toHaveAttribute('aria-pressed', 'true');
    expect(listening).not.toHaveAttribute('aria-disabled');

    await user.keyboard(' ');
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(textarea).toHaveFocus();
    expect(screen.getByText('已停止听写。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '开始语音输入' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('双击入口或在 requesting 连续 Enter 不重复 start，不创建多个识别实例', async () => {
    const user = userEvent.setup();
    renderComposer();
    const entry = screen.getByRole('button', { name: '开始语音输入' });
    await user.dblClick(entry);
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(FakeSpeechRecognition.instances[0].start).toHaveBeenCalledTimes(1);

    const entryAfter = screen.getByRole('button', { name: '正在请求麦克风权限' });
    entryAfter.focus();
    await user.keyboard('{Enter}{Enter}');
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(FakeSpeechRecognition.instances[0].start).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('390 语音样式契约：requesting 入口 aria-disabled 保持焦点；中间结果限高内部滚动', () => {
    expect(voiceControlCss).toMatch(/\.entry\.entry\[aria-disabled='true'\]\s*\{[^}]*color:\s*var\(--disabled-ink\)[^}]*cursor:\s*not-allowed/s);
    expect(voiceControlCss).toMatch(/@media \(max-width: 760px\)\s*\{[\s\S]*\.interim\s*\{[^}]*max-height:\s*160px[^}]*overflow-y:\s*auto/s);
  });

  it('状态条在工具条之前、入口在工具行、发送按钮始终保留；390 结构不覆盖动作行', () => {
    const { container } = renderComposer();
    fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
    const engine = FakeSpeechRecognition.instances[0];
    engine.emitStart();

    const strip = screen.getByRole('group', { name: '语音输入' });
    expect(strip).toHaveAttribute('aria-label', '语音输入');
    expect(strip.querySelector('[role="status"]')).not.toBeNull();
    const bar = container.querySelector<HTMLElement>('.wb-composer-bar')!;
    const tools = container.querySelector<HTMLElement>('.wb-composer-tools')!;
    expect(strip.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tools.contains(screen.getByRole('button', { name: '停止语音输入，正在听写' }))).toBe(true);
    expect(screen.getByRole('button', { name: '发送消息' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '停止' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument();
  });
});
