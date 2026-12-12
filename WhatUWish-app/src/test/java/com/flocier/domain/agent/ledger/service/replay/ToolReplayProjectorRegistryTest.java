package com.flocier.domain.agent.ledger.service.replay;

import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertSame;

/** T-20261212-146：专用投影器按工具名分派，未知工具仍由默认投影兜底。 */
public class ToolReplayProjectorRegistryTest {

    @Test
    public void dedicatedProjectorsWinAndUnknownToolsFallBackToDefault() {
        DefaultToolReplayProjector fallback = new DefaultToolReplayProjector();
        AskUserReplayProjector askUser = new AskUserReplayProjector(fallback);
        WorkspaceFileReplayProjector workspace = new WorkspaceFileReplayProjector(fallback);
        HostCliReplayProjector hostCli = new HostCliReplayProjector(fallback);
        BrowserReplayProjector browser = new BrowserReplayProjector(fallback);
        ToolReplayProjectorRegistry registry = new ToolReplayProjectorRegistry(
                List.of(fallback, askUser, workspace, hostCli, browser), fallback);

        assertSame(askUser, registry.resolve("ask_user"));
        assertSame(workspace, registry.resolve("workspace_edit"));
        assertSame(workspace, registry.resolve("workspace_read"));
        assertSame(hostCli, registry.resolve("host_cli"));
        assertSame(browser, registry.resolve("browser"));
        assertSame(browser, registry.resolve("agent_browser"));
        assertSame(fallback, registry.resolve("web_search"));
        assertSame(fallback, registry.resolve(null));
    }
}
