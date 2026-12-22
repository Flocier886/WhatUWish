package com.flocier.domain.agent.image.cancel;

import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * 进程内活跃工作台图片生成执行的取消句柄登记表。
 *
 * <p>只登记正在执行的工作台 executionId；执行结束或异常退出时由生成入口注销。
 * 注册表不持久化：服务重启后残留的非终态记录没有活跃令牌，取消按显式 409 处理。</p>
 */
@Component
public class ImageWorkbenchCancellationRegistry {

    private final ConcurrentMap<String, ImageWorkbenchCancellationHandle> handles = new ConcurrentHashMap<>();

    /** 登记新执行的取消句柄；同一 executionId 已活跃时返回空由入口按请求冲突处理。 */
    public Optional<ImageWorkbenchCancellationHandle> register(String executionId) {
        if (!StringUtils.hasText(executionId)) {
            throw new IllegalArgumentException("executionId must not be blank");
        }
        String id = executionId.trim();
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle(id);
        return handles.putIfAbsent(id, handle) == null ? Optional.of(handle) : Optional.empty();
    }

    public Optional<ImageWorkbenchCancellationHandle> find(String executionId) {
        return StringUtils.hasText(executionId)
                ? Optional.ofNullable(handles.get(executionId.trim()))
                : Optional.empty();
    }

    /** 执行线程确认终态后标记并注销句柄；不存在的句柄为空操作。 */
    public void acknowledgeTerminal(String executionId, String status) {
        if (!StringUtils.hasText(executionId)) {
            return;
        }
        String id = executionId.trim();
        ImageWorkbenchCancellationHandle handle = handles.get(id);
        if (handle == null) {
            return;
        }
        handle.acknowledgeTerminal(status);
        handles.remove(id, handle);
    }

    /** 异常退出时无条件注销，避免残留可取消的幽灵句柄。 */
    public void remove(String executionId) {
        if (StringUtils.hasText(executionId)) {
            handles.remove(executionId.trim());
        }
    }
}
