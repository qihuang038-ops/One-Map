package com.adaima.onemap.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;

/**
 * 集中提供访问外部服务所需的 HTTP 客户端构建器。
 */
@Configuration
public class HttpClientConfiguration {

    /**
     * 创建可由具体客户端继续配置的 RestClient 构建器。
     *
     * @return RestClient 构建器
     */
    @Bean
    public RestClient.Builder restClientBuilder() {
        return RestClient.builder();
    }
}
