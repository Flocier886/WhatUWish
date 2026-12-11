package com.flocier.test.auth;

import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.domain.user.model.query.UserAccountQuery;
import com.flocier.types.auth.UserRole;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.session.Configuration;
import org.junit.Assert;
import org.junit.Test;

import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * 解析真实 user_account mapper，验证管理端分页/计数/加锁语句能加载并生成预期 SQL。
 * 不连接数据库、不执行 SQL。
 */
public class UserAccountMapperXmlTest {

    private static final String RESOURCE = "mybatis/mapper/user_account_mapper.xml";
    private static final String DAO = "com.flocier.infrastructure.dao.IUserAccountDao.";

    @Test
    public void adminStatementsParseAndGenerateStableSql() throws Exception {
        Configuration configuration = new Configuration();
        try (InputStream input = getClass().getClassLoader().getResourceAsStream(RESOURCE)) {
            Assert.assertNotNull("missing mapper resource " + RESOURCE, input);
            new XMLMapperBuilder(input, configuration, RESOURCE, configuration.getSqlFragments()).parse();
        }

        Assert.assertNotNull(configuration.getMappedStatement(DAO + "selectPage"));
        Assert.assertNotNull(configuration.getMappedStatement(DAO + "countByQuery"));
        Assert.assertNotNull(configuration.getMappedStatement(DAO + "selectEnabledAdminsForUpdate"));

        Map<String, Object> parameters = new HashMap<>();
        parameters.put("query", UserAccountQuery.builder()
                .q("ali!%ce")
                .role(UserRole.ADMIN)
                .status(UserAccountStatus.ENABLED)
                .deleted(false)
                .limit(20)
                .offset(40)
                .build());

        String pageSql = configuration.getMappedStatement(DAO + "selectPage")
                .getBoundSql(parameters).getSql();
        Assert.assertTrue(pageSql, pageSql.contains("ORDER BY create_time DESC, user_id DESC"));
        Assert.assertTrue(pageSql, pageSql.contains("ESCAPE '!'"));
        Assert.assertTrue(pageSql, pageSql.contains("role = ?"));
        Assert.assertTrue(pageSql, pageSql.contains("status = ?"));
        Assert.assertTrue(pageSql, pageSql.contains("LIMIT ? OFFSET ?"));

        String countSql = configuration.getMappedStatement(DAO + "countByQuery")
                .getBoundSql(parameters).getSql();
        Assert.assertTrue(countSql, countSql.contains("COUNT(*)"));
        Assert.assertTrue(countSql, countSql.contains("deleted = ?"));

        String lockSql = configuration.getMappedStatement(DAO + "selectEnabledAdminsForUpdate")
                .getBoundSql(new HashMap<>()).getSql();
        Assert.assertTrue(lockSql, lockSql.contains("role = 'ADMIN'"));
        Assert.assertTrue(lockSql, lockSql.contains("status = 'ENABLED'"));
        Assert.assertTrue(lockSql, lockSql.contains("deleted = 0"));
        Assert.assertTrue(lockSql, lockSql.contains("FOR UPDATE"));
    }
}
