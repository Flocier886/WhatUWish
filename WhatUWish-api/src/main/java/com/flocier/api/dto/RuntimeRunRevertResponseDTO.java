package com.flocier.api.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.io.Serial;
import java.io.Serializable;
import java.util.List;

/** REVERT 结果：本次新隐藏的 Run 标识与数量。 */
@Data
@Builder
@AllArgsConstructor
@NoArgsConstructor
public class RuntimeRunRevertResponseDTO implements Serializable {
    @Serial
    private static final long serialVersionUID = 1L;

    private List<String> revertedRunIds;
    private int count;
}
