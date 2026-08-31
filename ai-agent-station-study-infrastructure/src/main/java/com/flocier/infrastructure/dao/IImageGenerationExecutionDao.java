package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.ImageGenerationExecutionInputArtifactPO;
import com.flocier.infrastructure.dao.po.ImageGenerationExecutionPO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface IImageGenerationExecutionDao {
    int insert(ImageGenerationExecutionPO po);
    int insertInputs(List<ImageGenerationExecutionInputArtifactPO> inputs);
    int update(ImageGenerationExecutionPO po);
    ImageGenerationExecutionPO queryByToolInvocationId(String toolInvocationId);
    List<ImageGenerationExecutionInputArtifactPO> queryInputsByImageGenerationExecutionId(String imageGenerationExecutionId);
}
