package com.adaima.onemap.config;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 前后端分离部署场景下的跨域访问白名单。
 *
 * @param allowedOrigins 允许访问业务接口的前端源地址
 */
@ConfigurationProperties(prefix = "application.cors")
public record CorsProperties(List<String> allowedOrigins) {

    public CorsProperties {
        allowedOrigins = allowedOrigins == null ? List.of() : List.copyOf(allowedOrigins);
    }
}
