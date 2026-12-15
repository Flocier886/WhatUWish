import { Bot, FileText, LoaderCircle } from 'lucide-react';
import surface from './ConversationSurface.module.css';

/** 点击发送到首个真实 Run/Dock 可见之间的阶段；只由实际步骤驱动，不按计时器轮播。 */
export type PendingRunStage = 'preparing-session' | 'uploading-attachments' | 'starting-agent';

/** 待发送附件的只读展示：只给文件名与本地状态，不暴露服务端 fileId。 */
export interface PendingAttachmentInfo {
  name: string;
  status: string;
}

export interface PendingRunState {
  task: string;
  stage: PendingRunStage;
  attachments: PendingAttachmentInfo[];
}

export const PENDING_STAGE_TEXT: Record<PendingRunStage, string> = {
  'preparing-session': '正在准备会话…',
  'uploading-attachments': '正在上传附件…',
  'starting-agent': '正在启动 Agent…',
};

/**
 * 点击发送到首个 RUN_CREATED 之间的本地待启动反馈。
 * 只展示用户刚提交的任务、附件与真实阶段文案；不伪造进度，也不写入 Runtime Event。
 */
export function PendingRunMessage({ task, stage, attachments }: PendingRunState) {
  return <article className={`${surface.run} conversation-run`} data-testid="pending-run">
    <div className={`${surface.message} ${surface.messageUser}`}>
      <span className={`${surface.avatar} ${surface.userAvatar}`}>你</span>
      <div className={surface.bubble}><p>{task}</p>
        {attachments.length > 0 && <div className={surface.pendingAttachments} aria-label="本轮待发送附件">
          {attachments.map((attachment, index) => <span className={surface.pendingAttachment} key={`${attachment.name}-${index}`}>
            <FileText size={14} aria-hidden="true" />
            <span>{attachment.name}</span>
            <small>{attachment.status}</small>
          </span>)}
        </div>}
      </div>
    </div>
    <div className={surface.message}>
      <span className={`${surface.avatar} ${surface.agentAvatar}`}><Bot size={15} /></span>
      <div className={`${surface.agentContent} agent-message-content`}>
        <div className={`${surface.liveStatus} agent-live-status`} role="status" aria-live="polite" data-testid="pending-run-status" data-state="pending">
          <span className={surface.liveStatusIcon}><LoaderCircle size={14} /></span>
          <span>{PENDING_STAGE_TEXT[stage]}</span>
          <span className={surface.liveStatusDots} aria-hidden="true"><i /><i /><i /></span>
        </div>
      </div>
    </div>
  </article>;
}
