package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactAccessState;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactPreviewPolicy;
import org.junit.Assert;
import org.junit.Test;

public class ArtifactPreviewPolicyTest {

    @Test
    public void shouldDescribeOnlyAvailableMarkdownWithinBudget() {
        ArtifactPreviewDescriptor markdown = ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.bin", 128L);
        ArtifactPreviewDescriptor extensionFallback = ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, null, "REPORT.MD", 128L);

        Assert.assertEquals(ArtifactPreviewDescriptor.markdownV1(), markdown);
        Assert.assertEquals(ArtifactPreviewDescriptor.markdownV1(), extensionFallback);
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/json", "data.json", 128L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.NOT_FOUND, "text/markdown", "report.md", 128L));
    }

    @Test
    public void shouldFailClosedForMissingInvalidAndOversizedSizes() {
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md", null));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md", -1L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md",
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES + 1));
        Assert.assertNotNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md",
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES));
    }

    @Test
    public void shouldRequireExplicitAndMatchingProfilesForHtmlAndSlides() {
        Assert.assertEquals(ArtifactPreviewDescriptor.htmlV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html", "report.html", 128L,
                ArtifactPreviewDescriptor.htmlV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.htmlSlidesV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html+slides", "slides.html", 128L,
                ArtifactPreviewDescriptor.htmlSlidesV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html", "report.html", 128L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html", "report.html", 128L,
                ArtifactPreviewDescriptor.htmlSlidesV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html+slides", "slides.html", 128L,
                ArtifactPreviewDescriptor.htmlV1()));
    }
}
