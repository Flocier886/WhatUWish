import { Bot, Box, CircleCheck, CircleX, Cpu, Wrench, type LucideIcon } from 'lucide-react';
import type { RuntimeEvent } from '@/domain/runtime/types';

export interface EventPresentation { label: string; summary: string; icon: LucideIcon; tone: string }

export function presentEvent(event: RuntimeEvent): EventPresentation {
  switch (event.eventType) {
    case 'LLM_RESPONSE': return { label: '模型响应', summary: (event.payload as { text: string }).text, icon: Cpu, tone: 'timeline-llm' };
    case 'TOOL_RESULT': { const payload = event.payload as { toolName: string; status: string; observation: string }; return { label: `工具 · ${payload.toolName}`, summary: `${payload.status === 'SUCCEEDED' ? '已完成' : '失败'}：${payload.observation}`, icon: Wrench, tone: payload.status === 'SUCCEEDED' ? 'timeline-tool' : 'timeline-failed' }; }
    case 'ARTIFACT_CREATED': return { label: '已登记 artifact', summary: (event.payload as { name: string; summary?: string }).summary ?? (event.payload as { name: string }).name, icon: Box, tone: 'timeline-artifact' };
    case 'RUN_COMPLETED': return { label: '运行完成', summary: (event.payload as { summary: string }).summary, icon: CircleCheck, tone: 'timeline-completed' };
    case 'RUN_FAILED': return { label: '运行失败', summary: (event.payload as { errorMessage: string }).errorMessage, icon: CircleX, tone: 'timeline-failed' };
    case 'RUN_STARTED': return { label: '运行开始', summary: (event.payload as { task: string }).task, icon: Bot, tone: 'timeline-running' };
    case 'RUN_STATUS': return { label: '运行状态', summary: (event.payload as { message?: string }).message ?? '状态已更新。', icon: Bot, tone: 'timeline-running' };
  }
}
