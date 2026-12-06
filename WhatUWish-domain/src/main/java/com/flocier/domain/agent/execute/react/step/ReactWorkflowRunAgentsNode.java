package com.flocier.domain.agent.execute.react.step;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionParser;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionResult;
import com.flocier.domain.agent.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import jakarta.annotation.Resource;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.ArrayList;

@Service
public class ReactWorkflowRunAgentsNode extends AbstractReactWorkflowNode {

    @Resource
    private ReActAgent reActAgent;
    @Resource
    private ReactFinalAnswerResolver reactFinalAnswerResolver;
    @Resource
    private ArtifactSelectionParser artifactSelectionParser;
    @Resource
    private ReactWorkflowFinishNode reactWorkflowFinishNode;

    @Override
    protected String doApply(ExecuteCommandEntity requestParameter, DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext) throws Exception {
        AgentContext agentContext = agentContext(dynamicContext);
        String reactResult = reActAgent.run(agentContext);
        // 冻结只属于主 ReAct 的轨迹；不再调用第二个模型生成 summary。
        agentContext.setReactMemorySnapshot(new ArrayList<>(agentContext.getMemory()));
        String finalAnswer = reactFinalAnswerResolver.resolve(agentContext);
        String answerSource = StringUtils.hasText(finalAnswer) ? finalAnswer : reactResult;
        ArtifactSelectionResult selection = artifactSelectionParser.parse(
                answerSource, agentContext.requireArtifactRuntimeRegistry());
        agentContext.setAttribute(ReactFinalAnswerResolver.FINAL_ARTIFACT_SELECTION_KEY, selection);
        // 终答与 RUN_COMPLETED.summary 只保留用户正文；$$$ 选择段仍由上面的 selection 承载。
        agentContext.setResult(selection.getSummaryText());
        return router(requestParameter, dynamicContext);
    }

    @Override
    public StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> get(ExecuteCommandEntity requestParameter, DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext) {
        return reactWorkflowFinishNode;
    }
}
