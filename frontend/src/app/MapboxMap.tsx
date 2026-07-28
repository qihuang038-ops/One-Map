"use client";

import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import type { FeatureCollection, Polygon } from "geojson";
import type { Map as MapboxInstance } from "mapbox-gl";

export type SegmentationStatus = "idle" | "selecting" | "processing" | "success" | "error";

type MapboxMapProps = {
  selectionRequestId?: number;
  onSegmentationStatusChange?: (status: SegmentationStatus) => void;
};

type SelectionRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type PointerPosition = {
  x: number;
  y: number;
};

type ScreenPoint = {
  x: number;
  y: number;
};

type RasterCropResult = {
  blob: Blob;
  width: number;
  height: number;
};

type GeographicBounds = {
  west: number;
  south: number;
  east: number;
  north: number;
};

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") || "http://localhost:9002";
const MIN_SELECTION_SIZE = 32;
const AOI_SOURCE_ID = "algorithm-aoi-selection";
const AOI_FILL_LAYER_ID = "algorithm-aoi-selection-fill";
const AOI_LINE_LAYER_ID = "algorithm-aoi-selection-line";
const CROPLAND_SOURCE_ID = "sam3-cropland-contours";
const CROPLAND_FILL_LAYER_ID = "sam3-cropland-contour-fill";
const CROPLAND_LINE_LAYER_ID = "sam3-cropland-contour-line";
const CROPLAND_AREA_LABEL_LAYER_ID = "sam3-cropland-area-label";
const RESULT_LAYER_IDS = [
  AOI_FILL_LAYER_ID,
  AOI_LINE_LAYER_ID,
  CROPLAND_FILL_LAYER_ID,
  CROPLAND_LINE_LAYER_ID,
  CROPLAND_AREA_LABEL_LAYER_ID,
];

function normalizeRect(start: PointerPosition, end: PointerPosition): SelectionRect {
  return {
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("地图影像截取失败"));
      }
    }, type);
  });
}

/**
 * 按页面中的框选范围裁剪 Mapbox 画布。
 * 浏览器画布可能受设备像素比影响，因此必须先换算到实际位图尺寸，避免提交给模型的影像发生偏移。
 */
async function cropMapCanvas(map: MapboxInstance, rect: SelectionRect): Promise<RasterCropResult> {
  const mapCanvas = map.getCanvas();
  const sourceBlob = await canvasToBlob(mapCanvas, "image/png");
  const bitmap = await createImageBitmap(sourceBlob);
  const scaleX = bitmap.width / mapCanvas.clientWidth;
  const scaleY = bitmap.height / mapCanvas.clientHeight;
  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = Math.max(1, Math.round(rect.width * scaleX));
  cropCanvas.height = Math.max(1, Math.round(rect.height * scaleY));
  const context = cropCanvas.getContext("2d");

  if (!context) {
    bitmap.close();
    throw new Error("浏览器无法处理框选影像");
  }

  context.drawImage(
    bitmap,
    Math.round(rect.left * scaleX),
    Math.round(rect.top * scaleY),
    cropCanvas.width,
    cropCanvas.height,
    0,
    0,
    cropCanvas.width,
    cropCanvas.height,
  );
  bitmap.close();
  return {
    blob: await canvasToBlob(cropCanvas, "image/png"),
    width: cropCanvas.width,
    height: cropCanvas.height,
  };
}

function asFeatureCollection(value: unknown): FeatureCollection | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { type?: unknown; features?: unknown };
  return candidate.type === "FeatureCollection" && Array.isArray(candidate.features)
    ? value as FeatureCollection
    : null;
}

/**
 * 兼容 SAMGeo 直接返回 GeoJSON，或将结果包装在 geojson、result、data 字段中的响应格式。
 */
function normalizeSamgeoGeoJson(value: unknown): FeatureCollection | null {
  const direct = asFeatureCollection(value);
  if (direct) return direct;
  if (!value || typeof value !== "object") return null;

  const envelope = value as Record<string, unknown>;
  for (const key of ["geojson", "result", "data"] as const) {
    const nested = asFeatureCollection(envelope[key]);
    if (nested) return nested;
  }
  return null;
}

