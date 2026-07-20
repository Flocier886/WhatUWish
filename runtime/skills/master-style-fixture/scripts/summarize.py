import json
import sys
from pathlib import Path


def main() -> None:
    payload = json.loads(sys.stdin.read() or "{}")
    arguments = payload.get("arguments") or {}
    text = str(arguments.get("text") or "master-style skill fixture")
    output_dir = Path("output")
    output_dir.mkdir(exist_ok=True)
    artifact_path = output_dir / "summary.txt"
    artifact_path.write_text(text[:200], encoding="utf-8")
    print(json.dumps({
        "status": "success",
        "summary": "Fixture script summarized the provided text.",
        "textLength": len(text),
        "artifactRefs": [
            {
                "path": str(artifact_path).replace("\\", "/"),
                "fileName": artifact_path.name,
                "producer": "master-style-fixture"
            }
        ]
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
