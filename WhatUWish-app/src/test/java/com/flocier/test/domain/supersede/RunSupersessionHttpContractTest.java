package com.flocier.test.domain.supersede;

import com.flocier.api.response.Response;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeConflictException;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeValidationException;
import com.flocier.trigger.http.ApiExceptionHandler;
import org.junit.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

/** T-20261212-137：422 校验与 409 冲突的 HTTP 契约映射。 */
public class RunSupersessionHttpContractTest {

    private final ApiExceptionHandler handler = new ApiExceptionHandler();
    private final MockHttpServletResponse servletResponse = new MockHttpServletResponse();

    @Test
    public void invalidSupersedeRequestMapsTo422WithStableBusinessCode() {
        ResponseEntity<Response<Void>> response = handler.handleSupersedeValidation(
                new SupersedeValidationException("SUPERSEDE_MODE_INVALID", "仅支持 EDIT 或 REGENERATE"),
                servletResponse);

        assertEquals(422, response.getStatusCode().value());
        assertNotNull(response.getBody());
        assertEquals("SUPERSEDE_MODE_INVALID", response.getBody().getCode());
        assertEquals("仅支持 EDIT 或 REGENERATE", response.getBody().getInfo());
    }

    @Test
    public void alreadySupersededConflictExposesSupersededByRunId() {
        ResponseEntity<Response<Void>> response = handler.handleSupersedeConflict(
                SupersedeConflictException.alreadySuperseded("run-new"), servletResponse);

        assertEquals(409, response.getStatusCode().value());
        assertNotNull(response.getBody());
        assertEquals("RUN_ALREADY_SUPERSEDED", response.getBody().getCode());
        assertEquals("run-new", response.getBody().getError().getDetails().get("supersededByRunId"));
    }

    @Test
    public void notTailConflictExposesCurrentTailRunId() {
        ResponseEntity<Response<Void>> response = handler.handleSupersedeConflict(
                SupersedeConflictException.notTail("run-tail"), servletResponse);

        assertEquals(409, response.getStatusCode().value());
        assertEquals("SUPERSEDE_NOT_TAIL", response.getBody().getCode());
        assertEquals("run-tail", response.getBody().getError().getDetails().get("tailRunId"));
    }
}
