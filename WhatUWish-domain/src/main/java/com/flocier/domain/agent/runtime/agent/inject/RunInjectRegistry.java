package com.flocier.domain.agent.runtime.agent.inject;

import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ConcurrentMap;

/**
 * 进程内 mid-run guidance 队列，按 runId 隔离。
 *
 * <p>队列只保存待注入的短文本，不落库、不产生 SSE 事件；worker 结束时由执行策略注销，
 * 避免已结束 Run 的队列长期驻留。{@link ConcurrentLinkedQueue} 保证并发 offer/drain
 * 不丢消息、不重复交付；drain 一次取空当前可见元素，后续 offer 留给下一次 drain。</p>
 */
@Component
public class RunInjectRegistry {

    public static final String GUIDANCE_OPEN = "<system-reminder>";
    public static final String GUIDANCE_PREFIX = "mid-run guidance: ";
    public static final String GUIDANCE_CLOSE = "</system-reminder>";

    private final ConcurrentMap<String, ConcurrentLinkedQueue<String>> queues = new ConcurrentHashMap<>();

    /** 追加一条指导；空文本直接拒绝，长度校验由应用层负责。 */
    public void offer(String runId, String text) {
        if (!StringUtils.hasText(runId)) {
            throw new IllegalArgumentException("runId must not be blank");
        }
        if (!StringUtils.hasText(text)) {
            throw new IllegalArgumentException("guidance text must not be blank");
        }
        queues.computeIfAbsent(runId.trim(), key -> new ConcurrentLinkedQueue<>()).offer(text.trim());
    }

    /** 按提交顺序取空当前队列；没有队列时返回空列表。 */
    public List<String> drain(String runId) {
        if (!StringUtils.hasText(runId)) {
            return List.of();
        }
        ConcurrentLinkedQueue<String> queue = queues.get(runId.trim());
        if (queue == null) {
            return List.of();
        }
        List<String> drained = new ArrayList<>();
        String item;
        while ((item = queue.poll()) != null) {
            drained.add(item);
        }
        return drained;
    }

    /** Run 结束或派发失败时清除；重复调用幂等。 */
    public void remove(String runId) {
        if (StringUtils.hasText(runId)) {
            queues.remove(runId.trim());
        }
    }

    /** 仅用于诊断与测试，不作为受理条件。 */
    public int pending(String runId) {
        if (!StringUtils.hasText(runId)) {
            return 0;
        }
        ConcurrentLinkedQueue<String> queue = queues.get(runId.trim());
        return queue == null ? 0 : queue.size();
    }

    /** 指导文本必须以 system-reminder 包裹进入模型上下文。 */
    public static String formatGuidance(String text) {
        return GUIDANCE_OPEN + "\n" + GUIDANCE_PREFIX + text + "\n" + GUIDANCE_CLOSE;
    }
}
