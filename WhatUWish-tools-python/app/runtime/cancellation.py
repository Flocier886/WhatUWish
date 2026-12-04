"""协作式取消令牌与 HTTP 断连观察工具。

Python 长工具大多是同步实现，线程无法安全强杀。路由包装在客户端断开时设置令牌，
工具在阶段边界、网络调用前后和写产物前检查令牌；已发出的第三方请求允许自然结束，
但其返回值必须丢弃。
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import contextmanager
from contextvars import ContextVar
from threading import Event, Lock
from typing import Any, Callable, Iterator

from app.runtime.errors import ToolExecutionError

logger = logging.getLogger(__name__)

_CURRENT: ContextVar["CancellationToken | None"] = ContextVar("tool_cancellation", default=None)


class CancellationToken:
    """线程与事件循环之间共享的取消信号。"""

    def __init__(self, reason: str = "调用方取消了工具执行。") -> None:
        self._cancelled = Event()
        self._reason = reason[:300]
        self._listeners: list[Callable[[], None]] = []
        self._listener_lock = Lock()

    def on_cancel(self, listener: Callable[[], None]) -> None:
        """注册取消回调；已取消时立即执行，用于终止可杀的本地进程。"""
        if listener is None:
            return
        with self._listener_lock:
            if not self._cancelled.is_set():
                self._listeners.append(listener)
                return
        listener()

    def remove_cancel_listener(self, listener: Callable[[], None]) -> None:
        """注销回调；长工具在一次阻塞调用结束后不应继续累积闭包。"""
        if listener is None:
            return
        with self._listener_lock:
            try:
                self._listeners.remove(listener)
            except ValueError:
                pass

    def cancel(self, reason: str | None = None) -> None:
        if reason:
            self._reason = reason[:300]
        self._cancelled.set()
        with self._listener_lock:
            listeners = list(self._listeners)
            self._listeners.clear()
        for listener in listeners:
            try:
                listener()
            except Exception as exc:  # pragma: no cover - 清理失败不覆盖取消状态
                logger.debug("cancellation listener failed: %s", type(exc).__name__)

    @property
    def is_cancelled(self) -> bool:
        return self._cancelled.is_set()

    @property
    def reason(self) -> str:
        return self._reason

    def raise_if_cancelled(self, error_code: str = "tool_cancelled") -> None:
        if self.is_cancelled:
            raise ToolExecutionError(error_code, self._reason)


async def watch_disconnect(
    request: Any,
    cancellation: CancellationToken,
    reason: str,
) -> None:
    """等待客户端断开；Starlette 的 receive 会挂起直到断开事件到达。"""
    try:
        while True:
            message = await request.receive()
            if message.get("type") == "http.disconnect":
                cancellation.cancel(reason)
                logger.info("python tool request disconnected; cancellation requested")
                return
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # pragma: no cover - 防御传输层已关闭
        logger.debug("disconnect watcher stopped: %s", type(exc).__name__)
        cancellation.cancel(reason)


async def wait_for_cancellation(cancellation: CancellationToken, timeout: float) -> bool:
    """在不忙等的情况下等待取消信号；返回 True 表示已取消。"""
    deadline = asyncio.get_running_loop().time() + timeout
    while not cancellation.is_cancelled:
        remaining = deadline - asyncio.get_running_loop().time()
        if remaining <= 0:
            return False
        await asyncio.sleep(min(0.1, remaining))
    return True


def ensure_not_cancelled(cancellation: CancellationToken | None, error_code: str) -> None:
    if cancellation is not None:
        cancellation.raise_if_cancelled(error_code)


@contextmanager
def bound_cancellation(cancellation: CancellationToken | None) -> Iterator[None]:
    """把令牌绑定到当前执行线程，供没有显式参数的下沉工具检查。"""
    token = _CURRENT.set(cancellation)
    try:
        yield
    finally:
        _CURRENT.reset(token)


def current_cancellation() -> CancellationToken | None:
    return _CURRENT.get()


def ensure_current_not_cancelled(error_code: str = "tool_cancelled") -> None:
    ensure_not_cancelled(current_cancellation(), error_code)
