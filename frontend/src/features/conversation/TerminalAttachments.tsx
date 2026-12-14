import { ChevronDown, ChevronRight, CircleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { artifactTypePresentation } from '@/features/artifacts/artifactTypePresentation';
import { fromReference, type ArtifactView } from '@/features/artifacts/view/ArtifactView';
import type { RuntimeWorkspaceTarget } from '@/features/runtime-workspace/runtime-workspace-target';
import styles from './TerminalAttachments.module.css';

/** 折叠时最多展示 3 个文件卡；其余通过“查看全部”展开。 */
export const COLLAPSED_ATTACHMENT_COUNT = 3;

/** 与查看器共用的字节展示口径；缺失/非法大小不伪造。 */
export function attachmentSizeLabel(size?: number): string | undefined {
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function safeView(artifact: ArtifactReference): ArtifactView | undefined {
  try {
    return fromReference(artifact);
  } catch {
    return undefined;
  }
}

/** 只有身份、名称和访问态都可用时才渲染可点击文件卡；否则统一降级，不伪造。 */
function usableView(artifact: ArtifactReference): ArtifactView | undefined {
  const view = safeView(artifact);
  if (!view) return undefined;
  // 服务端/旧事件可能缺名称：按运行时数据处理，不在 trim 上抛错，也不补假名称。
  if (!view.artifactId || typeof view.name !== 'string' || view.name.trim().length === 0) return undefined;
  if (view.access.state !== 'AVAILABLE') return undefined;
  return view;
}

function AttachmentItem({ artifact, runId, onOpen }: {
  artifact: ArtifactReference;
  runId: string;
  onOpen: (target: RuntimeWorkspaceTarget) => void;
}) {
  const view = usableView(artifact);
  if (!view) {
    return <li className={styles.unavailable} data-testid="terminal-attachment-unavailable">
      <CircleAlert className={styles.icon} size={16} aria-hidden="true" />
      <span>文件信息不可用</span>
    </li>;
  }
  const typePresentation = artifactTypePresentation({ preview: view.preview, mimeType: view.mimeType });
  const Icon = typePresentation.icon;
  const meta = [typePresentation.label, attachmentSizeLabel(view.size)].filter(Boolean).join(' · ');
  return <li className={styles.item}>
    <button type="button" className={styles.entry} title={view.name}
      data-artifact-id={view.artifactId}
      onClick={() => onOpen({
        kind: 'artifact',
        runId: view.runId ?? artifact.runId ?? runId,
        artifactId: view.artifactId,
      })}>
      <Icon className={styles.icon} data-tone={typePresentation.tone} size={16} aria-hidden="true" />
      <span className={styles.copy}>
        <strong className={styles.name} title={view.name}>{view.name}</strong>
        {meta && <small className={styles.meta}>{meta}</small>}
      </span>
      <span className={styles.action}>在右侧打开<ChevronRight size={14} aria-hidden="true" /></span>
    </button>
  </li>;
}

/**
 * T-20261214-180：终答后本轮文件块。
 * - 每个文件平等展示名称/类型/大小/打开动作，不把第一个标成主产物；
 * - 超过 3 个默认折叠，可展开看全部并收起；
 * - 元数据缺失或当前不可访问时只显示“文件信息不可用”；
 * - 不提供下载入口，下载仍在右侧查看器。
 */
export function TerminalAttachments({ artifacts, runId, onOpen }: {
  artifacts: ArtifactReference[];
  runId: string;
  onOpen: (target: RuntimeWorkspaceTarget) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  if (artifacts.length === 0) return null;
  const collapsible = artifacts.length > COLLAPSED_ATTACHMENT_COUNT;
  const visible = expanded || !collapsible ? artifacts : artifacts.slice(0, COLLAPSED_ATTACHMENT_COUNT);
  return <div className={styles.attachments}>
    <ul id={listId} className={styles.list} aria-label="本轮文件">
      {visible.map((artifact, index) => <AttachmentItem
        key={artifact.artifactId || `${artifact.runId ?? runId}-${index}`}
        artifact={artifact} runId={runId} onOpen={onOpen} />)}
    </ul>
    {collapsible && <button type="button" className={styles.toggle}
      aria-expanded={expanded} aria-controls={listId}
      onClick={() => setExpanded((current) => !current)}>
      <ChevronDown className={`${styles.chevron} ${expanded ? styles.chevronOpen : ''}`}
        size={15} aria-hidden="true" />
      <span>{expanded ? '收起' : `查看全部 ${artifacts.length} 个文件`}</span>
    </button>}
  </div>;
}
