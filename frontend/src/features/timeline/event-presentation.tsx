import { Bot, Box, CircleCheck, CircleX, Cpu, Wrench, type LucideIcon } from 'lucide-react';
import type { RuntimeEvent, ToolProgressPayload, ToolResultPayload } from '@/domain/runtime/types';
import { presentDeepSearchProgress } from '@/features/deepsearch/presentation';

export interface EventPresentation { label: string; summary: string; icon: LucideIcon; tone: string }

export function presentEvent(event: RuntimeEvent): EventPresentation {
  switch (event.eventType) {
    case 'LLM_RESPONSE': return { label: '模型响应', summary: (event.payload as { text: string }).text, icon: Cpu, tone: 'timeline-llm' };
    case 'TOOL_RESULT': {
      const payload = event.payload as ToolResultPayload;
      const completed = payload.status === 'SUCCEEDED';
      const partial = payload.status === 'PARTIAL_SUCCESS';
      return {
        label: `工具 · ${payload.toolName}`,
        summary: `${completed ? '已完成' : partial ? '部分完成' : '失败'}：${payload.observation}`,
        icon: Wrench,
        tone: completed || partial ? 'timeline-tool' : 'timeline-failed',
      };
    }
    case 'TOOL_PROGRESS': {
      const payload = event.payload as ToolProgressPayload;
      const presentation = presentDeepSearchProgress(payload);
      return {
        label: presentation.label,
        summary: presentation.summary,
        icon: Wrench,
        tone: payload.status === 'failed' ? 'timeline-failed' : 'timeline-tool',
      };
    }
    case 'ARTIFACT_CREATED': return { label: '已登记 artifact', summary: (event.payload as { name: string; summary?: string }).summary ?? (event.payload as { name: string }).name, icon: Box, tone: 'timeline-artifact' };
    case 'RUN_COMPLETED': return { label: '运行完成', summary: (event.payload as { summary: string }).summary, icon: CircleCheck, tone: 'timeline-completed' };
    case 'RUN_FAILED': return { label: '运行失败', summary: (event.payload as { errorMessage: string }).errorMessage, icon: CircleX, tone: 'timeline-failed' };
    case 'RUN_STARTED': return { label: '运行开始', summary: (event.payload as { task: string }).task, icon: Bot, tone: 'timeline-running' };
    case 'RUN_STATUS': return { label: '运行状态', summary: (event.payload as { message?: string }).message ?? '状态已更新。', icon: Bot, tone: 'timeline-running' };
  }
}
