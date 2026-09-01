# Contract: Compatibility Report

## Purpose

Defines how community skill packages are checked before becoming available.

## Request

```json
{
  "sourceId": "community-local",
  "packagePath": "D:/skills/chart-visualization",
  "trustLevel": "review-required",
  "requestedBy": "operator"
}
```

## Response: Compatible

```json
{
  "reportId": "report-id",
  "packageId": "community-local/chart-visualization",
  "sourceId": "community-local",
  "status": "compatible",
  "checkedAt": "2026-07-14T00:00:00Z",
  "recognizedFormat": "mixed",
  "normalizedSkillName": "chart-visualization",
  "missingRequiredFields": [],
  "unsupportedActions": [],
  "dependencyGaps": [],
  "securityFindings": [],
  "adaptationHints": [],
  "actionSummaries": [
    {
      "actionName": "generate",
      "actionType": "script",
      "runtime": "node",
      "description": "生成图表产物"
    }
  ],
  "referenceSummaries": [
    {
      "path": "references/generate_bar_chart.md",
      "summary": "柱状图生成说明"
    }
  ]
}
```

## Response: Adaptable

```json
{
  "reportId": "report-id",
  "packageId": "community-local/sql-analysis",
  "sourceId": "community-local",
  "status": "adaptable",
  "recognizedFormat": "scripts-yaml",
  "normalizedSkillName": "sql-analysis",
  "missingRequiredFields": ["scenario", "outputSchema"],
  "unsupportedActions": [],
  "dependencyGaps": ["requires local input fixture"],
  "securityFindings": [],
  "adaptationHints": [
    "Add scenario to skill.yaml.",
    "Add outputSchema for summarize action."
  ],
  "actionSummaries": [
    {
      "actionName": "summarize",
      "actionType": "script",
      "runtime": "python",
      "description": "汇总 SQL 指标说明"
    }
  ]
}
```

## Response: Rejected

```json
{
  "reportId": "report-id",
  "packageId": "community-local/unsafe-skill",
  "sourceId": "community-local",
  "status": "rejected",
  "recognizedFormat": "unknown",
  "normalizedSkillName": null,
  "missingRequiredFields": ["SKILL.md", "skill identity"],
  "unsupportedActions": [
    {
      "actionName": "run",
      "reason": "undeclared script path outside package root"
    }
  ],
  "dependencyGaps": [],
  "securityFindings": [
    {
      "severity": "high",
      "code": "path_escape",
      "message": "Script path escapes package root."
    }
  ],
  "adaptationHints": []
}
```

## Status Rules

- `compatible`: package can normalize into enabled `SkillDefinition` if source policy permits.
- `adaptable`: package can be shown to operators but cannot execute until fixed or adapted.
- `rejected`: package cannot be listed to agents or executed.

## Required Checks

- Instruction file exists and is readable.
- Identity fields can be determined.
- Version can be determined or safely defaulted.
- Action declarations are parseable.
- Paths stay under package root.
- Runtime categories are policy-allowed or reported as gaps.
- Required dependencies, credentials or local data are reported.
- Long references and assets are summarized, not injected.
