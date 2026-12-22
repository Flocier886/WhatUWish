package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.ImageGenerationExecutionInputArtifactPO;
import com.flocier.infrastructure.dao.po.ImageGenerationExecutionPO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface IImageGenerationExecutionDao {
    int insert(ImageGenerationExecutionPO po);
    int insertInputs(List<ImageGenerationExecutionInputArtifactPO> inputs);
    int update(ImageGenerationExecutionPO po);
    ImageGenerationExecutionPO queryByToolInvocationId(String toolInvocationId);

    /** 工作台按 executionId 幂等取消/状态读取；复用 XML 的 ImageGenerationExecutionMap 映射。 */
    @Select("SELECT * FROM image_generation_execution WHERE image_generation_execution_id = #{imageGenerationExecutionId}")
    @ResultMap("ImageGenerationExecutionMap")
    ImageGenerationExecutionPO queryByImageGenerationExecutionId(
            @Param("imageGenerationExecutionId") String imageGenerationExecutionId);

    List<ImageGenerationExecutionPO> queryPageByExecutionSourceAndSession(
            @Param("executionSource") String executionSource,
            @Param("sessionId") String sessionId,
            @Param("offset") int offset,
            @Param("limit") int limit
    );
    long countByExecutionSourceAndSession(
            @Param("executionSource") String executionSource,
            @Param("sessionId") String sessionId
    );
    List<ImageGenerationExecutionInputArtifactPO> queryInputsByImageGenerationExecutionId(String imageGenerationExecutionId);
}
