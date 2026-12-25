#!/usr/bin/env python3
"""Collect failed testcase names from JUnit/Surefire XML into a plain-text file.

Usage: collect-failures.py <output-file> <xml-glob> [<xml-glob> ...]

Exit code is always 0 for a normal collection (including "no failures found");
the workflow uses the output as issue body context. A non-zero exit is only
returned when the output file itself cannot be written.
"""

from __future__ import annotations

import glob
import os
import sys
import xml.etree.ElementTree as ET


def testcase_name(testcase: ET.Element) -> str:
    classname = (testcase.attrib.get("classname") or "").strip()
    name = (testcase.attrib.get("name") or "").strip()
    if classname and name:
        return f"{classname}::{name}"
    return name or classname or "(unknown testcase)"


def collect(xml_files: list[str]) -> list[str]:
    failed: list[str] = []
    seen: set[str] = set()
    for path in xml_files:
        try:
            root = ET.parse(path).getroot()
        except (ET.ParseError, OSError) as exc:
            line = f"{path}: 无法解析报告 ({exc.__class__.__name__})"
            if line not in seen:
                seen.add(line)
                failed.append(line)
            continue
        for testcase in root.iter("testcase"):
            if testcase.find("failure") is None and testcase.find("error") is None:
                continue
            line = testcase_name(testcase)
            if line not in seen:
                seen.add(line)
                failed.append(line)
    return failed


def main(argv: list[str]) -> int:
    if len(argv) < 3:
        print("usage: collect-failures.py <output-file> <xml-glob> [...]", file=sys.stderr)
        return 2

    output_file = argv[1]
    patterns = argv[2:]
    xml_files: list[str] = []
    for pattern in patterns:
        xml_files.extend(sorted(glob.glob(pattern, recursive=True)))

    failures = collect(xml_files)
    os.makedirs(os.path.dirname(os.path.abspath(output_file)), exist_ok=True)
    with open(output_file, "w", encoding="utf-8") as handle:
        if failures:
            handle.write("\n".join(failures[:200]))
            if len(failures) > 200:
                handle.write(f"\n...（其余 {len(failures) - 200} 条见测试报告 artifact）")
            handle.write("\n")
        else:
            handle.write("（未解析到用例级失败；可能是编译/环境失败或测试在报告生成前中止，请查看 Actions 日志与测试报告 artifact）\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