/**
 * 将 SAM3 基于裁剪影像的像素坐标递归转换为地图经纬度坐标。
 * 图像纵坐标向下递增，而纬度向北递增，因此纬度换算需要从 north 向 south 反向插值。
 */
function transformPixelGeoJson(
  geoJson: FeatureCollection,
  bounds: GeographicBounds,
  imageSize: Pick<RasterCropResult, "width" | "height">,
): FeatureCollection {
  const mapCoordinates = (coordinates: unknown): unknown => {
    if (!Array.isArray(coordinates)) return coordinates;
    if (
      coordinates.length >= 2
      && typeof coordinates[0] === "number"
      && typeof coordinates[1] === "number"
    ) {
      const longitude = bounds.west + (coordinates[0] / imageSize.width) * (bounds.east - bounds.west);
      const latitude = bounds.north - (coordinates[1] / imageSize.height) * (bounds.north - bounds.south);
      return [longitude, latitude];
    }
    return coordinates.map(mapCoordinates);
  };

  return {
    ...geoJson,
    features: geoJson.features.map((feature) => ({
      ...feature,
      geometry: feature.geometry && "coordinates" in feature.geometry
        ? {
            ...feature.geometry,
            coordinates: mapCoordinates(feature.geometry.coordinates),
          }
        : feature.geometry,
    })),
  } as FeatureCollection;
}

function createAoiFeature(bounds: GeographicBounds): FeatureCollection<Polygon> {
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [[
            [bounds.west, bounds.south],
            [bounds.east, bounds.south],
            [bounds.east, bounds.north],
            [bounds.west, bounds.north],
            [bounds.west, bounds.south],
          ]],
        },
      },
    ],
  };
}

/**
 * 使用局部等距近似和鞋带公式计算环面积，适用于当前地图框选产生的小范围地块。
 */
function ringAreaSquareMeters(ring: unknown) {
  if (!Array.isArray(ring) || ring.length < 4) return 0;
  const coordinates = ring.filter(
    (coordinate): coordinate is [number, number] =>
      Array.isArray(coordinate)
      && typeof coordinate[0] === "number"
      && typeof coordinate[1] === "number",
  );
  if (coordinates.length < 4) return 0;

  const meanLatitude = coordinates.reduce((sum, [, latitude]) => sum + latitude, 0) / coordinates.length;
  const metersPerDegreeLatitude = 111_320;
  const metersPerDegreeLongitude = Math.cos((meanLatitude * Math.PI) / 180) * 111_320;
  let area = 0;

  for (let index = 0; index < coordinates.length; index += 1) {
    const [longitude1, latitude1] = coordinates[index];
    const [longitude2, latitude2] = coordinates[(index + 1) % coordinates.length];
    area += longitude1 * metersPerDegreeLongitude * (latitude2 * metersPerDegreeLatitude);
    area -= longitude2 * metersPerDegreeLongitude * (latitude1 * metersPerDegreeLatitude);
  }
  return Math.abs(area) / 2;
}

/** 计算 Polygon 或 MultiPolygon 的净面积，内环按孔洞从外环面积中扣除。 */
function geometryAreaSquareMeters(geometry: unknown) {
  const candidate = geometry as { type?: string; coordinates?: unknown } | null;
  if (candidate?.type === "Polygon" && Array.isArray(candidate.coordinates)) {
    const [outerRing, ...innerRings] = candidate.coordinates;
    return Math.max(
      0,
      ringAreaSquareMeters(outerRing)
        - innerRings.reduce((sum, ring) => sum + ringAreaSquareMeters(ring), 0),
    );
  }
  if (candidate?.type === "MultiPolygon" && Array.isArray(candidate.coordinates)) {
    return candidate.coordinates.reduce((total, polygon) => {
      if (!Array.isArray(polygon)) return total;
      const [outerRing, ...innerRings] = polygon;
      return total + Math.max(
        0,
        ringAreaSquareMeters(outerRing)
          - innerRings.reduce((sum, ring) => sum + ringAreaSquareMeters(ring), 0),
      );
    }, 0);
  }
  return 0;
}

