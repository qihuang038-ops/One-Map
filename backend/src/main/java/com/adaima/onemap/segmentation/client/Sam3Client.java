package com.adaima.onemap.segmentation.client;

import com.adaima.onemap.config.Sam3Properties;
import com.adaima.onemap.segmentation.exception.ModelServiceException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.multipart.MultipartFile;

/**
 * 封装 SAMGeo 文字分割接口协议及提示词回退策略。
 */
@Component
public class Sam3Client {

    private static final String SEGMENT_TEXT_PATH = "/segment/text";

    private final RestClient restClient;
    private final Sam3Properties properties;

    public Sam3Client(RestClient.Builder restClientBuilder, Sam3Properties properties) {
        this.properties = properties;
        var requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(properties.connectTimeout());
        requestFactory.setReadTimeout(properties.readTimeout());
        this.restClient = restClientBuilder
                .baseUrl(properties.baseUrl().toString())
                .requestFactory(requestFactory)
                .build();
    }

    /**
     * 使用给定提示词识别耕地；仅在模型明确返回“未找到对象”时使用英文提示词重试。
     * 网络错误、鉴权错误等其他异常直接上抛，避免重复无效请求。
     *
     * @param image 地图框选影像
     * @param prompt 首选提示词
     * @return 模型返回的 GeoJSON 原始字节
     */
    public byte[] segmentCropland(MultipartFile image, String prompt) {
        try {
            return requestTextSegmentation(image, prompt);
        } catch (ModelServiceException exception) {
            if (!prompt.equals(properties.prompt())
                    || properties.fallbackPrompt().isBlank()
                    || !isNoObjectsError(exception)) {
                throw exception;
            }
            try {
                return requestTextSegmentation(image, properties.fallbackPrompt());
            } catch (ModelServiceException fallbackException) {
                if (isNoObjectsError(fallbackException)) {
                    throw new ModelServiceException("框选区域内未识别到耕地，请调整范围后重试");
                }
                throw fallbackException;
            }
        }
    }

    private boolean isNoObjectsError(ModelServiceException exception) {
        return exception.getMessage().contains("No objects found");
    }

    private byte[] requestTextSegmentation(MultipartFile image, String prompt) {
        // 字段名必须与已部署 SAMGeo /segment/text 接口保持一致。
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", toImageResource(image));
        body.add("prompt", prompt);
        body.add("model_id", properties.modelId());
        body.add("backend", properties.backend());
        body.add("output_format", "geojson");
        body.add("confidence_threshold", Double.toString(properties.confidenceThreshold()));

        byte[] result = restClient.post()
                .uri(SEGMENT_TEXT_PATH)
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .body(body)
                .retrieve()
                .onStatus(HttpStatusCode::isError, (request, response) -> {
                    String details = new String(response.getBody().readAllBytes(), StandardCharsets.UTF_8);
                    throw new ModelServiceException("SAM3 服务调用失败：" + details);
                })
                .body(byte[].class);

        if (result == null || result.length == 0) {
            throw new ModelServiceException("SAM3 服务返回了空结果");
        }
        return result;
    }

    private ByteArrayResource toImageResource(MultipartFile image) {
        try {
            byte[] content = image.getBytes();
            String filename = image.getOriginalFilename() == null ? "map-selection.png" : image.getOriginalFilename();
            // Multipart 编码依赖资源文件名生成文件部分，默认 ByteArrayResource 不提供文件名。
            return new ByteArrayResource(content) {
                @Override
                public String getFilename() {
                    return filename;
                }
            };
        } catch (IOException exception) {
            throw new ModelServiceException("读取框选影像失败", exception);
        }
    }
}
