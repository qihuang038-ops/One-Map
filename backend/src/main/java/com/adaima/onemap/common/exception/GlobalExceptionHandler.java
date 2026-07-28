package com.adaima.onemap.common.exception;

import com.adaima.onemap.segmentation.exception.ModelServiceException;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * 将业务异常统一转换为 RFC 9457 Problem Detail 响应。
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(IllegalArgumentException.class)
    public ProblemDetail handleBadRequest(IllegalArgumentException exception, HttpServletRequest request) {
        return createProblem(HttpStatus.BAD_REQUEST, "请求参数错误", exception.getMessage(), request);
    }

    @ExceptionHandler(ModelServiceException.class)
    public ProblemDetail handleModelService(ModelServiceException exception, HttpServletRequest request) {
        return createProblem(HttpStatus.BAD_GATEWAY, "模型服务调用失败", exception.getMessage(), request);
    }

    @ExceptionHandler(Exception.class)
    public ProblemDetail handleUnexpected(Exception exception, HttpServletRequest request) {
        return createProblem(HttpStatus.INTERNAL_SERVER_ERROR, "服务器内部错误", "请稍后重试", request);
    }

    private ProblemDetail createProblem(
            HttpStatus status,
            String title,
            String detail,
            HttpServletRequest request) {
        // 稳定的错误结构便于前端统一读取 detail，并通过 code 进行日志检索。
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        problem.setInstance(URI.create(request.getRequestURI()));
        problem.setProperty("code", "ONEMAP-" + status.value());
        return problem;
    }
}
