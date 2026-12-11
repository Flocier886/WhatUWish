import { FileText, Search, Table2, TerminalSquare, type LucideIcon } from 'lucide-react';

export type HomeCategoryId = 'research' | 'writing' | 'data' | 'code';

export interface HomeSuggestion {
  id: string;
  /** 行内 13px 文案，同时也是点击后填入 Composer 的任务文本。 */
  label: string;
}

export interface HomeCategory {
  id: HomeCategoryId;
  name: string;
  icon: LucideIcon;
  suggestions: HomeSuggestion[];
}

/**
 * 首页发现区的 4 类 16 条建议。
 * 文案逐字使用 T-20261210-97 卡片 §3；每条都必须能由现有工具执行，
 * 不出现 Plan / Subagent 等当前不可用的能力。
 */
export const HOME_CATEGORIES: HomeCategory[] = [
  {
    id: 'research',
    name: '研究',
    icon: Search,
    suggestions: [
      { id: 'research-1', label: '搜索最近一周的 AI 行业动态' },
      { id: 'research-2', label: '梳理一个 GitHub 仓库的结构' },
      { id: 'research-3', label: '核对一个说法并给出来源' },
      { id: 'research-4', label: '抓取一篇长文并总结' },
    ],
  },
  {
    id: 'writing',
    name: '写作',
    icon: FileText,
    suggestions: [
      { id: 'writing-1', label: '把这份材料整理成汇报' },
      { id: 'writing-2', label: '根据本周进展写周报' },
      { id: 'writing-3', label: '把讨论整理成会议纪要' },
      { id: 'writing-4', label: '把长文压缩成一页摘要' },
    ],
  },
  {
    id: 'data',
    name: '数据',
    icon: Table2,
    suggestions: [
      { id: 'data-1', label: '分析这份 CSV 里的异常' },
      { id: 'data-2', label: '对比两份表格的差异' },
      { id: 'data-3', label: '把数据做成图表' },
      { id: 'data-4', label: '汇总多份表格的关键指标' },
    ],
  },
  {
    id: 'code',
    name: '代码与文件',
    icon: TerminalSquare,
    suggestions: [
      { id: 'code-1', label: '阅读代码并说明模块职责' },
      { id: 'code-2', label: '根据需求写实现计划' },
      { id: 'code-3', label: '找出文件里的关键条款' },
      { id: 'code-4', label: '把多个文件合并成一份报告' },
    ],
  },
];

export const HOME_SUGGESTION_COUNT = HOME_CATEGORIES.reduce((total, category) => total + category.suggestions.length, 0);
