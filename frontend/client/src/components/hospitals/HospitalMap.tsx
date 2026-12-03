import { useEffect, useRef, useState } from "react";

/*
 * Hospitals on a map, one circle per pincode.
 *
 * Our insurer lists carry no coordinates, so a circle sits at the centre of
 * its pincode (from India Post's directory), sized and labelled by how many
 * hospitals in the current results are there. Tapping a circle calls onPick
 * with that pincode; the page then filters the list to that area, which keeps
 * the map honest (it never claims a hospital's exact position) and gives
 * keyboard users the same result through the Area filter.
 *
 * Tiles: OpenFreeMap (free, no key, commercial use allowed; MapLibre shows
 * the OpenStreetMap credit itself). MapLibre is loaded only when a map is
 * shown, so it adds nothing to the page until then.
 */

export interface MapPoint {
    pin: string;
    count: number;
    area: string | null;
    lat: number | null;
    lng: number | null;
}

const STYLE = "https://tiles.openfreemap.org/styles/positron";

export function HospitalMap({
    points,
    selected = [],
    onPick,
    single = false,
    className = "",
    label,
}: {
    points: MapPoint[];
    selected?: string[];
    onPick?: (pin: string) => void;
    /** One hospital's pincode: a plain marker, no counts, no tapping. */
    single?: boolean;
    className?: string;
    label: string;
}) {
    const box = useRef<HTMLDivElement>(null);
    const mapRef = useRef<any>(null);
    const pickRef = useRef(onPick);
    pickRef.current = onPick;
    const [failed, setFailed] = useState(false);

    const geo = {
        type: "FeatureCollection" as const,
        features: points
            .filter((p) => p.lat != null && p.lng != null)
            .map((p) => ({
                type: "Feature" as const,
                properties: { pin: p.pin, count: p.count, label: single ? "" : String(p.count), on: selected.includes(p.pin) ? 1 : 0 },
                geometry: { type: "Point" as const, coordinates: [p.lng as number, p.lat as number] },
            })),
    };

    // Create the map once.
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const [maplibregl, worker] = await Promise.all([
                    import("maplibre-gl"),
                    // MapLibre 6 runs its tile work in a separate worker file. Bundlers
                    // lose its relative path, so hand MapLibre the built file's URL.
                    import("maplibre-gl/dist/maplibre-gl-worker.mjs?url"),
                    import("maplibre-gl/dist/maplibre-gl.css"),
                ]);
                if (cancelled || !box.current) return;
                maplibregl.setWorkerUrl(worker.default);
                const map = new maplibregl.Map({
                    container: box.current,
                    style: STYLE,
                    center: [78.9, 21.5],
                    zoom: 4,
                    attributionControl: { compact: true },
                    cooperativeGestures: !single,
                });
                mapRef.current = map;
                map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
                map.on("load", () => {
                    map.addSource("pins", { type: "geojson", data: geo });
                    map.addLayer({
                        id: "pins",
                        type: "circle",
                        source: "pins",
                        paint: {
                            "circle-color": ["case", ["==", ["get", "on"], 1], "#C2410C", "#0F766E"],
                            "circle-opacity": 0.88,
                            "circle-stroke-color": "#FFFFFF",
                            "circle-stroke-width": 2,
                            "circle-radius": single ? 11 : ["interpolate", ["linear"], ["get", "count"], 1, 11, 10, 15, 40, 21, 120, 28],
                        },
                    });
                    if (!single) {
                        map.addLayer({
                            id: "pin-labels",
                            type: "symbol",
                            source: "pins",
                            layout: { "text-field": ["get", "label"], "text-size": 12, "text-font": ["Noto Sans Bold"], "text-allow-overlap": true },
                            paint: { "text-color": "#FFFFFF" },
                        });
                        map.on("click", "pins", (e: any) => {
                            const pin = e.features?.[0]?.properties?.pin;
                            if (pin) pickRef.current?.(String(pin));
                        });
                        map.on("mouseenter", "pins", () => { map.getCanvas().style.cursor = "pointer"; });
                        map.on("mouseleave", "pins", () => { map.getCanvas().style.cursor = ""; });
                    }
                    fit(map, maplibregl, geo, single);
                });
            } catch {
                if (!cancelled) setFailed(true);
            }
        })();
        return () => {
            cancelled = true;
            mapRef.current?.remove();
            mapRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // New results or a new selection: update the circles, refit when the set changes.
    const key = geo.features.map((f) => f.properties.pin).join(",");
    useEffect(() => {
        const map = mapRef.current;
        const src = map?.getSource?.("pins");
        if (!src) return;
        src.setData(geo);
        import("maplibre-gl").then((maplibregl) => fit(map, maplibregl, geo, single));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    useEffect(() => {
        mapRef.current?.getSource?.("pins")?.setData(geo);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selected.join(",")]);

    if (failed) return null;
    return <div ref={box} role="region" aria-label={label} className={`w-full bg-[#EEF3EA] ${className}`} />;
}

/**
 * Frame the circles. A few hospitals in a city's list carry a pincode far
 * away (a "Mumbai" hospital filed under a Nashik pincode), and fitting those
 * too would shrink the city to a dot. So the view fits the 95% of hospitals
 * nearest the middle; the strays are still drawn, a zoom out away.
 */
function fit(map: any, maplibregl: any, geo: { features: { properties: { count: number }; geometry: { coordinates: number[] } }[] }, single: boolean) {
    const pts = geo.features.map((f) => ({ c: f.geometry.coordinates, n: f.properties.count || 1 }));
    if (!pts.length) return;
    if (pts.length === 1 || single) {
        map.jumpTo({ center: pts[0].c, zoom: single ? 13 : 12 });
        return;
    }
    const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
    const mid = [median(pts.map((p) => p.c[0])), median(pts.map((p) => p.c[1]))];
    const dist = (c: number[]) => (c[0] - mid[0]) ** 2 + (c[1] - mid[1]) ** 2;
    const total = pts.reduce((a, p) => a + p.n, 0);
    const near = [...pts].sort((a, b) => dist(a.c) - dist(b.c));
    const keep: number[][] = [];
    let seen = 0;
    for (const p of near) {
        keep.push(p.c);
        seen += p.n;
        if (seen >= total * 0.95) break;
    }
    const b = new maplibregl.LngLatBounds(keep[0], keep[0]);
    for (const c of keep) b.extend(c);
    map.fitBounds(b, { padding: 36, maxZoom: 13, duration: 0 });
}
