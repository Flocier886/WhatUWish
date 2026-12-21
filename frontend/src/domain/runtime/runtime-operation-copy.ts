import type { RuntimeOperation } from './runtime-operation';

const toolLabels: Record<string, string> = {
  skills_search: '查找技能',
  skill_view: '读取技能',
  workspace_list: '查看目录',
  workspace_glob: '查找文件',
  workspace_grep: '搜索内容',
  workspace_read: '读取文件',
  workspace_write: '写入文件',
  workspace_edit: '编辑文件',
  web_search: '搜索网页',
  web_fetch: '读取网页',
  code_execution: '执行 Python',
  code_interpreter: '多步代码分析',
  bash: '执行命令',
  host_cli: '调用本机命令',
  browser: '浏览器操作',
  agent_browser: '云端浏览器操作',
  canvas_publish: '发布 HTML 画布',
  get_html_canvas_guide: '读取画布指南',
  ask_user: '等待你回答',
  ask_question: '等待你回答',
  request_user_input: '等待你回答',
  document_generate: '生成文档',
  slides_generate: '生成演示文稿',
  excel_generator: '生成表格',
  chart_generator: '生成图表',
  checklist_generate: '生成清单',
  template_filler: '填充模板',
  document_template: '读取文档模板',
  theme_designer: '设计主题',
  artifact_save: '保存产物',
  artifact_read: '读取产物',
  artifact_list: '查看产物',
  artifact_delete: '删除产物',
};

export function runtimeToolLabel(toolName: string, rich = false): string {
  if (toolName === 'deep_search_tool') return '深度研究';
  if (toolName === 'report_tool') return '生成报告';
  if (toolName === 'image_generation_tool') return '生成图片';
  if (toolName === '工具详情') return '工具详情';
  return toolLabels[toolName]
    ?? (toolName.startsWith('mcp') ? 'MCP 工具' : rich ? '富工具执行' : '工具操作');
}

export function runtimeOperationStateLabel(state: RuntimeOperation['state']): string {
  return { RUNNING: '执行中', SUCCEEDED: '已完成', PARTIAL_SUCCESS: '部分完成', FAILED: '未完成' }[state];
}

export function runtimeAssociationLabel(association: RuntimeOperation['association']): string {
  return { PERSISTED: '已记录', INFERRED: '由历史关联', ORPHAN: '缺少关联上下文' }[association ?? 'ORPHAN'];
}

export function runtimeStageStatusLabel(status: string): string {
  return {
    running: '执行中',
    started: '执行中',
    in_progress: '执行中',
    pending: '等待中',
    queued: '等待中',
    completed: '已完成',
    succeeded: '已完成',
    success: '已完成',
    partial_success: '部分完成',
    verified: '已核验',
    failed: '未完成',
    cancelled: '已停止',
    canceled: '已停止',
  }[status.toLowerCase()] ?? status;
}
