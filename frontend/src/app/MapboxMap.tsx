"use client";

import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import type { FeatureCollection, Polygon } from "geojson";
import type { Map as MapboxInstance } from "mapbox-gl";

export type SegmentationStatus = "idle" | "selecting" | "ready" | "processing" | "success" | "error";

export type VectorStatisticRow = {
  patchId: string;
  geometryType: string;
  areaSquareMeters: number;
  areaMu: number;
  areaHectares: number;
  areaLabel: string;
  originalProperties: Record<string, unknown>;
};

export type VectorStatistics = {
  source: string;
  generatedAt: string;
  featureCount: number;
  totalAreaSquareMeters: number;
  totalAreaMu: number;
  totalAreaHectares: number;
  fields: string[];
  features: VectorStatisticRow[];
};

type MapboxMapProps = {
  basemapStyle?: "satellite" | "lightVector";
  drawRequestId?: number;
  selectionRequestId?: number;
  onSegmentationStatusChange?: (status: SegmentationStatus) => void;
  onVectorStatisticsChange?: (statistics: VectorStatistics | null) => void;
  cachedVectorResult?: VectorMapResult | null;
  onVectorResultChange?: (result: VectorMapResult | null) => void;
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

export type GeographicBounds = {
  west: number;
  south: number;
  east: number;
  north: number;
};

export type VectorMapResult = {
  geoJson: FeatureCollection;
  bounds: GeographicBounds;
  statistics: VectorStatistics;
  statusMessage: string;
};

type MapViewState = {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
};

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") || "http://localhost:9002";
const DEFAULT_MAP_VIEW: MapViewState = {
  center: [118.7969, 32.0603],
  zoom: 11.2,
  bearing: 0,
  pitch: 0,
};
const MAPBOX_STYLE_URLS: Record<NonNullable<MapboxMapProps["basemapStyle"]>, string> = {
  satellite: "mapbox://styles/mapbox/satellite-streets-v12",
  lightVector: "mapbox://styles/mapbox/light-v11",
};
let rememberedMapView: MapViewState = DEFAULT_MAP_VIEW;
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
      if (blob) resolve(blob);
      else reject(new Error("地图影像截取失败"));
    }, type);
  });
}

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

function rectToGeographicBounds(map: MapboxInstance, rect: SelectionRect): GeographicBounds {
  const northWest = map.unproject([rect.left, rect.top]);
  const southEast = map.unproject([rect.left + rect.width, rect.top + rect.height]);
  return {
    west: northWest.lng,
    north: northWest.lat,
    east: southEast.lng,
    south: southEast.lat,
  };
}

function geographicBoundsToRect(map: MapboxInstance, bounds: GeographicBounds): SelectionRect {
  const northWest = map.project([bounds.west, bounds.north]);
  const southEast = map.project([bounds.east, bounds.south]);
  return normalizeRect(
    { x: northWest.x, y: northWest.y },
    { x: southEast.x, y: southEast.y },
  );
}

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

function buildVectorStatistics(geoJson: FeatureCollection): VectorStatistics {
  const features = geoJson.features.map((feature, index) => {
    const areaSquareMeters = geometryAreaSquareMeters(feature.geometry);
    return {
      patchId: String(feature.properties?.patch_id || feature.properties?.id || `TB-${String(index + 1).padStart(3, "0")}`),
      geometryType: feature.geometry?.type || "Unknown",
      areaSquareMeters: Number(areaSquareMeters.toFixed(2)),
      areaMu: Number((areaSquareMeters / 666.6667).toFixed(2)),
      areaHectares: Number((areaSquareMeters / 10_000).toFixed(4)),
      areaLabel: formatAreaLabel(areaSquareMeters),
      originalProperties: { ...(feature.properties ?? {}) },
    };
  });
  const fieldSet = new Set<string>([
    "patchId",
    "geometryType",
    "areaSquareMeters",
    "areaMu",
    "areaHectares",
    "areaLabel",
  ]);
  features.forEach((feature) => {
    Object.keys(feature.originalProperties).forEach((key) => fieldSet.add(key));
  });
  const totalAreaSquareMeters = features.reduce((sum, feature) => sum + feature.areaSquareMeters, 0);
  return {
    source: "核验后图斑矢量结果",
    generatedAt: new Date().toISOString(),
    featureCount: features.length,
    totalAreaSquareMeters: Number(totalAreaSquareMeters.toFixed(2)),
    totalAreaMu: Number((totalAreaSquareMeters / 666.6667).toFixed(2)),
    totalAreaHectares: Number((totalAreaSquareMeters / 10_000).toFixed(4)),
    fields: Array.from(fieldSet),
    features,
  };
}

