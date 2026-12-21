import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { COMPOSER_FOCUS_EVENT } from '@/features/conversation/user-input';
import {
  clearContinuationEntry, clearHomeFocusAfterDelete, clearHomeReturn, consumeHomeFocusAfterDelete,
  peekContinuationEntry, peekHomeReturn, rememberHomeReturn, requestContinuationFocus,
  requestHomeFocusAfterDelete,
} from './resumeFocus';

afterEach(() => {
  document.body.innerHTML = '';
  clearHomeReturn();
  clearContinuationEntry();
  clearHomeFocusAfterDelete();
});

describe('首页返回状态', () => {
  it('只记录 scrollTop，peek 不消耗，clear 后消失', () => {
    rememberHomeReturn(180);
    expect(peekHomeReturn()).toEqual({ scrollTop: 180 });
    expect(peekHomeReturn()).toEqual({ scrollTop: 180 });
    clearHomeReturn();
    expect(peekHomeReturn()).toBeNull();
  });

  it('非法 scrollTop 收敛为 0，不写随机位置', () => {
    rememberHomeReturn(Number.NaN);
    expect(peekHomeReturn()).toEqual({ scrollTop: 0 });
  });
});

describe('T-280 删除活动会话后的首页焦点意图', () => {
  it('一次性消费，不重复触发', () => {
    requestHomeFocusAfterDelete();
    expect(consumeHomeFocusAfterDelete()).toBe(true);
    expect(consumeHomeFocusAfterDelete()).toBe(false);
  });

  it('clear 丢弃未消费意图', () => {
    requestHomeFocusAfterDelete();
    clearHomeFocusAfterDelete();
    expect(consumeHomeFocusAfterDelete()).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });
});

describe('requestContinuationFocus', () => {
  it('终态进入复用输入框焦点事件，并保留进入意图供 ChatPage 跨页消费', () => {
    const listener = vi.fn();
    window.addEventListener(COMPOSER_FOCUS_EVENT, listener);
    try {
      requestContinuationFocus('terminal');
      expect(listener).toHaveBeenCalledTimes(1);
      expect(peekContinuationEntry()).toEqual({ intent: 'terminal' });
      clearContinuationEntry();
      expect(peekContinuationEntry()).toBeNull();
    } finally {
      window.removeEventListener(COMPOSER_FOCUS_EVENT, listener);
    }
  });

  it('运行中/等待回答意图记录对应 Run，且不写终态输入框焦点', () => {
    const listener = vi.fn();
    window.addEventListener(COMPOSER_FOCUS_EVENT, listener);
    try {
      requestContinuationFocus('waiting', 'run-waiting');
      expect(listener).not.toHaveBeenCalled();
      expect(peekContinuationEntry()).toEqual({ intent: 'waiting', runId: 'run-waiting' });
      requestContinuationFocus('running', 'run-running');
      expect(peekContinuationEntry()).toEqual({ intent: 'running', runId: 'run-running' });
    } finally {
      window.removeEventListener(COMPOSER_FOCUS_EVENT, listener);
    }
  });

  it('等待回答由 HITL Dock 接管，首页不抢焦', () => {
    const listener = vi.fn();
    window.addEventListener(COMPOSER_FOCUS_EVENT, listener);
    try {
      requestContinuationFocus('waiting', 'run-waiting');
      expect(listener).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(document.body);
    } finally {
      window.removeEventListener(COMPOSER_FOCUS_EVENT, listener);
    }
  });

  it('运行中进入把焦点送到对应 Run 的状态按钮', async () => {
    document.body.innerHTML = '<div data-run-id="run-1"><button data-run-summary>运行中</button></div>';
    requestContinuationFocus('running', 'run-1');

    await waitFor(() => expect(document.querySelector('[data-run-summary]')).toHaveFocus());
  });

  it('状态节点不是原生可聚焦元素时补 tabindex=-1 后聚焦', async () => {
    document.body.innerHTML = '<div data-run-id="run-2"><span role="status">运行中</span></div>';
    requestContinuationFocus('running', 'run-2');

    await waitFor(() => {
      const status = document.querySelector('[role="status"]');
      expect(status).toHaveAttribute('tabindex', '-1');
      expect(status).toHaveFocus();
    });
  });
});
