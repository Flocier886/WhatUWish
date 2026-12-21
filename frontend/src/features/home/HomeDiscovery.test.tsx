import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { HomeDiscovery } from './HomeDiscovery';
import { HOME_CATEGORIES, HOME_SUGGESTION_COUNT } from './homeDiscoveryData';

function renderDiscovery(onPickSuggestion = vi.fn()) {
  render(<HomeDiscovery onPickSuggestion={onPickSuggestion} />);
  return { onPickSuggestion };
}

function suggestionRows() {
  return within(screen.getByLabelText('建议提示')).getAllByRole('button');
}

describe('HomeDiscovery 分类与建议', () => {
  it('默认“研究”显示 4 条，分类 pill 有选中态，无“全部”且无区块标题', () => {
    renderDiscovery();
    const groups = screen.getByRole('group', { name: '任务分类' });
    const pills = within(groups).getAllByRole('button');
    expect(pills.map((pill) => pill.textContent)).toEqual(['研究', '写作', '数据', '代码与文件']);
    expect(within(groups).getByRole('button', { name: '研究' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(groups).getByRole('button', { name: '写作' })).toHaveAttribute('aria-pressed', 'false');
    // C5：aria-label 容器必须有有效 role（避免 aria-prohibited-attr）。
    expect(screen.getByRole('group', { name: '建议提示' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '全部' })).not.toBeInTheDocument();
    expect(screen.queryByText(/你可以让 Agent 做什么/)).not.toBeInTheDocument();
    expect(screen.queryByText(/按任务类型浏览/)).not.toBeInTheDocument();

    expect(suggestionRows().map((row) => row.textContent)).toEqual([
      '搜索最近一周的 AI 行业动态',
      '梳理一个 GitHub 仓库的结构',
      '核对一个说法并给出来源',
      '抓取一篇长文并总结',
    ]);
  });

  it('切换 4 个分类逐类只显示 4 条，累计 16 条且互不重复', async () => {
    const user = userEvent.setup();
    renderDiscovery();
    const collected: string[] = [];

    for (const category of HOME_CATEGORIES) {
      await user.click(screen.getByRole('button', { name: category.name }));
      expect(screen.getByRole('button', { name: category.name })).toHaveAttribute('aria-pressed', 'true');
      const rows = suggestionRows();
      expect(rows).toHaveLength(4);
      const labels = rows.map((row) => row.textContent ?? '');
      expect(labels).toEqual(category.suggestions.map((suggestion) => suggestion.label));
      // 每条建议是原生 button，含 17px 单色图标与 15px 右箭头。
      rows.forEach((row) => {
        const icons = row.querySelectorAll('svg');
        expect(icons).toHaveLength(2);
        expect(icons[0]).toHaveAttribute('width', '17');
        expect(icons[1]).toHaveAttribute('width', '15');
      });
      collected.push(...labels);
    }

    expect(collected).toHaveLength(HOME_SUGGESTION_COUNT);
    expect(HOME_SUGGESTION_COUNT).toBe(16);
    expect(new Set(collected).size).toBe(16);
  });

  it('切换分类只改本地建议，不调用 onPickSuggestion', async () => {
    const user = userEvent.setup();
    const { onPickSuggestion } = renderDiscovery();
    await user.click(screen.getByRole('button', { name: '数据' }));
    expect(onPickSuggestion).not.toHaveBeenCalled();
  });

  it('键盘左右键切换分类并移动焦点，Home/End 到首尾', async () => {
    const user = userEvent.setup();
    renderDiscovery();
    const groups = screen.getByRole('group', { name: '任务分类' });
    const research = within(groups).getByRole('button', { name: '研究' });
    research.focus();

    await user.keyboard('{ArrowRight}');
    expect(within(groups).getByRole('button', { name: '写作' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(groups).getByRole('button', { name: '写作' })).toHaveFocus();

    await user.keyboard('{End}');
    expect(within(groups).getByRole('button', { name: '代码与文件' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(groups).getByRole('button', { name: '代码与文件' })).toHaveFocus();

    await user.keyboard('{Home}');
    expect(within(groups).getByRole('button', { name: '研究' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(groups).getByRole('button', { name: '研究' })).toHaveFocus();
  });

  it('点击和 Enter 都只回传建议文案，不暴露发送能力', async () => {
    const user = userEvent.setup();
    const { onPickSuggestion } = renderDiscovery();
    const first = suggestionRows()[0];
    expect(first).toHaveAccessibleName('搜索最近一周的 AI 行业动态。填入输入框，不发送。');
    await user.click(first);
    expect(onPickSuggestion).toHaveBeenLastCalledWith('搜索最近一周的 AI 行业动态');

    const second = suggestionRows()[1];
    second.focus();
    await user.keyboard('{Enter}');
    expect(onPickSuggestion).toHaveBeenLastCalledWith('梳理一个 GitHub 仓库的结构');
    expect(onPickSuggestion).toHaveBeenCalledTimes(2);
  });

  it('无 Agent 时建议不禁用，显示真实说明并可重试', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const onRetry = vi.fn();
    render(<HomeDiscovery noAgent onPickSuggestion={onPick} onRetryAgents={onRetry} />);

    expect(screen.getByText('没有可用的 Agent')).toBeInTheDocument();
    suggestionRows().forEach((row) => expect(row).not.toBeDisabled());
    await user.click(suggestionRows()[0]);
    expect(onPick).toHaveBeenCalledWith('搜索最近一周的 AI 行业动态');
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
