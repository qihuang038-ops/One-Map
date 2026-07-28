package com.adaima.onemap.segmentation.domain;

/**
 * 地图框选范围，采用 WGS84 经纬度坐标。
 *
 * @param west 西侧经度
 * @param south 南侧纬度
 * @param east 东侧经度
 * @param north 北侧纬度
 */
public record MapBounds(double west, double south, double east, double north) {

    public MapBounds {
        if (west >= east || south >= north) {
            throw new IllegalArgumentException("地图框选范围无效");
        }
    }
}
