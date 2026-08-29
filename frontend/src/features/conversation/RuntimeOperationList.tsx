import { ChevronDown, ChevronRight, CircleCheck, CircleDashed, CircleX, FileText, Search, Wrench } from 'lucide-react';
import { useState } from 'react';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { runtimeOperationStateLabel, runtimeToolLabel } from '@/domain/runtime/runtime-operation-copy';
import type { RuntimeWorkspaceTarget } from '@/features/runtime-workspace/runtime-workspace-target';
import styles from './RuntimeOperationList.module.css';

function StateIcon({ state }: { state: RuntimeOperation['state'] }) {
  if (state === 'RUNNING') return <CircleDashed className={styles.spinning} size={14} />;
  if (state === 'FAILED') return <CircleX size={14} />;
  return <CircleCheck size={14} />;
}

interface RuntimeOperationListProps {
  runId: string;
  operations: RuntimeOperation[];
  active?: boolean;
  selected?: RuntimeWorkspaceTarget;
  onSelect: (target: RuntimeWorkspaceTarget) => void;
}

function RichOperationItem({ runId, operation, selected, onSelect }: Omit<RuntimeOperationListProps, 'operations' | 'active'> & { operation: RuntimeOperation }) {
  const [manualStageOpen, setManualStageOpen] = useState<boolean>();
  const stagesOpen = manualStageOpen ?? operation.state === 'RUNNING';
  const target: RuntimeWorkspaceTarget = { kind: 'operation', runId, operationId: operation.operationId };
  const selectedOperation = selected?.runId === runId && 'operationId' in selected && selected.operationId === operation.operationId;
  const currentStage = operation.stages.at(-1);
  const isReport = operation.toolName === 'report_tool';
  const displayName = runtimeToolLabel(operation.toolName, true);
  const defaultSummary = isReport ? '正在整理受控材料并生成可交付报告' : '正在整理可验证的信息';

  return <li className={`${styles.timelineItem} ${styles.richItem} ${selectedOperation ? styles.selected : ''}`}>
    <span className={styles.timelineRail} aria-hidden="true"><span /></span>
    <div className={styles.itemSurface}>
      <div className={styles.itemMain}>
        <button type="button" className={styles.itemContent} onClick={() => onSelect(target)} aria-label={`查看${displayName}过程 ${operation.toolName}`}>
          <span className={styles.richIcon}>{isReport ? <FileText size={16} /> : <Search size={16} />}</span>
          <span className={styles.copy}>
            <strong>{displayName}</strong>
            <small>{currentStage?.summary || operation.argumentsSummary || defaultSummary}</small>
          </span>
          <span className={styles.state}><StateIcon state={operation.state} />{runtimeOperationStateLabel(operation.state)}</span>
        </button>
        {operation.stages.length > 0 && <button
          type="button"
          className={styles.stageToggle}
          aria-expanded={stagesOpen}
          aria-label={`${stagesOpen ? '收起' : '展开'}${displayName}的 ${operation.stages.length} 个阶段`}
          onClick={() => setManualStageOpen(!stagesOpen)}
        ><span>{operation.stages.length} 个阶段</span><ChevronDown size={14} /></button>}
      </div>
      {stagesOpen && operation.stages.length > 0 && <div className={styles.stageList}>
        {operation.stages.map((stage, index) => <button
          type="button"
          key={stage.stageId}
          className={selected?.kind === 'stage' && selected.stageId === stage.stageId ? styles.stageSelected : ''}
          onClick={() => onSelect({ kind: 'stage', runId, operationId: operation.operationId, stageId: stage.stageId })}
          aria-label={`查看阶段详情 ${stage.label}`}
        >
          <span className={styles.stageIndex}>{index + 1}</span>
          <span><strong>{stage.label}</strong><small>{stage.summary}</small></span>
          <ChevronRight size={14} />
        </button>)}
      </div>}
    </div>
  </li>;
}

export function RuntimeOperationList({ runId, operations, active = false, selected, onSelect }: RuntimeOperationListProps) {
  const [manualOpen, setManualOpen] = useState<boolean>();
  if (operations.length === 0) return null;

  const open = manualOpen ?? active;
  const succeeded = operations.filter((operation) => operation.state === 'SUCCEEDED').length;
  const partial = operations.filter((operation) => operation.state === 'PARTIAL_SUCCESS').length;
  const failed = operations.filter((operation) => operation.state === 'FAILED').length;
  const running = operations.find((operation) => operation.state === 'RUNNING');
  const latest = running ?? operations.at(-1)!;
  const summary = running
    ? `正在${latest.isRich ? runtimeToolLabel(latest.toolName, true) : runtimeToolLabel(latest.toolName)}`
    : `完成 ${succeeded + partial + failed} 项${partial ? `，${partial} 项部分完成` : ''}${failed ? `，${failed} 项未完成` : ''}`;

  return <section className={`${styles.processGroup} ${active ? styles.activeGroup : styles.completedGroup}`} aria-label="本次执行过程">
    <button type="button" className={styles.groupHeader} aria-expanded={open} aria-label={`${open ? '收起' : '展开'}执行过程，共调用 ${operations.length} 个工具`} onClick={() => setManualOpen(!open)}>
      <span className={styles.groupIcon}>{active ? <CircleDashed className={styles.spinning} size={15} /> : <CircleCheck size={15} />}</span>
      <span className={styles.groupCopy}><strong>{active ? '正在执行任务' : '执行过程'}</strong><small>{summary} · 共调用 {operations.length} 个工具</small></span>
      <span className={styles.groupHint}>{open ? '收起' : '展开'}</span>
      <ChevronDown className={styles.groupChevron} size={16} />
    </button>
    {open && <ol className={styles.timeline}>
      {operations.map((operation) => {
        if (operation.isRich) return <RichOperationItem key={operation.operationId} runId={runId} operation={operation} selected={selected} onSelect={onSelect} />;
        const target: RuntimeWorkspaceTarget = { kind: 'operation', runId, operationId: operation.operationId };
        const selectedOperation = selected?.runId === runId && selected.kind === 'operation' && selected.operationId === operation.operationId;
        return <li key={operation.operationId} className={`${styles.timelineItem} ${selectedOperation ? styles.selected : ''} ${operation.state === 'FAILED' ? styles.failed : ''}`}>
          <span className={styles.timelineRail} aria-hidden="true"><span /></span>
          <button type="button" className={styles.operationRow} onClick={() => onSelect(target)} aria-label={`查看工具详情 ${operation.toolName}`}>
            <span className={styles.operationIcon}><Wrench size={14} /></span>
            <span className={styles.copy}><strong>{runtimeToolLabel(operation.toolName)}</strong><small>{operation.argumentsSummary || operation.errorMessage || '工具调用'}</small></span>
            <span className={styles.state}><StateIcon state={operation.state} />{runtimeOperationStateLabel(operation.state)}</span>
            <ChevronRight size={14} />
          </button>
        </li>;
      })}
    </ol>}
  </section>;
}
