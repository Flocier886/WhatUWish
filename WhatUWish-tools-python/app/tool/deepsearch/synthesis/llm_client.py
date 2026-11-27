"""DeepSearch 单次来源综合的 OpenAI-compatible 客户端。

HTTP、鉴权与错误分类由 ``app.runtime.llm`` 共用实现；本模块只保留 DeepSearch
自己的错误码前缀和 ``DeepSearchWriter`` 协议。
"""

from __future__ import annotations

import logging
from typing import Protocol

import httpx

from app.runtime.llm import OpenAiCompatibleChatClient
from app.tool.deepsearch.settings import DeepSearchRuntimeSettings

logger = logging.getLogger(__name__)


class DeepSearchWriter(Protocol):
    def write(self, system_prompt: str, materials: str) -> str:
        """基于已抓取来源生成 Markdown；不得自行检索。"""


class OpenAiCompatibleDeepSearchWriter:
    def __init__(self, settings: DeepSearchRuntimeSettings, transport: httpx.BaseTransport | None = None) -> None:
        self._client = OpenAiCompatibleChatClient(
            settings,
            transport=transport,
            error_prefix="deep_search_writer",
            error_label="DeepSearch 自动综合",
            logger=logger,
        )

    def write(self, system_prompt: str, materials: str) -> str:
        return self._client.complete(system_prompt, materials)
