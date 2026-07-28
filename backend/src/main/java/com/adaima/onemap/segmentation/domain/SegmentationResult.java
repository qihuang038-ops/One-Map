package com.adaima.onemap.segmentation.domain;

/**
 * 模型分割结果及其响应元数据。
 *
 * @param content GeoJSON 原始字节
 * @param contentType 响应媒体类型
 * @param model 实际调用的模型标识
 * @param prompt 首次请求使用的提示词
 */
public record SegmentationResult(byte[] content, String contentType, String model, String prompt) {
}
