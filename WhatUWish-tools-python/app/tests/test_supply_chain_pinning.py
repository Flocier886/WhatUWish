"""T-20261217-307 / OM-03：发布供应链版本固定静态校验。"""

from __future__ import annotations

import json
import re
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[3]

EXACT_REQUIREMENT_RE = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)\s*==\s*([A-Za-z0-9!+_.-]+)$")
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$")
COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")


def test_python_requirements_are_exact_pinned_without_duplicates():
    requirements = PROJECT_ROOT / "WhatUWish-tools-python" / "requirements.txt"
    pins: dict[str, str] = {}
    for line_no, raw in enumerate(requirements.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = EXACT_REQUIREMENT_RE.fullmatch(line)
        assert match, f"requirements.txt:{line_no} 必须精确固定 name==version: {line}"
        normalized = re.sub(r"[-_.]+", "-", match.group(1).lower())
        assert normalized not in pins, f"requirements.txt:{line_no} 重复依赖: {match.group(1)}"
        assert SEMVER_RE.fullmatch(match.group(2)), f"requirements.txt:{line_no} 版本不明确: {line}"
        pins[normalized] = match.group(2)

    assert len(pins) >= 27
    assert ">=" not in requirements.read_text(encoding="utf-8")


def test_e2b_template_opencli_pins_and_extension_checksum():
    template = (
        PROJECT_ROOT
        / "WhatUWish-tools-python"
        / "scripts"
        / "e2b_template"
        / "template.py"
    ).read_text(encoding="utf-8")
    adapter_pkg = json.loads(
        (PROJECT_ROOT / "adapter-host" / "package.json").read_text(encoding="utf-8")
    )

    version = re.search(r'^_OPENCLI_VERSION\s*=\s*"([^"]+)"', template, re.MULTILINE)
    ext_version = re.search(
        r'^_OPENCLI_EXTENSION_VERSION\s*=\s*"([^"]+)"', template, re.MULTILINE
    )
    ext_sha = re.search(r'_OPENCLI_EXTENSION_SHA256\s*=\s*\(\s*"([^"]+)"\s*\)', template)
    assert version and SEMVER_RE.fullmatch(version.group(1))
    assert ext_version and SEMVER_RE.fullmatch(ext_version.group(1))
    assert ext_sha and SHA256_RE.fullmatch(ext_sha.group(1))

    assert "@latest" not in template
    assert "@jackwener/opencli@{_OPENCLI_VERSION}" in template
    assert "opencli-extension-v{_OPENCLI_EXTENSION_VERSION}.zip" in template
    assert "{_OPENCLI_EXTENSION_SHA256}" in template
    assert "manifest.version !== '{_OPENCLI_EXTENSION_VERSION}'" in template
    assert adapter_pkg["version"] == version.group(1)


def test_host_cli_pins_are_pinned_and_match_application_allow_list():
    manifest = json.loads(
        (PROJECT_ROOT / "tools" / "supply-chain" / "host-cli-pins.json").read_text(
            encoding="utf-8"
        )
    )
    application = (
        PROJECT_ROOT
        / "WhatUWish-app"
        / "src"
        / "main"
        / "resources"
        / "application.yml"
    ).read_text(encoding="utf-8")

    assert manifest["schemaVersion"] == 1
    commands = []
    for cli in manifest["clis"]:
        assert re.fullmatch(r"[A-Za-z0-9._-]+", cli["command"])
        assert SEMVER_RE.fullmatch(cli["version"])
        assert COMMIT_RE.fullmatch(cli["commit"])
        assert cli["repository"].startswith("https://github.com/")
        if cli.get("archiveSha256") is not None:
            assert SHA256_RE.fullmatch(cli["archiveSha256"])
        assert cli["versionArgs"] and all(
            re.fullmatch(r"[A-Za-z0-9._-]+", arg) for arg in cli["versionArgs"]
        )
        commands.append(cli["command"])

    allow_block = re.search(r"host-cli:\s*\n\s*enabled:[^\n]*\n\s*allow:\s*\n((?:\s+-\s+\S+\n?)+)", application)
    assert allow_block, "application.yml 未找到 host-cli.allow"
    allow = re.findall(r"-\s+(\S+)", allow_block.group(1))
    assert sorted(allow) == sorted(commands)


def test_maven_poms_have_no_floating_versions():
    poms = [PROJECT_ROOT / "pom.xml", *sorted(PROJECT_ROOT.glob("WhatUWish-*/pom.xml"))]
    assert len(poms) == 8
    for pom in poms:
        content = re.sub(r"<!--[\s\S]*?-->", "", pom.read_text(encoding="utf-8"))
        for value in re.findall(r"<version>([^<]+)</version>", content):
            version = value.strip()
            assert version, f"{pom}: 空 version"
            assert not re.search(r"(^|[^\w])(LATEST|RELEASE)([^\w]|$)", version), (
                f"{pom}: 浮动版本 {version}"
            )
            assert not version.endswith("+"), f"{pom}: 浮动版本 {version}"
            assert not re.search(r"[\[\]() ,]", version), f"{pom}: 区间版本 {version}"
