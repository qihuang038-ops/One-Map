"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as MapboxInstance } from "mapbox-gl";

export default function MapboxMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapboxInstance | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const token = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN?.trim();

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

  if (!token) return <div className="analysis-map mapbox-map-shell" />;

  return (
    <div className="analysis-map mapbox-map-shell">
      <div className="mapbox-map-canvas" ref={containerRef} />
      {!isReady && !mapError ? <div className="map-loading-state">底图加载中...</div> : null}
      {mapError ? <div className="map-error-state" role="alert">{mapError}</div> : null}
    </div>
  );
}
