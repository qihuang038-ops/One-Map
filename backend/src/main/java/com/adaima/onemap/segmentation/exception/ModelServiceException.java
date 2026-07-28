package com.adaima.onemap.segmentation.exception;

/**
 * SAM3 服务不可用、响应异常或未返回有效结果时抛出的业务异常。
 */
public class ModelServiceException extends RuntimeException {

    public ModelServiceException(String message) {
        super(message);
    }

    public ModelServiceException(String message, Throwable cause) {
        super(message, cause);
    }
}
