import httpx
from bs4 import BeautifulSoup

from app.runtime.context import DEFAULT_CONTENT_PREVIEW_LIMIT
from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool
from app.tools.observation import content_observation


class WebFetchTool(BasePythonTool):
    """抓取网页正文并抽取主要文本。"""

    name = "web_fetch"
    description = "抓取网页正文并提取主要文本内容。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            url = self.require_argument(request.arguments, "url")
            timeout = float(request.arguments.get("timeoutSeconds", 10))
            with httpx.Client(timeout=timeout, follow_redirects=True) as client:
                response = client.get(url)
                response.raise_for_status()

            soup = BeautifulSoup(response.text, "lxml")
            title = soup.title.get_text(strip=True) if soup.title else ""
            text = soup.get_text("\n", strip=True)
            normalized = "\n".join(line for line in text.splitlines() if line.strip())

            return self.success(
                output=f"网页标题: {title}\n{normalized[:DEFAULT_CONTENT_PREVIEW_LIMIT]}",
                llm_observation=content_observation(
                    title=f"已抓取网页：{title or url}",
                    path=url,
                    content=normalized,
                    limit=DEFAULT_CONTENT_PREVIEW_LIMIT,
                    next_step="如需更多网页内容，请根据 URL 重新抓取或缩小分析目标。",
                ),
                structured={
                    "url": url,
                    "title": title,
                    "content": normalized,
                },
                metadata={"statusCode": response.status_code},
            )
        except ToolExecutionError as exc:
            return self.failure(exc.error_code, exc.error_message)
        except httpx.HTTPError as exc:
            return self.failure("http_fetch_failed", str(exc))