function formatAreaLabel(areaSquareMeters: number) {
  if (!Number.isFinite(areaSquareMeters) || areaSquareMeters <= 0) return "";
  return areaSquareMeters >= 1_000_000
    ? `${(areaSquareMeters / 1_000_000).toFixed(2)} km²`
    : `${Math.round(areaSquareMeters).toLocaleString()} m²`;
}

/** 将面积写入要素属性，供 Mapbox 符号图层直接渲染标签。 */
function withAreaLabels(geoJson: FeatureCollection): FeatureCollection {
  return {
    ...geoJson,
    features: geoJson.features.map((feature) => ({
      ...feature,
      properties: {
        ...(feature.properties ?? {}),
        areaLabel: formatAreaLabel(geometryAreaSquareMeters(feature.geometry)),
      },
    })),
  };
}

function projectAoiCorner(map: MapboxInstance, bounds: GeographicBounds): ScreenPoint {
  const point = map.project([bounds.east, bounds.south]);
  return { x: point.x, y: point.y };
}

/** 清理一次识别创建的全部数据源和图层，保证重复运行时不会残留旧结果。 */
function clearCroplandContours(map: MapboxInstance) {
  if (map.getLayer(CROPLAND_AREA_LABEL_LAYER_ID)) map.removeLayer(CROPLAND_AREA_LABEL_LAYER_ID);
  if (map.getLayer(CROPLAND_LINE_LAYER_ID)) map.removeLayer(CROPLAND_LINE_LAYER_ID);
  if (map.getLayer(CROPLAND_FILL_LAYER_ID)) map.removeLayer(CROPLAND_FILL_LAYER_ID);
  if (map.getLayer(AOI_LINE_LAYER_ID)) map.removeLayer(AOI_LINE_LAYER_ID);
  if (map.getLayer(AOI_FILL_LAYER_ID)) map.removeLayer(AOI_FILL_LAYER_ID);
  if (map.getSource(CROPLAND_SOURCE_ID)) map.removeSource(CROPLAND_SOURCE_ID);
  if (map.getSource(AOI_SOURCE_ID)) map.removeSource(AOI_SOURCE_ID);
}

/** 地图样式发生重排后，将 AOI、识别面和面积标签恢复到最上层。 */
function ensureResultLayersOnTop(map: MapboxInstance) {
  for (const layerId of RESULT_LAYER_IDS) {
    if (map.getLayer(layerId)) map.moveLayer(layerId);
  }
}

/** 将 AOI 边界、耕地轮廓和面积标签作为独立图层加入地图。 */
function addCroplandContours(
  map: MapboxInstance,
  data: FeatureCollection,
  bounds: GeographicBounds,
) {
  clearCroplandContours(map);
  map.addSource(AOI_SOURCE_ID, {
    type: "geojson",
    data: createAoiFeature(bounds),
  });
  map.addLayer({
    id: AOI_FILL_LAYER_ID,
    type: "fill",
    source: AOI_SOURCE_ID,
    paint: {
      "fill-color": "#f59e0b",
      "fill-opacity": 0.12,
    },
  });
  map.addLayer({
    id: AOI_LINE_LAYER_ID,
    type: "line",
    source: AOI_SOURCE_ID,
    paint: {
      "line-color": "#f59e0b",
      "line-width": 2,
      "line-dasharray": [2, 2],
    },
  });
  map.addSource(CROPLAND_SOURCE_ID, { type: "geojson", data });
  map.addLayer({
    id: CROPLAND_FILL_LAYER_ID,
    type: "fill",
    source: CROPLAND_SOURCE_ID,
    paint: {
      "fill-color": "#0ea5e9",
      "fill-opacity": 0.42,
    },
  });
  map.addLayer({
    id: CROPLAND_LINE_LAYER_ID,
    type: "line",
    source: CROPLAND_SOURCE_ID,
    paint: {
      "line-color": "#0369a1",
      "line-opacity": 1,
      "line-width": 2,
    },
  });
  map.addLayer({
    id: CROPLAND_AREA_LABEL_LAYER_ID,
    type: "symbol",
    source: CROPLAND_SOURCE_ID,
    layout: {
      "text-field": ["get", "areaLabel"],
      "text-size": 13,
      "text-font": ["Open Sans Semibold", "Arial Unicode MS Bold"],
      "text-anchor": "bottom",
      "text-offset": [0, -0.7],
    },
    paint: {
      "text-color": "#075985",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.5,
    },
  });
  ensureResultLayersOnTop(map);
}

