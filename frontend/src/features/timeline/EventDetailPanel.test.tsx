import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { historySuccessReplay } from '@/mocks/runtime-fixtures';
import { EventDetailPanel } from './EventDetailPanel';

describe('EventDetailPanel', () => {
  it('展示支持决策的 tool observation', () => {
    const toolEvent = historySuccessReplay.events.find((event) => event.eventType === 'TOOL_RESULT');
    render(<EventDetailPanel event={toolEvent} />);
    expect(screen.getByText('Observation')).toBeInTheDocument();
    expect(screen.getByText(/48 条反馈/)).toBeInTheDocument();
  });

});
