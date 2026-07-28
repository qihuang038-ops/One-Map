package com.adaima.onemap.config;

import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * SAM3 模型服务配置。
 *
 * @param baseUrl 模型服务根地址
 * @param modelId 模型标识
 * @param backend 推理后端
 * @param prompt 首选中文提示词
 * @param fallbackPrompt 未识别到目标时使用的回退提示词
 * @param confidenceThreshold 置信度阈值
 * @param connectTimeout 连接超时时间
 * @param readTimeout 推理响应超时时间
 */
@ConfigurationProperties(prefix = "application.sam3")
public record Sam3Properties(
        URI baseUrl,
        String modelId,
        String backend,
        String prompt,
        String fallbackPrompt,
        double confidenceThreshold,
        Duration connectTimeout,
        Duration readTimeout) {
}
