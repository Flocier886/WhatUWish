import { questionPresentation } from '@/features/conversation/process-status';
import { AlertTriangle, CheckCircle2, CircleAlert, ExternalLink, Square, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { runtimeOperationStateLabel } from '@/domain/runtime/runtime-operation-copy';
import { askUserStatusLabel, mcpParameterSummary, parseMcpIdentity, type AskUserQuestionView, type AskUserSnapshotView } from '@/domain/runtime/run-timeline';
import type { ArtifactReference, RunStatus, UserInputStatus } from '@/domain/runtime/types';
import { ArtifactViewerShell } from '@/features/artifacts/ArtifactViewerShell';
import { HttpArtifactContentDataSource } from '@/features/artifacts/gateway/HttpArtifactContentDataSource';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import { DiffView } from '@/features/artifacts/renderers/DiffView';
import { isJsonObjectText, JsonResultBlock } from './JsonResultBlock';
import { buildToolDetailModel, buildToolFailureCopy, displayFileName, type ToolDetailHit } from './tool-detail-model';
import styles from './ToolDetailPanel.module.css';

const artifactDataSource = new HttpArtifactContentDataSource();

const TRUNCATED_COPY = '结果较长，已显示前 16K 字符；完整内容见文件或账本';
const LEGACY_COPY = '这条记录来自旧版回放，只有摘要；不会用模型观察内容补全。';
const EMPTY_COPY = '这次没有返回内容。';
const UNKNOWN_PRESENTATION_COPY = '未识别的展示协议，已显示原始结果。';
const NO_DIFF_COPY = '这次没有生成逐行 diff，仅显示变更摘要。';
const DIFF_TRUNCATED_COPY = 'diff 可能被截断，仅显示已收到部分；完整文件请下载或在文件库查看。';
const COLLAPSED_LINES = 20;
const outputExpandedByOperation = new Map<string, boolean>();

function outputExpanded(operationId: string): boolean {
  return outputExpandedByOperation.get(operationId) === true;
}

function setOutputExpanded(operationId: string, expanded: boolean): void {
  outputExpandedByOperation.set(operationId, expanded);
}

function lineCount(value: string): number {
  return value.split(/\r?\n/u).length;
}

function sizeLabel(size?: number): string | undefined {
  if (size === undefined) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function OutputBlock({ operationId, text, label }: { operationId: string; text: string; label?: string }) {
  const total = lineCount(text);
  const [expanded, setExpanded] = useOutputExpansion(operationId);
  const collapsible = total > COLLAPSED_LINES;
  const remaining = Math.max(0, total - COLLAPSED_LINES);
  return <div className={styles.outputBlock}>
    {label && <div className={styles.blockLabel}>{label}</div>}
    <pre className={`${styles.pre} ${collapsible && !expanded ? styles.preCollapsed : ''}`}>{text}</pre>
    {collapsible && <button type="button" className={styles.textButton}
      onClick={() => setExpanded(!expanded)}>{expanded ? '收起输出' : `展开剩余 ${remaining} 行`}</button>}
  </div>;
}

/** 原始结果/结果：清洗后是对象或数组时走 JSON token 视图，其余保持原 pre 行为。 */
function RawResultBlock({ operationId, text, label }: { operationId: string; text: string; label?: string }) {
  return isJsonObjectText(text)
    ? <JsonResultBlock operationId={operationId} text={text} label={label} />
    : <OutputBlock operationId={operationId} text={text} label={label} />;
}

function useOutputExpansion(operationId: string): [boolean, (value: boolean) => void] {
  // 展开态按 operationId 存在模块级 Map，父级事件更新/重挂后仍保留。
  const [expanded, setExpandedState] = useState(() => outputExpanded(operationId));
  const setExpanded = (value: boolean) => {
    setOutputExpanded(operationId, value);
    setExpandedState(value);
  };
  return [expanded, setExpanded];
}

function hostnameFromUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
    return parsed.hostname.replace(/^www\./, '') || undefined;
  } catch {
    const stripped = url.replace(/^https?:\/\//i, '').split('/')[0];
    return stripped || undefined;
  }
}

function HitList({ hits, empty }: { hits: ToolDetailHit[]; empty: string }) {
  if (hits.length === 0) return <p className={styles.empty}>{empty}</p>;
  return <ul className={styles.hitList}>
    {hits.map((hit, index) => {
      // 标题缺失时用 URL；本地命中只展示文件名，不暴露目录。
      const pathLabel = hit.path ? displayFileName(hit.path) : undefined;
      const title = hit.title ?? (hit.url ? hit.url : pathLabel) ?? '命中';
      const host = hostnameFromUrl(hit.url);
      return <li key={index}>
        <div className={styles.hitHead}>
          <strong>{title}</strong>
          {hit.line !== undefined && <span>第 {hit.line} 行</span>}
        </div>
        {hit.snippet && <div className={styles.hitSnippet}><SafeMarkdown content={hit.snippet} variant="compact" /></div>}
        {hit.url
          ? <a className={styles.hitLink} href={hit.url} target="_blank" rel="noreferrer noopener"
            aria-label={host ? `在新窗口打开 ${host}` : '在新窗口打开链接'}>
            {host && <span>{host}</span>}
            <ExternalLink size={12} aria-hidden="true" />
          </a>
          : pathLabel && pathLabel !== title ? <small>{pathLabel}</small> : null}
      </li>;
    })}
  </ul>;
}

/** T-177 / P2-1 / T-20261215-236：失败原因与下一步口径由 tool-detail-model 统一清洗，内联与检查器共用。 */
function ErrorFirst({ operation }: { operation: RuntimeOperation }) {
  const copy = buildToolFailureCopy(operation);
  return <section className={styles.errorBlock} role="alert">
    <CircleAlert size={18} aria-hidden="true" />
    <div>
      <strong>为什么失败</strong>
      <p>{copy.message}</p>
      <p className={styles.nextStep}>{copy.nextStep}</p>
    </div>
  </section>;
}

function ArtifactPreview({ artifacts, runId, dataSource }: { artifacts: ArtifactReference[]; runId: string; dataSource: ArtifactContentDataSource }) {
  if (artifacts.length === 0) return null;
  return <section className={styles.artifactSection}>
    <h3>产物</h3>
    {artifacts.map((artifact) => <div className={styles.artifactItem} key={artifact.artifactId}>
      <div className={styles.artifactHead}>
        <strong>{artifact.name}</strong>
        <small>{[artifact.artifactType, artifact.mimeType, sizeLabel(artifact.size)].filter(Boolean).join(' · ')}</small>
      </div>
      <ArtifactViewerShell artifact={artifact} runId={runId} dataSource={dataSource} embedded />
    </div>)}
  </section>;
}

/**
 * T-177：ask_user 结构化展示。题目、选项 label、单选/多选、状态与用户答案走人话；
 * 原始 JSON 只由调用方放在明确的折叠区。
 */
function AskUserSection({ snapshot }: { snapshot: AskUserSnapshotView }) {
  const labeled = askUserStatusLabel(snapshot.requestStatus);
  const answered = snapshot.answers.length > 0 || snapshot.requestStatus?.toUpperCase() === 'ANSWERED';
  const status = labeled ?? (answered ? '已回答' : undefined);
  return <section className={styles.section}>
    <h3>问题与回答</h3>
    {status && <dl className={styles.facts}>
      <div><dt>状态</dt><dd>{status}</dd></div>
    </dl>}
    {snapshot.questions.length === 0
      ? <p className={styles.empty}>没有可展示的问题结构。</p>
      : snapshot.questions.map((question, index) => <AskUserQuestionBlock key={question.id ?? `q-${index}`}
        question={question} index={index} answer={snapshot.answers.find((item) =>
          Boolean(question.id && item.questionId === question.id))} answered={answered} />)}
  </section>;
}

function AskUserQuestionBlock({ question, index, answer, answered }: {
  question: AskUserQuestionView; index: number;
  answer?: AskUserSnapshotView['answers'][number]; answered: boolean;
}) {
  const optionIds = answer?.optionIds ?? [];
  const labels = optionIds.flatMap((optionId) => {
    const label = question.options.find((option) => option.id === optionId)?.label;
    return label ? [label] : [];
  });
  const text = answer?.text?.trim();
  const answerValue = [...labels, text].filter(Boolean).join('、');
  return <div className={styles.fileGroup}>
    <div className={styles.fileHead}>
      <strong>{question.header ?? `第 ${index + 1} 题`}</strong>
      <small>{[question.multiSelect ? '多选' : '单选', question.allowOther ? '可自由填写' : undefined]
        .filter(Boolean).join(' · ')}</small>
    </div>
    <p className={styles.askQuestion}>{question.question}</p>
    {question.options.length > 0
      ? <div className={styles.generated}>
        <strong>选项</strong>
        <ul aria-label={`第 ${index + 1} 题选项`}>{question.options.map((option, optionIndex) => {
          const selected = Boolean(option.id && optionIds.includes(option.id));
          return <li key={option.id ?? `${option.label}-${optionIndex}`} className={styles.askOption}>
            <strong>{option.label}</strong>
            {option.description && <small>{option.description}</small>}
            {selected && <span className={styles.askSelected}>已选</span>}
          </li>;
        })}</ul>
      </div>
      : question.optionCount ? <p className={styles.notice}>共 {question.optionCount} 个选项（参数已截断，未记录具体文案）。</p> : null}
    <p className={styles.askAnswer}>
      <span>你的回答：</span>
      {answerValue || (answered ? '已提交（未记录具体选项）' : '未记录')}
    </p>
  </div>;
}

export interface ToolDetailPanelProps {
  operation: RuntimeOperation;
  runId: string;
  /** 所属 Run 状态：终态后不再把未收口的 RUNNING 操作显示为“执行中”。 */
  runStatus?: RunStatus;
  /** HITL 问题生命周期；终态覆盖源 Run 遗留的 WAITING_USER_INPUT。 */
  questionStatus?: UserInputStatus;
  artifacts?: ArtifactReference[];
  historical?: boolean;
  id?: string;
  /** 移动端由外层 Radix Dialog 提供 dialog 语义，面板根节点不再嵌套 dialog。 */
  sheet?: boolean;
  /** 迁移进唯一 host 的过程 tab：不渲染自身 header/关闭按钮与 Esc。 */
  embedded?: boolean;
  onClose(): void;
  artifactDataSource?: ArtifactContentDataSource;
}

/**
 * B 按需检查器：只消费 toolResult / presentation。
 * 失败先错误，旧 replay 不回退 observation，滚动态不伪造结果。
 */
export function ToolDetailPanel({
  operation, runId, runStatus, questionStatus, artifacts = [], historical = false, id, sheet = false, embedded = false,
  onClose, artifactDataSource: dataSource = artifactDataSource,
}: ToolDetailPanelProps) {
  const model = useMemo(() => buildToolDetailModel(operation), [operation]);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!embedded) closeRef.current?.focus({ preventScroll: true }); }, [embedded, operation.operationId]);
  useEffect(() => {
    if (embedded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [embedded, onClose]);

  const running = operation.state === 'RUNNING';
  const runSettled = runStatus === 'COMPLETED' || runStatus === 'FAILED' || runStatus === 'CANCELLED';
  const question = questionPresentation(operation, runStatus, questionStatus);
  const cancelled = question?.status === 'CANCELLED' || (operation.state === 'FAILED'
    && (/RUN_CANCELLED/i.test(operation.errorCode ?? '') || /RUN_CANCELLED|cancelled|canceled|已停止|取消/iu.test(operation.errorMessage ?? '')))
    || (running && runStatus === 'CANCELLED');
  const failed = operation.state === 'FAILED' && !cancelled;
  const terminalIncomplete = running && runSettled && runStatus !== 'CANCELLED';
  const displayRunning = running && !runSettled;
  const runningGoal = model.goal?.trim().replace(/[。！？!?；;，,…]$/u, '');
  const partial = operation.state === 'PARTIAL_SUCCESS';
  const hasRaw = Boolean(model.rawResult && model.rawResult.trim());
  const artifactList = artifacts;
  const renderArtifactPreview = artifactList.length > 0 && (model.family === 'artifact' || model.family === 'report' || model.family === 'image');
  const showRawFallback = !model.hasVisibleStructured && hasRaw && !failed && !running
    && model.family !== 'generic' && model.family !== 'mcp' && model.family !== 'ask-user'
    && !(model.family === 'edit' && model.edit && model.hasVisibleStructured);

  return <div className={`${styles.panel} ${embedded ? styles.embedded : ''}`} id={id} role={!embedded && !sheet ? 'dialog' : undefined} aria-label={!embedded && !sheet ? `${question?.label ?? model.title}详情` : undefined}>
    {!(embedded && question?.status === 'CANCELLED') && <header className={styles.header}>
      <div className={styles.headerCopy}>
        {!embedded && <span className={styles.eyebrow}>工具详情</span>}
        {!embedded && <h2>{question?.label ?? model.title}</h2>}
        <div className={styles.headerMeta}>
          <span className={`${styles.state} ${cancelled ? styles.stateCancelled : failed || terminalIncomplete ? styles.stateFailed : displayRunning ? styles.stateRunning : partial ? styles.statePartial : styles.stateSuccess}`}>
            {cancelled ? <Square size={13} aria-hidden="true" /> : failed || terminalIncomplete ? <CircleAlert size={13} aria-hidden="true" /> : displayRunning ? null : partial ? <AlertTriangle size={13} aria-hidden="true" /> : <CheckCircle2 size={13} aria-hidden="true" />}
            {cancelled ? '已停止' : terminalIncomplete ? '未完成' : runtimeOperationStateLabel(operation.state)}
          </span>
          {!failed && !cancelled && !terminalIncomplete && (running || hasRaw || operation.presentation) && model.goal && <span className={styles.goal}>{model.goal}</span>}
        </div>
      </div>
      {!embedded && <button ref={closeRef} type="button" className={styles.close} aria-label="关闭工具详情" title="关闭工具详情" onClick={onClose}><X size={18} /></button>}
    </header>}

    <div className={styles.body}>
      {cancelled && !question && <section className={styles.cancelledBlock} role="status">
        <Square size={16} aria-hidden="true" />
        <div><strong>已停止</strong><p>运行已停止，已收到结果已保留。</p></div>
      </section>}
      {failed && <ErrorFirst operation={operation} />}
      {terminalIncomplete && <section className={styles.emptyBlock} role="status">
        <strong>未完成</strong>
        <p>运行结束前这个工具还没有返回结果。</p>
      </section>}
      {partial && <section className={styles.warningBlock} role="status">
        <AlertTriangle size={16} aria-hidden="true" />
        <p>工具部分完成；已成功的内容保留，未完成项见下方说明。</p>
      </section>}

      {!failed && !cancelled && displayRunning && <section className={styles.runningBlock} role="status">
        <p>{runningGoal ? `运行中：${runningGoal}。` : '运行中。'}完成后显示结果。</p>
      </section>}

      {!failed && !cancelled && !running && !hasRaw && !operation.presentation && <section className={styles.emptyBlock}>
        <strong>{historical ? '无详细结果' : EMPTY_COPY}</strong>
        {historical && <p>{LEGACY_COPY}</p>}
      </section>}

      {!failed && !running && model.unknownPresentation && <section className={styles.warningBlock} role="status">
        <AlertTriangle size={16} aria-hidden="true" />
        <p>{UNKNOWN_PRESENTATION_COPY}</p>
      </section>}

      {!failed && !running && model.hasVisibleStructured && model.read && <section className={styles.section}>
        <h3>文件</h3>
        <dl className={styles.facts}>
          <div><dt>路径</dt><dd>{displayFileName(model.read.path)}</dd></div>
          {model.read.startLine !== undefined && <div><dt>起点</dt><dd>第 {model.read.startLine} 行</dd></div>}
          {model.read.lineCount !== undefined && <div><dt>读取行数</dt><dd>{model.read.lineCount} 行</dd></div>}
          {model.read.unchanged && <div><dt>状态</dt><dd>与上次同范围读取相同</dd></div>}
        </dl>
        {model.read.unchanged
          ? <p className={styles.notice}>{model.read.message ?? '文件与上次同范围读取时相同。'}</p>
          : model.read.content
            ? <pre className={styles.readPre} role="region" aria-label="读取内容" tabIndex={0}>{model.read.content}</pre>
            : <p className={styles.empty}>正文预览不可用；可打开文件库查看。</p>}
        {model.read.truncated && model.read.nextLine !== undefined && model.read.nextLine > 0
          && <p className={styles.truncated}>结果已截断；续读从第 {model.read.nextLine} 行开始。</p>}
      </section>}

      {!failed && !running && model.hasVisibleStructured && model.edit && <section className={styles.section}>
        <h3>{operation.toolName === 'workspace_write' ? '写入结果' : '编辑结果'}</h3>
        <dl className={styles.facts}>
          <div><dt>路径</dt><dd>{displayFileName(model.edit.path)}</dd></div>
          {model.edit.changeType && <div><dt>变更类型</dt><dd>{model.edit.changeType === 'created' ? '新建文件' : model.edit.changeType === 'unchanged' ? '内容未变化' : '已修改'}</dd></div>}
          {(model.edit.addedLines !== undefined || model.edit.removedLines !== undefined) && <div><dt>行变化</dt><dd>+{model.edit.addedLines ?? 0} −{model.edit.removedLines ?? 0}</dd></div>}
          {model.edit.contentSummary?.lines !== undefined && <div><dt>写入行数</dt><dd>{model.edit.contentSummary.lines} 行</dd></div>}
          {model.edit.bytes !== undefined && <div><dt>大小</dt><dd>{sizeLabel(model.edit.bytes)}</dd></div>}
          {model.edit.replacements !== undefined && <div><dt>替换次数</dt><dd>{model.edit.replacements} 次</dd></div>}
          {(model.edit.charsBefore !== undefined || model.edit.charsAfter !== undefined)
            && <div><dt>字符变化</dt><dd>{model.edit.charsBefore ?? '?'} → {model.edit.charsAfter ?? '?'}</dd></div>}
          {model.edit.registered !== undefined && <div><dt>登记状态</dt><dd>{model.edit.registered ? '已登记' : '未登记'}</dd></div>}
        </dl>
        {model.edit.files.filter((file) => Boolean(file.diff)).map((file, index) => <div className={styles.fileGroup} key={`${file.path ?? 'file'}-${index}`}>
          <div className={styles.fileHead}><strong>{file.path ? displayFileName(file.path) : `文件 ${index + 1}`}</strong>{file.status && <small>{file.status}</small>}</div>
          <DiffView content={file.diff!} fileName={file.path} truncated={model.edit?.diffTruncated}
            compact showFileHeader={false} />
        </div>)}
        {model.edit.files.every((file) => !file.diff) && model.edit.changeType === 'unchanged'
          && <div className={styles.emptyBlock}><strong>内容未变化</strong><p>这次写入与已有文件相同，没有生成 diff。</p></div>}
        {model.edit.files.every((file) => !file.diff) && model.edit.changeType !== 'unchanged'
          && <div className={styles.emptyBlock}><strong>{NO_DIFF_COPY}</strong><p>{[
            model.edit.changeType === 'created' ? '新建文件' : undefined,
            model.edit.contentSummary?.lines !== undefined ? `${model.edit.contentSummary.lines} 行` : undefined,
            model.edit.bytes !== undefined ? `${model.edit.bytes} 字节` : undefined,
            model.edit.replacements !== undefined ? `替换 ${model.edit.replacements} 处` : undefined,
            model.edit.charsBefore !== undefined || model.edit.charsAfter !== undefined
              ? `字符 ${model.edit.charsBefore ?? '?'} → ${model.edit.charsAfter ?? '?'}` : undefined,
          ].filter(Boolean).join(' · ') || '工具结果没有包含 diff 字段。'}</p></div>}
        {model.edit.diffTruncated && <p className={styles.truncated}>{DIFF_TRUNCATED_COPY}</p>}
        {hasRaw && <RawResultBlock operationId={`${operation.operationId}:raw`} text={model.rawResult!} label="原始结果" />}
      </section>}

      {!failed && !running && model.hasVisibleStructured && model.search && <section className={styles.section}>
        {model.search.deepSearch ? <>
          <h3>深度研究</h3>
          {model.search.deepSearch.summary
            && <SafeMarkdown content={model.search.deepSearch.summary} variant="answer" />}
          <dl className={styles.facts}>
            {model.search.deepSearch.sourceCount !== undefined && <div><dt>来源</dt><dd>{model.search.deepSearch.sourceCount} 个</dd></div>}
            {model.search.deepSearch.evidenceCount !== undefined && <div><dt>证据</dt><dd>{model.search.deepSearch.evidenceCount} 条</dd></div>}
          </dl>
          {model.search.deepSearch.artifacts.length > 0 && <div className={styles.generated}>
            <strong>产物</strong>
            <ul>{model.search.deepSearch.artifacts.map((artifact) => <li key={artifact}>{displayFileName(artifact)}</li>)}</ul>
          </div>}
        </> : model.search.globFiles !== undefined ? <>
          <h3>文件列表（{model.search.globFiles.length}）</h3>
          {model.search.pattern && <dl className={styles.facts}>
            <div><dt>模式</dt><dd>{model.search.pattern}</dd></div>
          </dl>}
          {model.search.globFiles.length === 0
            ? <p className={styles.empty}>{EMPTY_COPY}</p>
            : <ul className={styles.fileList}>{model.search.globFiles.map((file) => <li key={file}>{displayFileName(file)}</li>)}</ul>}
          {model.search.truncated && <p className={styles.truncated}>仅显示前 {model.search.globFiles.length} 个文件。</p>}
        </> : <>
          <h3>命中 {model.search.count ?? model.search.hits.length} 处</h3>
          <HitList hits={model.search.hits} empty="未找到匹配" />
          {model.search.skippedFiles !== undefined && model.search.skippedFiles > 0
            && <p className={styles.notice}>跳过 {model.search.skippedFiles} 个二进制/超限文件。</p>}
          {model.search.truncated && <p className={styles.truncated}>结果已截断，命中可能不完整。</p>}
        </>}
      </section>}

      {!failed && !running && model.hasVisibleStructured && model.code && <section className={styles.section}>
        <h3>执行输出</h3>
        <dl className={styles.facts}>
          {model.code.command && <div><dt>命令</dt><dd><code>{model.code.command}</code></dd></div>}
          {model.code.exitCode !== undefined && <div><dt>退出码</dt><dd>{model.code.exitCode}</dd></div>}
        </dl>
        {model.code.stdout && <OutputBlock operationId={`${operation.operationId}:stdout`} text={model.code.stdout} label="stdout" />}
        {model.code.stderr && <OutputBlock operationId={`${operation.operationId}:stderr`} text={model.code.stderr} label="stderr" />}
        {!model.code.stdout && !model.code.stderr && <p className={styles.empty}>{EMPTY_COPY}</p>}
        {model.code.generatedFiles.length > 0 && <div className={styles.generated}>
          <strong>生成文件</strong>
          <ul>{model.code.generatedFiles.map((file) => <li key={file}>{displayFileName(file)}</li>)}</ul>
        </div>}
      </section>}

      {!failed && !running && model.hasVisibleStructured && model.artifact && !renderArtifactPreview && <section className={styles.section}>
        <h3>文件</h3>
        <dl className={styles.facts}>
          {model.artifact.name && <div><dt>名称</dt><dd>{displayFileName(model.artifact.name)}</dd></div>}
          <div><dt>路径</dt><dd>{displayFileName(model.artifact.path)}</dd></div>
          {model.artifact.type && <div><dt>类型</dt><dd>{model.artifact.type}</dd></div>}
          {(model.artifact.bytes ?? model.artifact.size) !== undefined && <div><dt>大小</dt><dd>{sizeLabel(model.artifact.bytes ?? model.artifact.size)}</dd></div>}
          {model.artifact.registered !== undefined && <div><dt>登记状态</dt><dd>{model.artifact.registered ? '已登记' : '未登记'}</dd></div>}
          {model.artifact.created !== undefined && <div><dt>创建</dt><dd>{model.artifact.created ? '新建产物' : '已存在'}</dd></div>}
          {model.artifact.updated !== undefined && <div><dt>更新</dt><dd>{model.artifact.updated ? '已更新版本' : '无更新'}</dd></div>}
          {model.artifact.reason && <div><dt>原因</dt><dd>{model.artifact.reason}</dd></div>}
          {model.artifact.next && <div><dt>下一步</dt><dd>{model.artifact.next}</dd></div>}
        </dl>
      </section>}

      {!failed && !running && model.hasVisibleStructured && model.browser && <section className={styles.section}>
        <h3>页面</h3>
        <dl className={styles.facts}>
          {model.browser.command && <div><dt>动作</dt><dd><code>{model.browser.command}</code></dd></div>}
          {model.browser.ok !== undefined && <div><dt>结果</dt><dd>{model.browser.ok ? '执行成功' : '执行失败'}</dd></div>}
          {model.browser.title && <div><dt>标题</dt><dd>{model.browser.title}</dd></div>}
          {model.browser.url && <div><dt>URL</dt><dd>{model.browser.url}</dd></div>}
          {model.browser.exitCode !== undefined && <div><dt>退出码</dt><dd>{model.browser.exitCode}</dd></div>}
          {model.browser.durationMs !== undefined && <div><dt>耗时</dt><dd>{model.browser.durationMs} ms</dd></div>}
        </dl>
        {model.browser.notice && <p className={styles.notice}>{model.browser.notice}</p>}
        {model.browser.screenshot && <p className={styles.notice}>已生成页面截图，可在浏览器会话中查看。</p>}
        {model.browser.stdout && !model.browser.stdoutParsed
          && <OutputBlock operationId={`${operation.operationId}:stdout`} text={model.browser.stdout} label="stdout" />}
        {model.browser.stdout && model.browser.stdoutParsed && !model.browser.title && !model.browser.url && !model.browser.screenshot
          && <OutputBlock operationId={`${operation.operationId}:stdout`} text={model.browser.stdout} label="stdout" />}
        {model.browser.stderr && <OutputBlock operationId={`${operation.operationId}:stderr`} text={model.browser.stderr} label="stderr" />}
        {model.browser.truncated && <p className={styles.truncated}>输出已截断，已显示已收到的部分。</p>}
      </section>}

      {!failed && !running && model.family === 'ask-user' && (model.askUser
        ? <AskUserSection snapshot={question ? { ...model.askUser, requestStatus: question.status === 'CANCELLED' ? undefined : question.status } : model.askUser} />
        : <section className={styles.section}><h3>问题与回答</h3>
          <p className={styles.empty}>没有可展示的问题结构。</p></section>)}

      {!failed && !running && (renderArtifactPreview || (artifactList.length > 0 && (model.family === 'artifact' || model.family === 'report' || model.family === 'image'))) && <section className={styles.section}>
        <h3>预览与下载</h3>
        <ArtifactPreview artifacts={artifactList} runId={runId} dataSource={dataSource} />
      </section>}

      {!failed && !running && (model.family === 'generic' || model.family === 'mcp') && <section className={styles.section}>
        <h3>参数与结果</h3>
        {model.family === 'mcp' && (() => {
          const identity = parseMcpIdentity(operation.toolName);
          const param = mcpParameterSummary(operation);
          return <dl className={styles.facts}>
            <div><dt>服务</dt><dd>{identity.server ?? '未记录'}</dd></div>
            <div><dt>工具</dt><dd>{identity.tool ?? '未记录'}</dd></div>
            {param && <div><dt>参数摘要</dt><dd>{param}</dd></div>}
            {model.resultSummary && <div><dt>结果摘要</dt><dd>{model.resultSummary}</dd></div>}
          </dl>;
        })()}
        {model.family !== 'mcp' && <dl className={styles.facts}>
          {model.goal && <div><dt>参数摘要</dt><dd>{model.goal}</dd></div>}
          {model.resultSummary && <div><dt>结果摘要</dt><dd>{model.resultSummary}</dd></div>}
        </dl>}
        {hasRaw && <RawResultBlock operationId={`${operation.operationId}:raw`} text={model.rawResult!} label="结果" />}
        {!hasRaw && <p className={styles.empty}>{EMPTY_COPY}</p>}
      </section>}

      {!failed && !running && showRawFallback && model.family !== 'generic' && model.family !== 'mcp' && <section className={styles.section}>
        <h3>结果</h3>
        <RawResultBlock operationId={`${operation.operationId}:raw`} text={model.rawResult!} />
      </section>}

      {!failed && !running && model.truncated && <p className={styles.truncated}>{TRUNCATED_COPY}</p>}

      {!failed && !running && hasRaw && (model.family === 'ask-user'
        || (model.parseKind === 'json'
          && (model.family === 'generic' || model.family === 'mcp' || model.unknownPresentation))) &&
        <details className={styles.rawDetails}>
          <summary>{model.parseKind === 'json' ? '原始 JSON' : '原始数据'}</summary>
          <pre className={styles.pre}>{model.rawResult}</pre>
        </details>}
    </div>
  </div>;
}
