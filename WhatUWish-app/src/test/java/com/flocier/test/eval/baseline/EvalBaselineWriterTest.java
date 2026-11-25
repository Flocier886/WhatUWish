package com.flocier.test.eval.baseline;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Path;
import java.util.List;

import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class EvalBaselineWriterTest {
    @Rule
    public TemporaryFolder temporaryFolder = new TemporaryFolder();

    @Test
    public void refusesToOverwriteBaselineWithDifferentFingerprint() throws Exception {
        Path baselineDir = temporaryFolder.newFolder("baselines").toPath();
        EvalBaselineWriter writer = new EvalBaselineWriter(new ObjectMapper());
        writer.write("smoke", List.of(result("env-a")), baselineDir);

        IllegalStateException exception = assertThrows(IllegalStateException.class,
                () -> writer.write("smoke", List.of(result("env-b")), baselineDir));

        assertTrue(exception.getMessage().contains("环境指纹不一致"));
    }

    @Test
    public void allowsExplicitFingerprintChange() throws Exception {
        Path baselineDir = temporaryFolder.newFolder("baselines-allowed").toPath();
        EvalBaselineWriter writer = new EvalBaselineWriter(new ObjectMapper());
        writer.write("smoke", List.of(result("env-a")), baselineDir);
        System.setProperty("eval.baseline.allowFingerprintChange", "true");
        try {
            writer.write("smoke", List.of(result("env-b")), baselineDir);
        } finally {
            System.clearProperty("eval.baseline.allowFingerprintChange");
        }

        assertTrue(java.nio.file.Files.exists(baselineDir.resolve("smoke.json")));
    }

    private EvalRunResult result(String fingerprint) {
        return new EvalRunResult(
                "smoke.basic",
                "smoke",
                "runtime",
                "P0",
                EvalLifecycleStatus.ACTIVE,
                EvalRunResult.Outcome.PASSED,
                List.of(),
                null,
                null,
                null,
                null,
                fingerprint,
                "git",
                "model",
                "prompt",
                "v1",
                1L,
                2L
        );
    }
}
