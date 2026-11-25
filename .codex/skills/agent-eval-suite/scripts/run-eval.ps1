param(
    [ValidateSet('offline', 'ci', 'smoke', 'capability', 'external', 'rag')]
    [string]$Mode = 'offline',
    [int]$Repeat = 1,
    [string]$Case = '',
    [string]$Output = '',
    [switch]$WriteRagBaseline,
    [switch]$AssertRagBaseline,
    [switch]$WriteMragBaseline,
    [switch]$AssertMragBaseline
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')
Push-Location $root

try {
    $offlineTests = @(
        'EvalSuiteSmokeTest',
        'EvalCaseSelectorTest',
        'EvalAssertionEngineTest',
        'EvalFlakeAnalyzerTest',
        'EvalBaselineWriterTest',
        'EnvironmentProbeTest',
        'HttpRubricJudgeTest',
        'GraderSelfTest',
        'RuntimeHttpEvalRunnerTest',
        'EvalRegressionComparatorTest',
        'EvalExternalManifestTest',
        'MragRecallEvaluatorTest',
        'RagRetrievalEvaluatorTest'
    ) -join ','

    $mavenArgs = @('-pl', 'WhatUWish-app', '-am', '-DskipTests=false')
    $reportRoot = if ($Output) { $Output } else { "target/eval-reports/$Mode" }

    switch ($Mode) {
        'offline' {
            $mavenArgs += "-Dtest=$offlineTests"
        }
        'ci' {
            $mavenArgs += "-Dtest=$offlineTests"
        }
        'smoke' {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8091/actuator/health' -TimeoutSec 5
            if ($health.status -ne 'UP') {
                throw 'Java 应用未就绪：http://127.0.0.1:8091/actuator/health 不是 UP'
            }
            $mavenArgs += @(
                '-Deval.runtime.live=true',
                "-Deval.repeat=$Repeat",
                "-Deval.output=$reportRoot",
                '-Dtest=RuntimeSmokeEvalTest'
            )
        }
        'capability' {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8091/actuator/health' -TimeoutSec 5
            if ($health.status -ne 'UP') {
                throw 'Java 应用未就绪：http://127.0.0.1:8091/actuator/health 不是 UP'
            }
            $mavenArgs += @(
                '-Deval.runtime.live=true',
                "-Deval.repeat=$Repeat",
                "-Deval.output=$reportRoot"
            )
            if ($Case) {
                $mavenArgs += "-Deval.case=$Case"
            }
            if ($env:EVAL_JUDGE_API_KEY) {
                $mavenArgs += @(
                    '-Deval.judge.enabled=true',
                    "-Deval.judge.baseUrl=$($env:EVAL_JUDGE_BASE_URL ?? 'http://127.0.0.1:3425')",
                    "-Deval.judge.model=$($env:EVAL_JUDGE_MODEL ?? 'workbuddy/deepseek-v4.1-flash')",
                    "-Deval.judge.apiKey=$env:EVAL_JUDGE_API_KEY"
                )
            }
            $mavenArgs += '-Dtest=RuntimeCapabilityEvalTest'
        }
        'external' {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8091/actuator/health' -TimeoutSec 5
            if ($health.status -ne 'UP') {
                throw 'Java 应用未就绪：http://127.0.0.1:8091/actuator/health 不是 UP'
            }
            $mavenArgs += @(
                '-Deval.runtime.live=true',
                "-Deval.repeat=$Repeat",
                "-Deval.output=$reportRoot"
            )
            if ($Case) {
                $mavenArgs += "-Deval.case=$Case"
            }
            if ($env:EVAL_JUDGE_API_KEY) {
                $mavenArgs += @(
                    '-Deval.judge.enabled=true',
                    "-Deval.judge.baseUrl=$($env:EVAL_JUDGE_BASE_URL ?? 'http://127.0.0.1:3425')",
                    "-Deval.judge.model=$($env:EVAL_JUDGE_MODEL ?? 'workbuddy/deepseek-v4.1-flash')",
                    "-Deval.judge.apiKey=$env:EVAL_JUDGE_API_KEY"
                )
            }
            $mavenArgs += '-Dtest=RuntimeExternalEvalTest'
        }
        'rag' {
            $mavenArgs += @(
                '-Dreactor.browser-relay.enabled=false',
                '-Dtest=RagRetrievalOfflineEvaluationTest,MragQrelsOfflineEvaluationTest'
            )
            if ($WriteRagBaseline) {
                $mavenArgs += '-Drag.eval.writeBaseline=true'
            }
            if ($AssertRagBaseline) {
                $mavenArgs += @(
                    '-Drag.eval.assertBaseline=true',
                    "-Drag.eval.baselineTolerance=$($env:EVAL_RAG_BASELINE_TOLERANCE ?? '0.05')"
                )
            }
            if ($WriteMragBaseline) {
                $mavenArgs += '-Dmrag.eval.writeBaseline=true'
            }
            if ($env:EVAL_MRAG_STAGES) {
                $mavenArgs += "-Dmrag.eval.stages=$($env:EVAL_MRAG_STAGES)"
            }
            if ($AssertMragBaseline) {
                $mavenArgs += @(
                    '-Dmrag.eval.assertBaseline=true',
                    "-Dmrag.eval.baselineTolerance=$($env:EVAL_MRAG_BASELINE_TOLERANCE ?? '0.05')"
                )
            }
        }
    }

    $mavenArgs += @('-Dsurefire.failIfNoSpecifiedTests=false', 'test', '-q')
    Write-Host "mode=$Mode repeat=$Repeat report=$reportRoot"
    & mvn @mavenArgs
    $offlineExit = $LASTEXITCODE
    if ($offlineExit -ne 0) {
        exit $offlineExit
    }

    if ($Mode -eq 'ci' -and $env:EVAL_CI_LIVE_SMOKE -eq 'true') {
        $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8091/actuator/health' -TimeoutSec 5
        if ($health.status -ne 'UP') {
            throw 'Java 应用未就绪：http://127.0.0.1:8091/actuator/health 不是 UP'
        }
        $liveReport = "$reportRoot-live"
        $smokeArgs = @(
            '-pl', 'WhatUWish-app', '-am', '-DskipTests=false',
            '-Deval.runtime.live=true',
            '-Deval.repeat=1',
            '-Deval.case=smoke.runtime-basic-answer,smoke.workspace-write-read,smoke.artifact-metadata-download',
            "-Deval.output=$liveReport",
            '-Dtest=RuntimeSmokeEvalTest',
            '-Dsurefire.failIfNoSpecifiedTests=false', 'test', '-q'
        )
        Write-Host "ci-live-smoke cases=3 report=$liveReport"
        & mvn @smokeArgs
        exit $LASTEXITCODE
    }
    exit 0
}
finally {
    Pop-Location
}
