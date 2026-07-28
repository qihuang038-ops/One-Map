package com.adaima.onemap;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/**
 * 省域资源“一张图”平台后端启动入口。
 */
@SpringBootApplication
@ConfigurationPropertiesScan
public class OneMapBackendApplication {

    /**
     * 启动 Spring Boot 应用。
     *
     * @param args 命令行参数
     */
    public static void main(String[] args) {
        SpringApplication.run(OneMapBackendApplication.class, args);
    }

}
