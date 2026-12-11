package com.flocier.domain.user.model.query;

import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.types.auth.UserRole;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 管理端账号分页查询条件。
 *
 * <p>{@code q} 必须是已经做过 LIKE 通配转义的字符串（服务层负责），仓储按字面量匹配。
 * {@code deleted} 取值固定为 true/false：管理端口径中省略参数等于只看未注销账号。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class UserAccountQuery {

    /** 登录名或昵称的包含匹配，调用方需先转义 {@code !}/{@code %}/{@code _}（SQL 使用 {@code ESCAPE '!'}）。 */
    private String q;
    private UserRole role;
    private UserAccountStatus status;
    @Builder.Default
    private boolean deleted = false;
    @Builder.Default
    private int limit = 20;
    @Builder.Default
    private long offset = 0L;
}