export default function MapboxMap({
  selectionRequestId = 0,
  onSegmentationStatusChange,
}: MapboxMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapboxInstance | null>(null);
  const dragStartRef = useRef<PointerPosition | null>(null);
  const lastSelectionRequestRef = useRef(0);
  const [isReady, setIsReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const [status, setStatus] = useState<SegmentationStatus>("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null);
  const [resultBounds, setResultBounds] = useState<GeographicBounds | null>(null);
  const [clearButtonPosition, setClearButtonPosition] = useState<ScreenPoint | null>(null);
  const token = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN?.trim();

  const updateStatus = (nextStatus: SegmentationStatus, message = "") => {
    setStatus(nextStatus);
    setStatusMessage(message);
    onSegmentationStatusChange?.(nextStatus);
  };

  /** 初始化地图实例；preserveDrawingBuffer 用于后续读取当前底图画布并裁剪框选影像。 */
  useEffect(() => {
    if (!containerRef.current || !token || mapRef.current) return;

    let cancelled = false;

    void import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelled || !containerRef.current) return;

      mapboxgl.accessToken = token;
      const map = new mapboxgl.Map({
        container: containerRef.current,
        style: "mapbox://styles/mapbox/satellite-streets-v12",
        center: [119.706, 30.237],
        zoom: 13.2,
        pitch: 0,
        attributionControl: false,
        preserveDrawingBuffer: true,
      });
      mapRef.current = map;

      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
      map.addControl(new mapboxgl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");
      map.addControl(new mapboxgl.AttributionControl({ compact: true }), "bottom-right");

      map.on("load", () => {
        if (!cancelled) setIsReady(true);
      });

      map.on("error", (event) => {
        const message = event.error?.message || "Mapbox basemap failed to load";
        if (/token|unauthorized|401|403/i.test(message)) {
          setMapError("底图暂不可用");
        }
      });
    }).catch(() => {
      setMapError("底图暂不可用");
    });

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [token]);

  /** 每次收到新的运行信号时清除上次结果，并进入一次新的地图框选流程。 */
  useEffect(() => {
    if (!selectionRequestId || selectionRequestId === lastSelectionRequestRef.current || !isReady) return;
    lastSelectionRequestRef.current = selectionRequestId;
    dragStartRef.current = null;
    setSelectionRect(null);
    if (mapRef.current) clearCroplandContours(mapRef.current);
    setResultBounds(null);
    setClearButtonPosition(null);
    updateStatus("selecting", "请在地图上拖拽框选需要识别的区域");
  }, [isReady, selectionRequestId]);

  /** AOI 固定在地理坐标上，地图移动或缩放时仅重新投影取消按钮的屏幕位置。 */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !resultBounds) return;

    const updateClearButtonPosition = () => {
      setClearButtonPosition(projectAoiCorner(map, resultBounds));
    };
    updateClearButtonPosition();
    map.on("move", updateClearButtonPosition);
    map.on("zoom", updateClearButtonPosition);
    map.on("resize", updateClearButtonPosition);
    return () => {
      map.off("move", updateClearButtonPosition);
      map.off("zoom", updateClearButtonPosition);
      map.off("resize", updateClearButtonPosition);
    };
  }, [resultBounds]);

  const getPointerPosition = (event: ReactPointerEvent<HTMLDivElement>): PointerPosition => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
      y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
    };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || status !== "selecting") return;
    const start = getPointerPosition(event);
    dragStartRef.current = start;
    setSelectionRect({ left: start.x, top: start.y, width: 0, height: 0 });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || status !== "selecting") return;
    setSelectionRect(normalizeRect(dragStartRef.current, getPointerPosition(event)));
  };

  const handlePointerUp = async (event: ReactPointerEvent<HTMLDivElement>) => {
    const map = mapRef.current;
    const start = dragStartRef.current;
    if (!map || !start || status !== "selecting") return;

    const rect = normalizeRect(start, getPointerPosition(event));
    dragStartRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);

    if (rect.width < MIN_SELECTION_SIZE || rect.height < MIN_SELECTION_SIZE) {
      setSelectionRect(null);
      setStatusMessage("框选范围太小，请重新拖拽选择");
      return;
    }

    setSelectionRect(rect);
    updateStatus("processing", "正在调用 SAM3 识别耕地...");

    try {
      // 等待框选遮罩完成一次重绘，确保截图读取的是稳定的底图画布。
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const image = await cropMapCanvas(map, rect);
      const northWest = map.unproject([rect.left, rect.top]);
      const southEast = map.unproject([rect.left + rect.width, rect.top + rect.height]);
      const geographicBounds: GeographicBounds = {
        west: northWest.lng,
        north: northWest.lat,
        east: southEast.lng,
        south: southEast.lat,
      };
      const formData = new FormData();
      formData.append("image", image.blob, "map-selection.png");
      formData.append("west", geographicBounds.west.toString());
      formData.append("north", geographicBounds.north.toString());
      formData.append("east", geographicBounds.east.toString());
      formData.append("south", geographicBounds.south.toString());

      const response = await fetch(`${API_BASE_URL}/api/v1/segmentations/cropland`, {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const problem = await response.json().catch(() => null) as { detail?: string } | null;
        throw new Error(problem?.detail || `识别请求失败（${response.status}）`);
      }

      const rawResult = await response.json() as unknown;
      const pixelGeoJson = normalizeSamgeoGeoJson(rawResult);
      if (!pixelGeoJson || pixelGeoJson.features.length === 0) {
        throw new Error("框选区域内未识别到耕地，请调整范围后重试");
      }
      const geographicGeoJson = withAreaLabels(
        transformPixelGeoJson(pixelGeoJson, geographicBounds, image),
      );
      addCroplandContours(map, geographicGeoJson, geographicBounds);
      setResultBounds(geographicBounds);
      setClearButtonPosition(projectAoiCorner(map, geographicBounds));
      setSelectionRect(null);
      updateStatus(
        "success",
        `SAM3 耕地识别完成，已圈出 ${geographicGeoJson.features.length} 个区域`,
      );
    } catch (error) {
      setSelectionRect(null);
      updateStatus("error", error instanceof Error ? error.message : "耕地识别失败，请重试");
    }
  };

  const cancelSelection = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    dragStartRef.current = null;
    setSelectionRect(null);
    updateStatus("idle");
  };

  const clearMapResults = () => {
    const map = mapRef.current;
    if (map) clearCroplandContours(map);
    setResultBounds(null);
    setClearButtonPosition(null);
    updateStatus("idle");
  };

  if (!token) return <div className="analysis-map mapbox-map-shell" />;

  return (
    <div className="analysis-map mapbox-map-shell">
      <div className="mapbox-map-canvas" ref={containerRef} />
      {resultBounds && clearButtonPosition ? (
        <button
          className="aoi-clear-button"
          onClick={clearMapResults}
          style={{
            left: clearButtonPosition.x + 8,
            top: clearButtonPosition.y - 34,
          }}
          title="清除框选和耕地识别结果"
          type="button"
        >
          取消
        </button>
      ) : null}
      {status === "selecting" ? (
        <div
          className="map-selection-layer"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          <div className="map-selection-prompt">
            <strong>框选耕地识别范围</strong>
            <span>按住鼠标左键拖拽，松开后自动识别</span>
            <button onPointerDown={cancelSelection} type="button">取消</button>
          </div>
          {selectionRect ? (
            <div
              className="map-selection-rect"
              style={{
                left: selectionRect.left,
                top: selectionRect.top,
                width: selectionRect.width,
                height: selectionRect.height,
              }}
            />
          ) : null}
        </div>
      ) : null}
      {status !== "idle" && status !== "selecting" ? (
        <div className={`sam3-status-indicator status-${status}`} role="status">
          <i />
          <span>{statusMessage}</span>
        </div>
      ) : null}
      {!isReady && !mapError ? <div className="map-loading-state">底图加载中...</div> : null}
      {mapError ? <div className="map-error-state" role="alert">{mapError}</div> : null}
    </div>
  );
}
