package com.flocier.domain.agent.execute.react.step;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.agent.react.RawToolCallMarkerSanitizer;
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
        // 原始工具调用协议块不得进入终答/summary；先清洗再解析 $$$ 选择段，避免协议内容污染选择。
        String sanitizedAnswer = RawToolCallMarkerSanitizer.sanitize(answerSource);
        ArtifactSelectionResult selection = artifactSelectionParser.parse(
                sanitizedAnswer, agentContext.requireArtifactRuntimeRegistry());
        agentContext.setAttribute(ReactFinalAnswerResolver.FINAL_ARTIFACT_SELECTION_KEY, selection);
        // 终答与 RUN_COMPLETED.summary 只保留用户正文；$$$ 选择段仍由上面的 selection 承载。
        String summaryText = selection.getSummaryText();
        if (!StringUtils.hasText(summaryText)
                && RawToolCallMarkerSanitizer.containsMarker(answerSource)
                && !"max_step_reached".equals(agentContext.getFinishReason())) {
            // 正常完成但模型只输出协议标记：给出受控事实摘要，不伪造任务结论。
            summaryText = "运行已完成，但模型未返回可读的结论；已产生的文件与产物保留。";
        }
        agentContext.setResult(summaryText);
        return router(requestParameter, dynamicContext);
    }

    @Override
    public StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> get(ExecuteCommandEntity requestParameter, DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext) {
        return reactWorkflowFinishNode;
    }
}
