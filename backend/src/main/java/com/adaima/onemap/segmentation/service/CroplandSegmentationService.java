package com.adaima.onemap.segmentation.service;

import com.adaima.onemap.config.Sam3Properties;
import com.adaima.onemap.segmentation.client.Sam3Client;
import com.adaima.onemap.segmentation.domain.MapBounds;
import com.adaima.onemap.segmentation.domain.SegmentationResult;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

/**
 * 负责耕地分割请求校验，并编排对 SAM3 模型服务的调用。
 */
@Service
public class CroplandSegmentationService {

    private static final Set<String> SUPPORTED_IMAGE_TYPES = Set.of(
            "image/jpeg",
            "image/png");

    private final Sam3Client sam3Client;
    private final Sam3Properties properties;

    public CroplandSegmentationService(Sam3Client sam3Client, Sam3Properties properties) {
        this.sam3Client = sam3Client;
        this.properties = properties;
    }

    /**
     * 对框选影像执行耕地分割。
     * 地理范围在领域对象构造时完成合法性校验，模型仍返回相对于影像的像素 GeoJSON。
     *
     * @param image 地图框选影像
     * @param bounds 影像对应的经纬度边界
     * @return 包含 GeoJSON 和模型元数据的分割结果
     */
    public SegmentationResult segment(MultipartFile image, MapBounds bounds) {
        validateImage(image);
        byte[] geoJson = sam3Client.segmentCropland(image, properties.prompt());
        return new SegmentationResult(geoJson, "application/geo+json", properties.modelId(), properties.prompt());
    }

    private void validateImage(MultipartFile image) {
        if (image.isEmpty()) {
            throw new IllegalArgumentException("框选影像不能为空");
        }
        if (!SUPPORTED_IMAGE_TYPES.contains(image.getContentType())) {
            throw new IllegalArgumentException("仅支持 PNG 或 JPEG 格式的框选影像");
        }
    }
}
