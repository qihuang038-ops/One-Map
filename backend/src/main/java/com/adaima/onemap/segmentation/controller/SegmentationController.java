package com.adaima.onemap.segmentation.controller;

import com.adaima.onemap.segmentation.domain.MapBounds;
import com.adaima.onemap.segmentation.domain.SegmentationResult;
import com.adaima.onemap.segmentation.service.CroplandSegmentationService;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/**
 * 提供地图框选影像的耕地分割 HTTP 接口。
 */
@RestController
@RequestMapping("/api/v1/segmentations")
public class SegmentationController {

    private final CroplandSegmentationService segmentationService;

    public SegmentationController(CroplandSegmentationService segmentationService) {
        this.segmentationService = segmentationService;
    }

    /**
     * 接收前端裁剪的地图影像及其经纬度边界，返回模型生成的 GeoJSON。
     * 响应禁止缓存，避免不同框选任务复用旧识别结果。
     *
     * @param image 地图框选影像
     * @param west 西侧经度
     * @param south 南侧纬度
     * @param east 东侧经度
     * @param north 北侧纬度
     * @return 带模型标识响应头的 GeoJSON 响应
     */
    @PostMapping(value = "/cropland", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<byte[]> segmentCropland(
            @RequestPart("image") MultipartFile image,
            @RequestParam double west,
            @RequestParam double south,
            @RequestParam double east,
            @RequestParam double north) {
        SegmentationResult result = segmentationService.segment(image, new MapBounds(west, south, east, north));
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(result.contentType()))
                .contentLength(result.content().length)
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.inline().filename("cropland-boundaries.geojson").build().toString())
                .header("X-Segmentation-Model", result.model())
                .body(result.content());
    }
}
