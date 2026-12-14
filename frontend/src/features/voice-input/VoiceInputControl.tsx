import { CheckCircle2, CircleAlert, Mic, TriangleAlert } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { IconButton } from '@/components/ui';
import styles from './VoiceInputControl.module.css';
import type { VoiceController } from './useSpeechRecognition';

/**
 * T-20261214-197：A · 就地听写。
 * 入口放在 composer `.wb-composer-tools`；状态条/中间结果在输入框内、工具条上方；
 * 完成/错误/离线提示在 composer 下方。组件只读 controller 状态与回调。
 */

export function VoiceEntry({ voice }: { voice: VoiceController }) {
  const helpId = useId();
  if (!voice.canRenderEntry) return null;
  const label = voice.isRequesting
    ? '正在请求麦克风权限'
    : voice.isListening
      ? '停止语音输入，正在听写'
      : '开始语音输入';
  // T-20261214-208：requesting 时用 aria-disabled 保持入口可聚焦，避免焦点掉到 BODY；
  // 离线等原生禁用仍保留 disabled。点击在组件层再挡一次，防止双击/重复 start。
  const disabled = voice.entryDisabled && !voice.isRequesting;
  return <>
    <IconButton
      className={styles.entry}
      size="sm"
      label={label}
      title={voice.isListening ? '停止语音输入' : '语音输入'}
      aria-pressed={voice.isListening}
      aria-disabled={voice.isRequesting ? true : undefined}
      aria-describedby={helpId}
      disabled={disabled}
      data-voice-entry="true"
      onClick={() => { if (disabled || voice.isRequesting) return; voice.toggle(); }}
    >
      <Mic size={16} aria-hidden="true" />
    </IconButton>
    <span id={helpId} className={styles.srOnly}>
      语音识别由浏览器提供。WhatUWish 不上传或保存音频；部分浏览器会把音频交给其语音服务商。转写文字只会进入当前草稿，发送前可编辑。
    </span>
  </>;
}

export function VoiceStrip({ voice }: { voice: VoiceController }) {
  if (!voice.showStrip) return null;
  return <>
    <div className={styles.strip} role="group" aria-label="语音输入">
      <div className={styles.stripStatus} role="status" aria-live="polite">
        <span className={styles.stripLine}>
          {voice.isRequesting
            ? <span>正在请求麦克风权限…</span>
            : <>
              <span className={styles.dot} aria-hidden="true" />
              <span>正在听写…</span>
            </>}
        </span>
        <span className={styles.meta}>浏览器内转写 · 不上传音频</span>
      </div>
      <div className={styles.stripActions}>
        {voice.isListening && <button type="button" className={styles.textButton} onClick={voice.stop}>停止</button>}
        <button type="button" className={styles.textButton} onClick={voice.cancel}>取消</button>
      </div>
    </div>
    {voice.showInterim && <div className={styles.interim} aria-hidden="true" data-voice-interim="true">
      <span className={styles.interimLabel}>中间结果（尚未写入输入框）</span>
      <p className={styles.interimText}>{voice.interim}</p>
    </div>}
  </>;
}

interface VoiceNoticeShellProps {
  tone: 'success' | 'warning' | 'error';
  role: 'alert' | 'status';
  icon: ReactNode;
  title: string;
  body: string;
  actions?: ReactNode;
}

/** 文案容器承载 live 语义，动作按钮在其外，避免重复播报按钮名。 */
function VoiceNoticeShell({ tone, role, icon, title, body, actions }: VoiceNoticeShellProps) {
  return <div className={styles.notice} data-tone={tone}>
    <div className={styles.noticeCopy} role={role} aria-live={role === 'alert' ? 'assertive' : 'polite'}>
      <span className={styles.noticeIcon}>{icon}</span>
      <div className={styles.noticeText}>
        <strong>{title}</strong>
        <p>{body}</p>
      </div>
    </div>
    {actions && <div className={styles.noticeActions}>{actions}</div>}
  </div>;
}

export function VoiceNotice({ voice }: { voice: VoiceController }) {
  const notices: ReactNode[] = [];

  if (voice.showOfflineHint) {
    notices.push(
      <VoiceNoticeShell
        key="offline"
        tone="warning"
        role="status"
        icon={<TriangleAlert size={16} aria-hidden="true" />}
        title="当前离线，语音输入不可用"
        body="连接恢复后再试；当前仍可继续用键盘输入和发送。"
      />,
    );
  }

  if (voice.permissionDeniedHint) {
    notices.push(
      <VoiceNoticeShell
        key="permission-hint"
        tone="warning"
        role="status"
        icon={<TriangleAlert size={16} aria-hidden="true" />}
        title="麦克风权限被拒绝"
        body="浏览器没有允许使用麦克风。请在地址栏的网站设置中允许麦克风，然后重试；也可以继续用键盘输入。"
      />,
    );
  }

  if (voice.error) {
    const isError = voice.error.tone === 'error';
    const showAction = voice.error.actionLabel !== '关闭';
    notices.push(
      <VoiceNoticeShell
        key="error"
        tone={voice.error.tone}
        role={isError ? 'alert' : 'status'}
        icon={isError
          ? <CircleAlert size={16} aria-hidden="true" />
          : <TriangleAlert size={16} aria-hidden="true" />}
        title={voice.error.title}
        body={voice.error.body}
        actions={<>
          {showAction && <button type="button" className={styles.actionButton} onClick={voice.retry}>
            {voice.error.actionLabel}
          </button>}
          <button type="button" className={styles.textButton} onClick={voice.dismiss}>关闭</button>
        </>}
      />,
    );
  }

  if (voice.phase === 'completed' && voice.completedCount !== null) {
    notices.push(
      <VoiceNoticeShell
        key="completed"
        tone="success"
        role="status"
        icon={<CheckCircle2 size={16} aria-hidden="true" />}
        title="听写完成"
        body="文字已插入输入框，不会自动发送；可继续编辑或直接发送。"
        actions={<>
          <button type="button" className={styles.textButton} onClick={voice.undo}>撤销本次听写</button>
          <button type="button" className={styles.textButton} onClick={voice.dismiss}>关闭</button>
        </>}
      />,
    );
  }

  if (notices.length === 0) return null;
  return <div className={styles.notices}>{notices}</div>;
}

/** “更多操作”内的静态原因行；不是按钮，不接收点击。 */
export function VoiceMoreHint({ voice }: { voice: VoiceController }) {
  if (!voice.moreHint) return null;
  return <p className={styles.moreHint} role="note" data-voice-more-hint="true">
    <strong>语音输入不可用</strong>
    <span>{voice.moreHint}</span>
  </p>;
}
