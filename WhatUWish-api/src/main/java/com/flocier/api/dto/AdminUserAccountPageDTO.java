package com.flocier.api.dto;

import lombok.AllArgsConstructor;
import lombok.Data;

import java.util.List;

/** 管理端账号分页结果；total 与 items 使用同一过滤条件。 */
@Data
@AllArgsConstructor
public class AdminUserAccountPageDTO {
    private List<AdminUserAccountDTO> items;
    private int page;
    private int size;
    private long total;
}