function withAreaStatistics(geoJson: FeatureCollection): { geoJson: FeatureCollection; statistics: VectorStatistics } {
  const statistics = buildVectorStatistics(geoJson);
  const enrichedGeoJson = {
    ...geoJson,
    features: geoJson.features.map((feature, index) => ({
      ...feature,
      properties: {
        ...(feature.properties ?? {}),
        patchId: statistics.features[index]?.patchId,
        areaSquareMeters: statistics.features[index]?.areaSquareMeters,
        areaMu: statistics.features[index]?.areaMu,
        areaHectares: statistics.features[index]?.areaHectares,
        areaLabel: statistics.features[index]?.areaLabel,
      },
    })),
  };
  return { geoJson: enrichedGeoJson as FeatureCollection, statistics };
}

function projectAoiCorner(map: MapboxInstance, bounds: GeographicBounds): ScreenPoint {
  const point = map.project([bounds.east, bounds.south]);
  return { x: point.x, y: point.y };
}

function clearCroplandContours(map: MapboxInstance) {
  if (map.getLayer(CROPLAND_AREA_LABEL_LAYER_ID)) map.removeLayer(CROPLAND_AREA_LABEL_LAYER_ID);
  if (map.getLayer(CROPLAND_LINE_LAYER_ID)) map.removeLayer(CROPLAND_LINE_LAYER_ID);
  if (map.getLayer(CROPLAND_FILL_LAYER_ID)) map.removeLayer(CROPLAND_FILL_LAYER_ID);
  if (map.getLayer(AOI_LINE_LAYER_ID)) map.removeLayer(AOI_LINE_LAYER_ID);
  if (map.getLayer(AOI_FILL_LAYER_ID)) map.removeLayer(AOI_FILL_LAYER_ID);
  if (map.getSource(CROPLAND_SOURCE_ID)) map.removeSource(CROPLAND_SOURCE_ID);
  if (map.getSource(AOI_SOURCE_ID)) map.removeSource(AOI_SOURCE_ID);
}

function ensureResultLayersOnTop(map: MapboxInstance) {
  for (const layerId of RESULT_LAYER_IDS) {
    if (map.getLayer(layerId)) map.moveLayer(layerId);
  }
}

function addAoiSelection(map: MapboxInstance, bounds: GeographicBounds) {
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
  ensureResultLayersOnTop(map);
}

