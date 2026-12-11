package com.flocier.test.auth.support;

import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.domain.user.model.query.UserAccountQuery;
import com.flocier.types.auth.UserRole;

import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

/** 账号测试替身；登录名唯一，update 以登录名为键覆盖。 */
public class InMemoryUserAccountRepository implements IUserAccountRepository {

    private final Map<String, UserAccount> accounts = new LinkedHashMap<>();

    @Override
    public Optional<UserAccount> findByLoginName(String loginName) {
        return Optional.ofNullable(accounts.get(loginName));
    }

    @Override
    public Optional<UserAccount> findByUserId(String userId) {
        return accounts.values().stream().filter(account -> account.getUserId().equals(userId)).findFirst();
    }

    @Override
    public boolean existsByLoginName(String loginName) {
        return accounts.containsKey(loginName);
    }

    @Override
    public long countAccounts() {
        return accounts.size();
    }

    @Override
    public void insert(UserAccount account) {
        if (accounts.containsKey(account.getLoginName())) {
            throw new IllegalStateException("duplicate login name");
        }
        accounts.put(account.getLoginName(), account);
    }

    @Override
    public void update(UserAccount account) {
        accounts.put(account.getLoginName(), account);
    }

    @Override
    public void updateLastLogin(String userId, Instant lastLoginAt) {
        findByUserId(userId).ifPresent(account -> account.recordLogin(lastLoginAt));
    }

    /**
     * 与 SQL 实现保持一致：先过滤后分页，排序固定 create_time DESC、user_id DESC。
     * 入参 q 已由服务层转义，这里先还原为字面量再做包含匹配。
     */
    @Override
    public List<UserAccount> findPage(UserAccountQuery query) {
        return filtered(query).stream()
                .sorted(Comparator.comparing(UserAccount::getCreatedAt,
                                Comparator.nullsLast(Comparator.<Instant>reverseOrder()))
                        .thenComparing(UserAccount::getUserId, Comparator.reverseOrder()))
                .skip(query.getOffset())
                .limit(query.getLimit())
                .toList();
    }

    @Override
    public long count(UserAccountQuery query) {
        return filtered(query).size();
    }

    @Override
    public List<UserAccount> findEnabledAdminsForUpdate() {
        return accounts.values().stream()
                .filter(account -> account.getRole() == UserRole.ADMIN)
                .filter(account -> account.getStatus() == UserAccountStatus.ENABLED)
                .filter(account -> !account.isDeleted())
                .toList();
    }

    private List<UserAccount> filtered(UserAccountQuery query) {
        String literal = query.getQ() == null ? null : unescapeLike(query.getQ()).toLowerCase(Locale.ROOT);
        boolean deleted = query.isDeleted();
        return accounts.values().stream()
                .filter(account -> account.isDeleted() == deleted)
                .filter(account -> query.getRole() == null || query.getRole() == account.getRole())
                .filter(account -> query.getStatus() == null || query.getStatus() == account.getStatus())
                .filter(account -> literal == null
                        || containsIgnoreCase(account.getLoginName(), literal)
                        || containsIgnoreCase(account.getNickname(), literal))
                .toList();
    }

    private boolean containsIgnoreCase(String value, String lowerCaseNeedle) {
        return value != null && value.toLowerCase(Locale.ROOT).contains(lowerCaseNeedle);
    }

    private String unescapeLike(String escaped) {
        StringBuilder literal = new StringBuilder(escaped.length());
        for (int i = 0; i < escaped.length(); i++) {
            char ch = escaped.charAt(i);
            if (ch == '!' && i + 1 < escaped.length()) {
                literal.append(escaped.charAt(++i));
            } else {
                literal.append(ch);
            }
        }
        return literal.toString();
    }
}
