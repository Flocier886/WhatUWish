from typing import Any

from app.runtime.context import clip_text


def web_results_observation(query: str, results: list[dict[str, Any]]) -> str:
    """为真实搜索结果生成有预算的来源摘要。"""
    lines = [f"网页搜索查询：{query}", f"返回 {len(results)} 条候选结果：", ""]
    for index, item in enumerate(results, start=1):
        lines.append(f"{index}. {item.get('title')}")
        lines.append(f"   来源: {item.get('domain')} ({item.get('provider')})")
        lines.append(f"   URL: {item.get('url')}")
        lines.append(f"   摘要: {clip_text(str(item.get('snippet', '')), 180)}")
    lines.append("\n后续建议：优先用 web_fetch 阅读最相关、最可信的公开来源正文。")
    return clip_text("\n".join(lines), 2800)