function addCroplandContours(
  map: MapboxInstance,
  data: FeatureCollection,
  bounds: GeographicBounds,
) {
  addAoiSelection(map, bounds);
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
  basemapStyle = "satellite",
  drawRequestId = 0,
  selectionRequestId = 0,
  onSegmentationStatusChange,
  onVectorStatisticsChange,
  cachedVectorResult,
  onVectorResultChange,
}: MapboxMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapboxInstance | null>(null);
  const dragStartRef = useRef<PointerPosition | null>(null);
  const lastDrawRequestRef = useRef(0);
  const lastSelectionRequestRef = useRef(0);
  const [isReady, setIsReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const [status, setStatus] = useState<SegmentationStatus>("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null);
  const [selectedBounds, setSelectedBounds] = useState<GeographicBounds | null>(null);
  const [resultBounds, setResultBounds] = useState<GeographicBounds | null>(null);
  const [clearButtonPosition, setClearButtonPosition] = useState<ScreenPoint | null>(null);
  const token = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN?.trim();

  const updateStatus = (nextStatus: SegmentationStatus, message = "") => {
    setStatus(nextStatus);
    setStatusMessage(message);
    onSegmentationStatusChange?.(nextStatus);
  };

  useEffect(() => {
    if (!containerRef.current || !token || mapRef.current) return;

    let cancelled = false;

    void import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelled || !containerRef.current) return;

      mapboxgl.accessToken = token;
      const initialView = rememberedMapView;
      const map = new mapboxgl.Map({
        container: containerRef.current,
        style: MAPBOX_STYLE_URLS[basemapStyle],
        center: initialView.center,
        zoom: initialView.zoom,
        bearing: initialView.bearing,
        pitch: initialView.pitch,
        attributionControl: false,
        preserveDrawingBuffer: true,
      });
      mapRef.current = map;

      const rememberCurrentView = () => {
        const center = map.getCenter();
        rememberedMapView = {
          center: [center.lng, center.lat],
          zoom: map.getZoom(),
          bearing: map.getBearing(),
          pitch: map.getPitch(),
        };
      };

      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
      map.addControl(new mapboxgl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");
      map.addControl(new mapboxgl.AttributionControl({ compact: true }), "bottom-right");
      map.on("moveend", rememberCurrentView);
      map.on("zoomend", rememberCurrentView);
      map.on("rotateend", rememberCurrentView);
      map.on("pitchend", rememberCurrentView);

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
      const map = mapRef.current;
      if (map) {
        const center = map.getCenter();
        rememberedMapView = {
          center: [center.lng, center.lat],
          zoom: map.getZoom(),
          bearing: map.getBearing(),
          pitch: map.getPitch(),
        };
        map.remove();
      }
      mapRef.current = null;
    };
  }, [token]);

  useEffect(() => {
    const container = containerRef.current;
    const map = mapRef.current;
    if (!container || !map) return;

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(container);
    return () => {
      resizeObserver.disconnect();
    };
  }, [isReady]);

  useEffect(() => {
    if (!drawRequestId || drawRequestId === lastDrawRequestRef.current || !isReady) return;
    lastDrawRequestRef.current = drawRequestId;
    dragStartRef.current = null;
    setSelectionRect(null);
    setSelectedBounds(null);
    if (mapRef.current) clearCroplandContours(mapRef.current);
    setResultBounds(null);
    setClearButtonPosition(null);
    onVectorStatisticsChange?.(null);
    onVectorResultChange?.(null);
    updateStatus("selecting", "请在地图中框选本次用地监测范围");
  }, [drawRequestId, isReady, onVectorResultChange, onVectorStatisticsChange]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isReady || !cachedVectorResult) return;

    addCroplandContours(map, cachedVectorResult.geoJson, cachedVectorResult.bounds);
    setSelectedBounds(cachedVectorResult.bounds);
    setResultBounds(cachedVectorResult.bounds);
    setClearButtonPosition(projectAoiCorner(map, cachedVectorResult.bounds));
    setSelectionRect(null);
    onVectorStatisticsChange?.(cachedVectorResult.statistics);
    updateStatus("success", cachedVectorResult.statusMessage);
  }, [cachedVectorResult, isReady, onVectorStatisticsChange]);

  useEffect(() => {
    if (!selectionRequestId || selectionRequestId === lastSelectionRequestRef.current || !isReady) return;
    lastSelectionRequestRef.current = selectionRequestId;

    if (!selectedBounds) {
      updateStatus("error", "请先点击绘制并框选用地监测范围，再运行智能体系统。");
      return;
    }

    const map = mapRef.current;
    if (!map) return;
    const rect = geographicBoundsToRect(map, selectedBounds);

    if (rect.width < MIN_SELECTION_SIZE || rect.height < MIN_SELECTION_SIZE) {
      updateStatus("error", "当前框选范围过小，请重新绘制。");
      return;
    }

    updateStatus("processing", "智能体已跑通，正在调用识别模型并渲染结果...");

    void (async () => {
      try {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const image = await cropMapCanvas(map, rect);
        const formData = new FormData();
        formData.append("image", image.blob, "map-selection.png");
        formData.append("west", selectedBounds.west.toString());
        formData.append("north", selectedBounds.north.toString());
        formData.append("east", selectedBounds.east.toString());
        formData.append("south", selectedBounds.south.toString());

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
          throw new Error("框选区域内未识别到耕地，请调整范围后重试。");
        }

        const { geoJson: geographicGeoJson, statistics } = withAreaStatistics(
          transformPixelGeoJson(pixelGeoJson, selectedBounds, image),
        );
        addCroplandContours(map, geographicGeoJson, selectedBounds);
        onVectorStatisticsChange?.(statistics);
        setResultBounds(selectedBounds);
        setClearButtonPosition(projectAoiCorner(map, selectedBounds));
        setSelectionRect(null);
        onVectorResultChange?.({
          geoJson: geographicGeoJson,
          bounds: selectedBounds,
          statistics,
          statusMessage: `识别完成，已在地图中渲染 ${geographicGeoJson.features.length} 个结果面。`,
        });
        updateStatus(
          "success",
          `识别完成，已在地图中渲染 ${geographicGeoJson.features.length} 个结果面。`,
        );
      } catch (error) {
        updateStatus("error", error instanceof Error ? error.message : "耕地识别失败，请重试。");
      }
    })();
  }, [isReady, onVectorResultChange, onVectorStatisticsChange, selectedBounds, selectionRequestId]);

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

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const map = mapRef.current;
    const start = dragStartRef.current;
    if (!map || !start || status !== "selecting") return;

    const rect = normalizeRect(start, getPointerPosition(event));
    dragStartRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);

    if (rect.width < MIN_SELECTION_SIZE || rect.height < MIN_SELECTION_SIZE) {
      setSelectionRect(null);
      setStatusMessage("框选范围过小，请重新绘制。");
      return;
    }

    const geographicBounds = rectToGeographicBounds(map, rect);
    setSelectionRect(rect);
    setSelectedBounds(geographicBounds);
    setResultBounds(geographicBounds);
    setClearButtonPosition(projectAoiCorner(map, geographicBounds));
    addAoiSelection(map, geographicBounds);
    updateStatus("ready", "框选范围已保留，点击运行后开始智能体执行与结果识别。");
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
    setSelectionRect(null);
    setSelectedBounds(null);
    setResultBounds(null);
    setClearButtonPosition(null);
    onVectorStatisticsChange?.(null);
    onVectorResultChange?.(null);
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
          title="清除框选和识别结果"
          type="button"
        >
          清除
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
            <strong>绘制用地监测范围</strong>
            <span>按住鼠标左键拖拽框选，松开后保留范围，不会立即运行。</span>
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
