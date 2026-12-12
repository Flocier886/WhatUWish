import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import styles from './ArtifactRendererErrorBoundary.module.css';

interface Props {
  children: ReactNode;
  /** artifactId/大小等变化时重置边界，避免旧错误粘住新文件。 */
  resetKey: string;
  onRetry?(): void;
  onDownload?(): void;
}

interface State {
  error?: Error;
}

/**
 * Renderer 级错误边界：第三方 renderer 抛错时不让检查器白屏。
 * 重试会先重置边界再重新拉取；下载始终作为兜底出口。
 */
export class ArtifactRendererErrorBoundary extends Component<Props, State> {
  state: State = {};

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // 只记录错误类型与组件栈，不回显产物内容或敏感字段。
    console.error('Artifact renderer failed', error?.name, info.componentStack);
  }

  componentDidUpdate(previous: Props): void {
    if (previous.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: undefined });
  }

  private retry = () => {
    this.setState({ error: undefined });
    this.props.onRetry?.();
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return <div className={styles.fallback} role="alert">
      <AlertTriangle size={20} aria-hidden="true" />
      <strong>预览渲染失败</strong>
      <p>这个文件的预览组件暂时无法显示；可以重试或下载后本地查看。</p>
      <div className={styles.actions}>
        <button type="button" onClick={this.retry}><RefreshCw size={14} />重试</button>
        {this.props.onDownload && <button type="button" onClick={this.props.onDownload}><Download size={14} />下载文件</button>}
      </div>
    </div>;
  }
}
