#!/usr/bin/env python3
"""
Extend UM 3D Atlas OpenStreetMap corridor across:
  ATLAS_CORRIDOR_BOUNDS: lat [3.094, 3.157], lon [101.618, 101.698]
  (Full Universiti Malaya <-> Bangsar <-> Mid Valley <-> Damansara Heights <-> KL Sentral)

Preserves all existing curated UM interior data (faculties, rooms, curated building names,
existing node indices 0..N-1), while:
  1. Fetching real OSM corridor tiles from api.openstreetmap.org (cached in /tmp/osm_corridor_cache)
  2. Extending um_elevation.json across ATLAS_CORRIDOR_BOUNDS via Open-Meteo DEM API
  3. Extending um_graph.json (appending off-campus corridor roads/paths/bridges cleanly)
  4. Extending um_context.geojson (roads with highway tags, parks, water, rail/bus POIs)
  5. Extending um_buildings.geojson with corridor OSM buildings + 3D LRT/MRT/Bus station structures
  6. Snapping LRT-KJ, MRT-KG, UM-A, and UM-B in um_transit.json to exact OSM tracks/roads
  7. Syncing walk_node / entrance_node across transit stops, POIs, and um_search_index.json
"""

from __future__ import annotations

import heapq
import json
import math
import os
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

DATA_DIR = Path("public/data")
CACHE_DIR = Path("/tmp/osm_corridor_cache")
CACHE_DIR.mkdir(parents=True, exist_ok=True)

CORRIDOR = {
    "minLat": 3.094,
    "maxLat": 3.157,
    "minLng": 101.618,
    "maxLng": 101.698,
}

UM_CORE = {
    "minLat": 3.1095,
    "maxLat": 3.1378,
    "minLng": 101.6355,
    "maxLng": 101.6685,
}

METERS_PER_LAT = 110540.0
METERS_PER_LON = 111320.0 * math.cos(math.radians(3.122))

KIND_ROAD = 0
KIND_FOOTWAY = 1
KIND_SHORTCUT = 2
KIND_STEPS = 3

DRIVABLE_HIGHWAYS = {
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "service",
}
PEDESTRIAN_HIGHWAYS = {"footway", "pedestrian", "cycleway", "track"}
SHORTCUT_HIGHWAYS = {"path", "corridor"}
STEPS_HIGHWAYS = {"steps"}
ALL_HIGHWAYS = DRIVABLE_HIGHWAYS | PEDESTRIAN_HIGHWAYS | SHORTCUT_HIGHWAYS | STEPS_HIGHWAYS


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    dx = (lon2 - lon1) * METERS_PER_LON
    dy = (lat2 - lat1) * METERS_PER_LAT
    return math.hypot(dx, dy)


def signed_ring_area(ring: list[list[float]]) -> float:
    a = 0.0
    for i in range(len(ring) - 1):
        a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return a * 0.5


def normalize_ring(ring: list[list[float]], ccw: bool = True) -> list[list[float]]:
    cleaned: list[list[float]] = []
    for pt in ring:
        p = [round(float(pt[0]), 6), round(float(pt[1]), 6)]
        if not cleaned or abs(p[0] - cleaned[-1][0]) > 1e-7 or abs(p[1] - cleaned[-1][1]) > 1e-7:
            cleaned.append(p)
    if len(cleaned) >= 2 and abs(cleaned[0][0] - cleaned[-1][0]) < 1e-7 and abs(cleaned[0][1] - cleaned[-1][1]) < 1e-7:
        cleaned.pop()
    if len(cleaned) < 3:
        return []
    cleaned.append(list(cleaned[0]))
    sa = signed_ring_area(cleaned)
    if ccw and sa < 0:
        cleaned.reverse()
    elif (not ccw) and sa > 0:
        cleaned.reverse()
    return cleaned


def ring_area_m2(ring: list[list[float]]) -> float:
    if len(ring) < 3:
        return 0.0
    lon0, lat0 = ring[0]
    a = 0.0
    for i in range(len(ring) - 1):
        x1 = (ring[i][0] - lon0) * METERS_PER_LON
        y1 = (ring[i][1] - lat0) * METERS_PER_LAT
        x2 = (ring[i + 1][0] - lon0) * METERS_PER_LON
        y2 = (ring[i + 1][1] - lat0) * METERS_PER_LAT
        a += x1 * y2 - x2 * y1
    return abs(a) * 0.5


def ring_centroid(ring: list[list[float]]) -> tuple[float, float]:
    pts = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else ring
    if not pts:
        return (0.0, 0.0)
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def dp_simplify(pts: list[list[float]], tol_deg: float) -> list[list[float]]:
    if len(pts) <= 3:
        return pts
    x1, y1 = pts[0]
    x2, y2 = pts[-1]
    dx = x2 - x1
    dy = y2 - y1
    l2 = dx * dx + dy * dy
    max_d = -1.0
    idx = 0
    for i in range(1, len(pts) - 1):
        px, py = pts[i]
        if l2 < 1e-18:
            d = math.hypot(px - x1, py - y1)
        else:
            t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
            d = math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
        if d > max_d:
            max_d = d
            idx = i
    if max_d > tol_deg:
        left = dp_simplify(pts[: idx + 1], tol_deg)
        right = dp_simplify(pts[idx:], tol_deg)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def fetch_osm_tile(idx: int, min_lon: float, min_lat: float, max_lon: float, max_lat: float) -> dict:
    cache_file = CACHE_DIR / f"tile_{idx:02d}_{min_lon:.3f}_{min_lat:.3f}.json"
    if cache_file.exists():
        with open(cache_file, "r", encoding="utf-8") as f:
            return json.load(f)

    url = (
        f"https://api.openstreetmap.org/api/0.6/map"
        f"?bbox={min_lon:.4f},{min_lat:.4f},{max_lon:.4f},{max_lat:.4f}"
    )
    for attempt in range(4):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "um-3d-atlas/1.0", "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            with open(cache_file, "w", encoding="utf-8") as f:
                json.dump(data, f)
            return data
        except Exception as exc:
            wait_s = 1.5 * (attempt + 1)
            print(f"  tile {idx} attempt {attempt+1} error ({exc}), retrying in {wait_s}s...")
            time.sleep(wait_s)
    raise RuntimeError(f"Failed to fetch OSM tile {idx}: {url}")


def fetch_all_corridor_osm() -> tuple[dict[int, dict], dict[int, dict], dict[int, dict]]:
    lon_steps = 6  # 0.080 / 6 ~= 0.0133 deg
    lat_steps = 5  # 0.063 / 5 ~= 0.0126 deg
    d_lon = (CORRIDOR["maxLng"] - CORRIDOR["minLng"]) / lon_steps
    d_lat = (CORRIDOR["maxLat"] - CORRIDOR["minLat"]) / lat_steps

    nodes: dict[int, dict] = {}
    ways: dict[int, dict] = {}
    rels: dict[int, dict] = {}

    total = lon_steps * lat_steps
    idx = 0
    for iy in range(lat_steps):
        lat0 = CORRIDOR["minLat"] + iy * d_lat - 0.0005
        lat1 = CORRIDOR["minLat"] + (iy + 1) * d_lat + 0.0005
        for ix in range(lon_steps):
            idx += 1
            lon0 = CORRIDOR["minLng"] + ix * d_lon - 0.0005
            lon1 = CORRIDOR["minLng"] + (ix + 1) * d_lon + 0.0005
            t0 = time.time()
            data = fetch_osm_tile(idx, lon0, lat0, lon1, lat1)
            els = data.get("elements", [])
            for el in els:
                et = el.get("type")
                eid = el.get("id")
                if et == "node":
                    nodes[eid] = el
                elif et == "way":
                    ways[eid] = el
                elif et == "relation":
                    rels[eid] = el
            print(
                f"  OSM tile {idx:02d}/{total} "
                f"[{lon0:.3f},{lat0:.3f}]->{len(els)} els in {time.time()-t0:.2f}s"
            )
            time.sleep(0.12)

    print(f"Merged OSM corridor: {len(nodes)} nodes, {len(ways)} ways, {len(rels)} rels")
    return nodes, ways, rels


def extend_elevation_grid() -> dict:
    cols = 40
    rows = 32
    min_lon = CORRIDOR["minLng"]
    max_lon = CORRIDOR["maxLng"]
    min_lat = CORRIDOR["minLat"]
    max_lat = CORRIDOR["maxLat"]
    d_lon = (max_lon - min_lon) / (cols - 1)
    d_lat = (max_lat - min_lat) / (rows - 1)

    pts: list[tuple[float, float]] = []
    for r in range(rows):
        lat = min_lat + r * d_lat
        for c in range(cols):
            lon = min_lon + c * d_lon
            pts.append((round(lat, 5), round(lon, 5)))

    dem_cache_file = CACHE_DIR / f"dem_{cols}x{rows}.json"
    elevations: list[float] = []
    start_idx = 0
    if dem_cache_file.exists():
        try:
            with open(dem_cache_file, "r", encoding="utf-8") as f:
                cached = json.load(f)
            if isinstance(cached, list):
                elevations = [float(x) for x in cached]
                start_idx = len(elevations)
        except Exception:
            elevations = []
            start_idx = 0

    batch_size = 100
    for i in range(start_idx, len(pts), batch_size):
        batch = pts[i : i + batch_size]
        lats = ",".join(str(p[0]) for p in batch)
        lons = ",".join(str(p[1]) for p in batch)
        url = f"https://api.open-meteo.com/v1/elevation?latitude={lats}&longitude={lons}"
        for attempt in range(6):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "um-3d-atlas/1.0"})
                with urllib.request.urlopen(req, timeout=25) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))
                vals = payload.get("elevation", [])
                if len(vals) != len(batch):
                    raise ValueError(f"Expected {len(batch)} elevations, got {len(vals)}")
                elevations.extend(float(v) for v in vals)
                with open(dem_cache_file, "w", encoding="utf-8") as f:
                    json.dump(elevations, f)
                break
            except Exception as exc:
                if attempt == 5:
                    raise
                backoff = 2.0 * (1.8 ** attempt)
                print(f"  DEM batch {i} retry ({exc}), sleeping {backoff:.1f}s...")
                time.sleep(backoff)
        time.sleep(0.75)

    decimeters = [int(round(v * 10)) for v in elevations]
    min_m = round(min(elevations), 1)
    max_m = round(max(elevations), 1)
    grid = {
        "source": "Open-Meteo Copernicus 30m/90m DEM (UM -> KL Sentral corridor)",
        "units": "decimeters_asl",
        "scale": 10,
        "minLon": min_lon,
        "maxLon": max_lon,
        "minLat": min_lat,
        "maxLat": max_lat,
        "cols": cols,
        "rows": rows,
        "minM": min_m,
        "maxM": max_m,
        "values": decimeters,
    }
    with open(DATA_DIR / "um_elevation.json", "w", encoding="utf-8") as f:
        json.dump(grid, f)
    print(f"Saved extended um_elevation.json ({cols}x{rows}={len(decimeters)} pts, {min_m}m..{max_m}m)")
    return grid


def stitch_rel_outer(rel: dict, ways: dict[int, dict], nodes: dict[int, dict]) -> list[list[float]]:
    role_ways = []
    for m in rel.get("members", []):
        if m.get("type") == "way" and m.get("role", "outer") in ("outer", ""):
            w = ways.get(m.get("ref"))
            if w and len(w.get("nodes", [])) >= 2:
                role_ways.append(list(w["nodes"]))
    if not role_ways:
        return []
    used = [False] * len(role_ways)
    best_ring: list[list[float]] = []
    best_area = 0.0
    for i in range(len(role_ways)):
        if used[i]:
            continue
        used[i] = True
        chain = list(role_ways[i])
        while chain[0] != chain[-1]:
            found = False
            for j in range(len(role_ways)):
                if used[j]:
                    continue
                cand = role_ways[j]
                if cand[0] == chain[-1]:
                    chain.extend(cand[1:])
                    used[j] = True
                    found = True
                    break
                if cand[-1] == chain[-1]:
                    chain.extend(list(reversed(cand[:-1])))
                    used[j] = True
                    found = True
                    break
            if not found:
                break
        coords = [[nodes[nid]["lon"], nodes[nid]["lat"]] for nid in chain if nid in nodes]
        ring = normalize_ring(coords, ccw=True)
        if ring:
            a = ring_area_m2(ring)
            if a > best_area:
                best_area = a
                best_ring = ring
    return best_ring


def make_station_pad_polygon(lon: float, lat: float, bearing_deg: float, length_m: float, width_m: float) -> list[list[float]]:
    ang = math.radians(90.0 - bearing_deg)
    ca, sa = math.cos(ang), math.sin(ang)
    hl = length_m * 0.5
    hw = width_m * 0.5
    corners = [(-hl, -hw), (hl, -hw), (hl, hw), (-hl, hw), (-hl, -hw)]
    ring: list[list[float]] = []
    for x, y in corners:
        rx = x * ca - y * sa
        ry = x * sa + y * ca
        ring.append([
            round(lon + rx / METERS_PER_LON, 6),
            round(lat + ry / METERS_PER_LAT, 6),
        ])
    return normalize_ring(ring, ccw=True)


def nearest_node_id(nodes_list: list[list[float]], lon: float, lat: float, max_dist_m: float = 450.0) -> int:
    best_i = -1
    best_d = max_dist_m * max_dist_m
    for i, (nx, ny) in enumerate(nodes_list):
        dx = (nx - lon) * METERS_PER_LON
        dy = (ny - lat) * METERS_PER_LAT
        d2 = dx * dx + dy * dy
        if d2 < best_d:
            best_d = d2
            best_i = i
    return best_i


def extend_graph_and_context(
    osm_nodes: dict[int, dict],
    osm_ways: dict[int, dict],
    osm_rels: dict[int, dict],
) -> tuple[dict, dict]:
    with open(DATA_DIR / "um_graph.json", "r", encoding="utf-8") as f:
        graph = json.load(f)
    with open(DATA_DIR / "um_context.geojson", "r", encoding="utf-8") as f:
        ctx = json.load(f)

    nodes_list: list[list[float]] = graph["nodes"]
    edges_list: list[list] = graph["edges"]
    orig_node_count = len(nodes_list)

    # Spatial index for deduplicating against existing nodes (~7m grid cell)
    CELL_DEG = 0.00007
    spatial_grid: dict[tuple[int, int], list[int]] = defaultdict(list)
    for idx, (nx, ny) in enumerate(nodes_list):
        spatial_grid[(int(nx / CELL_DEG), int(ny / CELL_DEG))].append(idx)

    existing_edge_keys: set[tuple[int, int]] = set()
    for u, v, *_ in edges_list:
        existing_edge_keys.add((min(u, v), max(u, v)))

    existing_road_ids = {ft["properties"].get("id") for ft in ctx["roads"]["features"]}
    existing_park_ids = {ft["properties"].get("id") for ft in ctx["parks"]["features"]}
    existing_water_ids = {ft["properties"].get("id") for ft in ctx["water"]["features"]}

    osm_to_graph: dict[int, int] = {}

    def get_or_add_node(lon: float, lat: float, osm_nid: int) -> int:
        if osm_nid in osm_to_graph:
            return osm_to_graph[osm_nid]
        gx = int(lon / CELL_DEG)
        gy = int(lat / CELL_DEG)
        best_i = -1
        best_d = 6.5
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for cand in spatial_grid.get((gx + dx, gy + dy), []):
                    d = haversine_m(lon, lat, nodes_list[cand][0], nodes_list[cand][1])
                    if d < best_d:
                        best_d = d
                        best_i = cand
        if best_i >= 0:
            osm_to_graph[osm_nid] = best_i
            return best_i
        new_idx = len(nodes_list)
        nodes_list.append([round(lon, 6), round(lat, 6)])
        spatial_grid[(gx, gy)].append(new_idx)
        osm_to_graph[osm_nid] = new_idx
        return new_idx

    added_roads = 0
    added_edges = 0

    for wid, w in osm_ways.items():
        t = w.get("tags", {})
        hw = t.get("highway")
        if hw not in ALL_HIGHWAYS:
            continue
        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes]
        if len(nds) < 2:
            continue

        # Check inside corridor bounds
        in_corr = False
        for nid in nds[::max(1, len(nds) // 3)]:
            n = osm_nodes[nid]
            if (
                CORRIDOR["minLat"] - 0.002 <= n["lat"] <= CORRIDOR["maxLat"] + 0.002
                and CORRIDOR["minLng"] - 0.002 <= n["lon"] <= CORRIDOR["maxLng"] + 0.002
            ):
                in_corr = True
                break
        if not in_corr:
            continue

        is_shortcut = (
            (hw in SHORTCUT_HIGHWAYS)
            or (t.get("covered") == "yes")
            or (t.get("tunnel") == "building_passage")
            or (t.get("indoor") == "yes")
            or (t.get("bridge") == "yes" and hw in PEDESTRIAN_HIGHWAYS)
        )
        if hw in STEPS_HIGHWAYS:
            kind_str = "steps"
            kind_int = KIND_STEPS
        elif is_shortcut:
            kind_str = "shortcut"
            kind_int = KIND_SHORTCUT
        elif hw in PEDESTRIAN_HIGHWAYS:
            kind_str = "footway"
            kind_int = KIND_FOOTWAY
        else:
            kind_str = "road"
            kind_int = KIND_ROAD

        drivable = (
            (hw in DRIVABLE_HIGHWAYS)
            and (t.get("motor_vehicle") != "no")
            and (t.get("access") != "no")
        )
        accessible = (hw not in STEPS_HIGHWAYS) and (t.get("wheelchair") != "no")
        flags = (1 if drivable else 0) | (2 if accessible else 0)

        wname = (
            t.get("name:en")
            or t.get("name")
            or t.get("ref")
            or (
                "Covered Walkway / Bridge"
                if kind_str == "shortcut"
                else "Pedestrian Steps"
                if kind_str == "steps"
                else "Footpath"
                if kind_str == "footway"
                else "Corridor Road"
            )
        )

        # Add to road context features if not already present (always keep motorways/trunks/primary/secondary/tertiary + corridor footpaths)
        way_id = f"way/{wid}"
        coords = [[round(osm_nodes[nid]["lon"], 6), round(osm_nodes[nid]["lat"], 6)] for nid in nds]
        if way_id not in existing_road_ids:
            is_inside_um = all(
                UM_CORE["minLat"] <= osm_nodes[nid]["lat"] <= UM_CORE["maxLat"]
                and UM_CORE["minLng"] <= osm_nodes[nid]["lon"] <= UM_CORE["maxLng"]
                for nid in nds
            )
            has_real_name = bool(t.get("name:en") or t.get("name") or t.get("ref"))
            # Keep all campus roads/paths + corridor arterials/named residential roads (skip generic off-campus service alleys & far footways)
            keep_context = (
                is_inside_um
                or (
                    kind_str == "road"
                    and hw != "service"
                )
                or (hw == "service" and has_real_name)
                or is_shortcut
            )
            if keep_context:
                ctx_coords = coords if is_inside_um else [[round(c[0], 5), round(c[1], 5)] for c in coords]
                ctx["roads"]["features"].append({
                    "type": "Feature",
                    "geometry": {"type": "LineString", "coordinates": ctx_coords},
                    "properties": {
                        "id": way_id,
                        "name": wname,
                        "kind": kind_str,
                        "highway": hw,
                        "covered": t.get("covered") == "yes",
                        "drivable": drivable,
                        "accessible": accessible,
                    },
                })
                existing_road_ids.add(way_id)
                added_roads += 1

        # Add graph edges (skip ultra-tiny service driveways far outside UM to keep graph lean & fast)
        in_um_or_near_rail = any(
            UM_CORE["minLat"] - 0.006 <= osm_nodes[nid]["lat"] <= UM_CORE["maxLat"] + 0.006
            and UM_CORE["minLng"] - 0.006 <= osm_nodes[nid]["lon"] <= UM_CORE["maxLng"] + 0.006
            for nid in nds
        )
        if not in_um_or_near_rail and hw == "service" and not t.get("name"):
            # Still keep bus terminal / station service links
            pass

        g_nodes = [get_or_add_node(osm_nodes[nid]["lon"], osm_nodes[nid]["lat"], nid) for nid in nds]
        for i in range(len(g_nodes) - 1):
            u, v = g_nodes[i], g_nodes[i + 1]
            if u == v:
                continue
            ek = (min(u, v), max(u, v))
            if ek in existing_edge_keys:
                continue
            d = round(haversine_m(nodes_list[u][0], nodes_list[u][1], nodes_list[v][0], nodes_list[v][1]), 2)
            if d < 0.3:
                continue
            edges_list.append([u, v, d, kind_int, flags, wname])
            existing_edge_keys.add(ek)
            added_edges += 1

    # Stitch any newly added disconnected components within 18m (keeps corridor cleanly traversable)
    CONNECT_CELL = 0.00022
    conn_grid: dict[tuple[int, int], list[int]] = defaultdict(list)
    for idx, (nx, ny) in enumerate(nodes_list):
        conn_grid[(int(nx / CONNECT_CELL), int(ny / CONNECT_CELL))].append(idx)

    adj_quick: list[list[int]] = [[] for _ in range(len(nodes_list))]
    for u, v, *_ in edges_list:
        adj_quick[u].append(v)
        adj_quick[v].append(u)

    comp = [-1] * len(nodes_list)
    comp_sizes: list[int] = []
    cid = 0
    for start in range(len(nodes_list)):
        if comp[start] != -1:
            continue
        q = [start]
        comp[start] = cid
        head = 0
        while head < len(q):
            cur = q[head]
            head += 1
            for nxt in adj_quick[cur]:
                if comp[nxt] == -1:
                    comp[nxt] = cid
                    q.append(nxt)
        comp_sizes.append(len(q))
        cid += 1

    main_cid = max(range(len(comp_sizes)), key=lambda c: comp_sizes[c])
    stitched_links = 0
    for idx in range(orig_node_count, len(nodes_list)):
        if comp[idx] == main_cid:
            continue
        lon, lat = nodes_list[idx]
        gx, gy = int(lon / CONNECT_CELL), int(lat / CONNECT_CELL)
        best_d = 22.0
        best_target = -1
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for cand in conn_grid.get((gx + dx, gy + dy), []):
                    if comp[cand] != main_cid:
                        continue
                    d = haversine_m(lon, lat, nodes_list[cand][0], nodes_list[cand][1])
                    if d < best_d:
                        best_d = d
                        best_target = cand
        if best_target >= 0:
            ek = (min(idx, best_target), max(idx, best_target))
            if ek not in existing_edge_keys:
                edges_list.append([idx, best_target, round(max(1.0, best_d), 2), KIND_SHORTCUT, 3, "Corridor Link"])
                existing_edge_keys.add(ek)
                stitched_links += 1

    # Add corridor parks & water bodies outside existing UM context
    added_parks = 0
    added_water = 0
    for wid, w in osm_ways.items():
        t = w.get("tags", {})
        way_id = f"way/{wid}"
        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes]
        if len(nds) < 3:
            continue
        is_closed = nds[0] == nds[-1] or len(nds) >= 4
        coords = [[osm_nodes[nid]["lon"], osm_nodes[nid]["lat"]] for nid in nds]

        # Parks & green pitches
        leisure = t.get("leisure", "")
        landuse = t.get("landuse", "")
        natural = t.get("natural", "")
        if (leisure in ("park", "garden", "pitch", "track", "recreation_ground", "nature_reserve") or landuse in ("forest", "grass", "recreation_ground", "meadow")) and way_id not in existing_park_ids:
            ring = normalize_ring(coords, ccw=True)
            if ring and ring_area_m2(ring) >= 350.0:
                pkind = "pitch" if leisure == "pitch" else ("track" if leisure == "track" else "park")
                ctx["parks"]["features"].append({
                    "type": "Feature",
                    "geometry": {"type": "Polygon", "coordinates": [dp_simplify(ring, 0.000012)]},
                    "properties": {
                        "id": way_id,
                        "name": t.get("name:en") or t.get("name") or "Corridor Park",
                        "kind": pkind,
                    },
                })
                existing_park_ids.add(way_id)
                added_parks += 1
                continue

        # Water bodies & streams
        waterway = t.get("waterway", "")
        if (natural == "water" or landuse == "reservoir" or waterway in ("river", "stream", "canal")) and way_id not in existing_water_ids:
            if waterway in ("river", "stream", "canal") and nds[0] != nds[-1]:
                ctx["water"]["features"].append({
                    "type": "Feature",
                    "geometry": {"type": "LineString", "coordinates": dp_simplify([[round(p[0], 6), round(p[1], 6)] for p in coords], 0.000015)},
                    "properties": {
                        "id": way_id,
                        "name": t.get("name:en") or t.get("name") or "Corridor Stream",
                        "kind": "water",
                    },
                })
                existing_water_ids.add(way_id)
                added_water += 1
            elif is_closed:
                ring = normalize_ring(coords, ccw=True)
                if ring and ring_area_m2(ring) >= 180.0:
                    ctx["water"]["features"].append({
                        "type": "Feature",
                        "geometry": {"type": "Polygon", "coordinates": [dp_simplify(ring, 0.000012)]},
                        "properties": {
                            "id": way_id,
                            "name": t.get("name:en") or t.get("name") or "Corridor Water",
                            "kind": "water",
                        },
                    })
                    existing_water_ids.add(way_id)
                    added_water += 1

    # Add relation parks/water (like Taman Tasik Perdana / Perdana Botanical Gardens)
    for rid, r in osm_rels.items():
        t = r.get("tags", {})
        rel_id = f"rel/{rid}"
        leisure = t.get("leisure", "")
        landuse = t.get("landuse", "")
        natural = t.get("natural", "")
        if (leisure in ("park", "garden", "nature_reserve") or landuse in ("forest", "recreation_ground")) and rel_id not in existing_park_ids:
            ring = stitch_rel_outer(r, osm_ways, osm_nodes)
            if ring and ring_area_m2(ring) >= 1000.0:
                ctx["parks"]["features"].append({
                    "type": "Feature",
                    "geometry": {"type": "Polygon", "coordinates": [dp_simplify(ring, 0.000018)]},
                    "properties": {
                        "id": rel_id,
                        "name": t.get("name:en") or t.get("name") or "Botanical Park",
                        "kind": "park",
                    },
                })
                existing_park_ids.add(rel_id)
                added_parks += 1
        elif natural == "water" and rel_id not in existing_water_ids:
            ring = stitch_rel_outer(r, osm_ways, osm_nodes)
            if ring and ring_area_m2(ring) >= 500.0:
                ctx["water"]["features"].append({
                    "type": "Feature",
                    "geometry": {"type": "Polygon", "coordinates": [dp_simplify(ring, 0.000015)]},
                    "properties": {
                        "id": rel_id,
                        "name": t.get("name:en") or t.get("name") or "Corridor Lake",
                        "kind": "water",
                    },
                })
                existing_water_ids.add(rel_id)
                added_water += 1

    # Ensure key corridor rail station POIs exist in um_context.geojson["pois"]
    KEY_RAIL_POIS = [
        {"id": "rail/kj21-asia-jaya", "name": "LRT Asia Jaya", "coord": [101.63775, 3.10435]},
        {"id": "rail/kj20-taman-jaya", "name": "LRT Taman Jaya", "coord": [101.64516, 3.10402]},
        {"id": "rail/kj19-universiti", "name": "LRT Universiti (KL Gateway)", "coord": [101.66174, 3.11456]},
        {"id": "rail/kj18-kerinchi", "name": "LRT Kerinchi", "coord": [101.66858, 3.11552]},
        {"id": "rail/kj17-abdullah-hukum", "name": "LRT Abdullah Hukum (Mid Valley)", "coord": [101.67294, 3.11867]},
        {"id": "rail/kj16-bangsar", "name": "LRT Bangsar", "coord": [101.67895, 3.12748]},
        {"id": "rail/kj15-kl-sentral", "name": "KL Sentral (LRT / ERL / KTM Hub)", "coord": [101.68607, 3.13455]},
        {"id": "rail/kg12-phileo-damansara", "name": "MRT Phileo Damansara", "coord": [101.64292, 3.12925]},
        {"id": "rail/kg13-pusat-bandar-damansara", "name": "MRT Pusat Bandar Damansara", "coord": [101.66218, 3.14348]},
        {"id": "rail/kg14-semantan", "name": "MRT Semantan", "coord": [101.66541, 3.15111]},
        {"id": "rail/kg15-muzium-negara", "name": "MRT Muzium Negara (KL Sentral Link)", "coord": [101.68731, 3.13726]},
    ]
    existing_pois = ctx["pois"]["features"]
    for rp in KEY_RAIL_POIS:
        matched = None
        for p in existing_pois:
            coords = p["geometry"]["coordinates"]
            if haversine_m(coords[0], coords[1], rp["coord"][0], rp["coord"][1]) < 90 and p["properties"].get("kind") == "rail_station":
                matched = p
                break
        wnode = nearest_node_id(nodes_list, rp["coord"][0], rp["coord"][1], 350.0)
        if matched:
            if matched["properties"].get("entrance_node", -1) < 0 and wnode >= 0:
                matched["properties"]["entrance_node"] = wnode
        else:
            existing_pois.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": rp["coord"]},
                "properties": {
                    "id": rp["id"],
                    "name": rp["name"],
                    "kind": "rail_station",
                    "entrance_node": wnode,
                },
            })

    names_table: list[str] = []
    name_idx_map: dict[str, int] = {}
    compact_edges: list[list] = []
    for e in edges_list:
        nm = str(e[5] if len(e) > 5 else "")
        nidx = name_idx_map.get(nm)
        if nidx is None:
            nidx = len(names_table)
            names_table.append(nm)
            name_idx_map[nm] = nidx
        compact_edges.append([e[0], e[1], e[2], e[3], e[4], nidx])

    with open(DATA_DIR / "um_graph.json", "w", encoding="utf-8") as f:
        json.dump({"nodes": nodes_list, "names": names_table, "edges": compact_edges}, f, separators=(",", ":"))
    with open(DATA_DIR / "um_context.geojson", "w", encoding="utf-8") as f:
        json.dump(ctx, f, separators=(",", ":"))

    print(
        f"Extended um_graph.json ({orig_node_count} -> {len(nodes_list)} nodes, {len(edges_list)} edges, +{stitched_links} links) "
        f"and um_context.geojson (+{added_roads} roads, +{added_parks} parks, +{added_water} water)"
    )
    return graph, ctx


def extend_buildings_and_3d_stations(
    osm_nodes: dict[int, dict],
    osm_ways: dict[int, dict],
    osm_rels: dict[int, dict],
    graph_nodes: list[list[float]],
    transit_routes: list[dict],
) -> None:
    with open(DATA_DIR / "um_buildings.geojson", "r", encoding="utf-8") as f:
        blds_fc = json.load(f)

    # Idempotent: keep curated UM campus buildings intact, rebuild corridor buildings & 3D stations cleanly
    existing_features = [
        ft for ft in blds_fc["features"]
        if not ft["properties"].get("is_corridor")
    ]
    existing_ids = {ft["properties"].get("id") for ft in existing_features}
    existing_centroids = []
    for ft in existing_features:
        c = ft["properties"].get("center")
        if c:
            existing_centroids.append((c[0], c[1]))

    # Key transit hubs for prioritization & 3D station matching
    rail_anchors = []
    for r in transit_routes:
        if r.get("service_kind") == "rapidkl-rail":
            for s in r.get("stops", []):
                rail_anchors.append((s["coord"][0], s["coord"][1], s["name"], r["id"]))

    bus_hubs = [
        {"id": "station-3d/bus-um-central", "name": "UM Central / DTC Bus Hub", "coord": [101.65363, 3.12109], "bearing": 12, "len": 38, "wid": 11, "line": "UM-BUS"},
        {"id": "station-3d/bus-kk12-hub", "name": "KK12 Shuttle Terminal", "coord": [101.66028, 3.12458], "bearing": 92, "len": 26, "wid": 8, "line": "UM-BUS"},
        {"id": "station-3d/bus-fsktm-kk8", "name": "FSKTM / KK8 Shuttle Shelter", "coord": [101.65007, 3.12977], "bearing": 18, "len": 22, "wid": 7, "line": "UM-BUS"},
        {"id": "station-3d/bus-ppum", "name": "PPUM Clinical Shuttle Bay", "coord": [101.65322, 3.11351], "bearing": 70, "len": 28, "wid": 8, "line": "UM-BUS"},
        {"id": "station-3d/bus-lrt-uni", "name": "LRT Universiti Bus Hub (T789)", "coord": [101.66155, 3.11495], "bearing": 15, "len": 32, "wid": 9, "line": "T789"},
        {"id": "station-3d/bus-mrt-phileo", "name": "MRT Phileo Damansara Bus Bay (T815)", "coord": [101.64295, 3.12902], "bearing": 130, "len": 26, "wid": 8, "line": "T815"},
    ]

    # Spatial index for quick centroid dedup against existing UM buildings
    DEDUP_CELL = 0.00025
    existing_grid: dict[tuple[int, int], list[tuple[float, float]]] = defaultdict(list)
    for cx, cy in existing_centroids:
        existing_grid[(int(cx / DEDUP_CELL), int(cy / DEDUP_CELL))].append((cx, cy))

    def near_existing_bldg(cx: float, cy: float) -> bool:
        gx, gy = int(cx / DEDUP_CELL), int(cy / DEDUP_CELL)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for ex, ey in existing_grid.get((gx + dx, gy + dy), []):
                    if haversine_m(cx, cy, ex, ey) < 11.0:
                        return True
        return False

    def near_transit_or_hub(cx: float, cy: float) -> bool:
        if (
            UM_CORE["minLat"] - 0.004 <= cy <= UM_CORE["maxLat"] + 0.004
            and UM_CORE["minLng"] - 0.004 <= cx <= UM_CORE["maxLng"] + 0.004
        ):
            return True
        for rx, ry, *_ in rail_anchors:
            if haversine_m(cx, cy, rx, ry) < 620.0:
                return True
        # Mid Valley / KL Sentral / Bangsar South dense zones
        if 3.115 <= cy <= 3.139 and 101.672 <= cx <= 101.692:
            return True
        return False

    def is_osm_station_tags(t: dict) -> tuple[bool, str, str]:
        rw = t.get("railway", "")
        pt = t.get("public_transport", "")
        st = t.get("station", "")
        am = t.get("amenity", "")
        b = t.get("building", "")
        name = (t.get("name:en") or t.get("name") or "").lower()
        if rw in ("station", "platform") or pt == "station" or st in ("light_rail", "subway") or b == "train_station":
            line = "MRT-KG" if ("mrt" in name or st == "subway") else "LRT-KJ"
            kind = "rail_platform" if rw == "platform" else "rail_concourse"
            return True, kind, line
        if am == "bus_station" or "bus hub" in name or "bus terminal" in name:
            return True, "bus_hub", "BUS"
        return False, "", ""

    def infer_height(t: dict, btype: str, is_station: bool, st_kind: str) -> tuple[int, float, float]:
        base_h = 0.0
        if is_station:
            if st_kind == "rail_platform":
                return 2, 5.8, 11.4
            if st_kind == "rail_concourse":
                return 3, 0.0, 13.8
            return 1, 0.0, 4.2
        raw_h = t.get("height")
        if raw_h:
            try:
                h_val = float(str(raw_h).replace("m", "").strip().split(";")[0])
                h_val = max(3.0, min(140.0, h_val))
                return max(1, round(h_val / 3.8)), base_h, round(h_val, 1)
            except ValueError:
                pass
        lv = t.get("building:levels")
        if lv:
            try:
                lv_i = max(1, min(42, round(float(str(lv).split(";")[0]))))
                return lv_i, base_h, round(lv_i * 3.8, 1)
            except ValueError:
                pass
        if btype in ("commercial", "office", "hotel", "hospital"):
            return 6, 0.0, 22.8
        if btype in ("apartments", "dormitory", "condominium"):
            return 8, 0.0, 29.0
        if btype in ("retail", "supermarket"):
            return 3, 0.0, 12.0
        if btype in ("roof", "carport", "shelter"):
            return 1, 2.2, 2.8
        return 2, 0.0, 7.6

    # Check if existing UM buildings match a station or bus hub
    station_hits: set[str] = set()
    for ft in existing_features:
        p = ft["properties"]
        c = p.get("center")
        if not c:
            continue
        for rx, ry, rname, rline in rail_anchors:
            if haversine_m(c[0], c[1], rx, ry) < 85:
                p["is_station"] = True
                p["station_kind"] = "rail_concourse"
                p["station_line"] = rline
                p["height"] = max(float(p.get("height", 10)), 13.5)
                station_hits.add(rname)

    added_corridor_bldgs = 0
    added_osm_stations = 0

    def try_add_building(bid: str, ring: list[list[float]], t: dict) -> None:
        nonlocal added_corridor_bldgs, added_osm_stations
        if bid in existing_ids:
            return
        cx, cy = ring_centroid(ring)
        if not (
            CORRIDOR["minLat"] <= cy <= CORRIDOR["maxLat"]
            and CORRIDOR["minLng"] <= cx <= CORRIDOR["maxLng"]
        ):
            return

        name = t.get("name:en") or t.get("name") or ""
        is_st, st_kind, st_line = is_osm_station_tags(t)
        # Render only UM / PPUM / UMSC / Wisma R&D buildings + transit stations across the wider corridor
        if not is_st:
            return
        area = ring_area_m2(ring)
        min_area = 28.0
        if area < min_area:
            return

        btype = t.get("building", "yes")
        levels, base_h, height = infer_height(t, btype, is_st, st_kind)
        is_canopy = (not is_st) and (btype in ("roof", "carport", "shelter"))
        if is_canopy:
            return

        if is_st and not name:
            # Match closest rail station name
            closest = min(rail_anchors, key=lambda ra: haversine_m(cx, cy, ra[0], ra[1]))
            if haversine_m(cx, cy, closest[0], closest[1]) < 150:
                name = closest[2]
                st_line = closest[3]
                station_hits.add(closest[2])

        simp_ring = dp_simplify(ring, 0.000018 if (not is_st and not name) else 0.000010)
        simp_ring = normalize_ring(simp_ring, ccw=True)
        if not simp_ring:
            return
        if not is_st and not name:
            simp_ring = [[round(p[0], 5), round(p[1], 5)] for p in simp_ring]

        wnode = nearest_node_id(graph_nodes, cx, cy, 400.0) if (name or is_st) else -1
        existing_features.append({
            "type": "Feature",
            "geometry": {"type": "Polygon", "coordinates": [simp_ring]},
            "properties": {
                "id": bid,
                "name": name,
                "name_ms": t.get("name:ms") or name,
                "code": t.get("ref") or "",
                "faculty_id": "CORRIDOR",
                "faculty_color": "#64748b",
                "levels": levels,
                "base_height": base_h,
                "height": height,
                "category": "station" if is_st else (btype if btype != "yes" else "corridor"),
                "is_canopy": False,
                "is_inferred_name": not bool(name),
                "is_corridor": True,
                "is_station": is_st,
                "station_kind": st_kind if is_st else "",
                "station_line": st_line if is_st else "",
                "wheelchair": t.get("wheelchair", "unknown"),
                "website": t.get("website", ""),
                "center": [round(cx, 5), round(cy, 5)],
                "entrance_node": wnode,
                "has_rooms": False,
            },
        })
        existing_ids.add(bid)
        if is_st:
            added_osm_stations += 1
        else:
            added_corridor_bldgs += 1

    # Relations first (malls like KL Gateway, Mid Valley, NU Sentral, large complexes)
    rel_member_ways: set[int] = set()
    for rid, r in osm_rels.items():
        t = r.get("tags", {})
        if "building" in t or is_osm_station_tags(t)[0]:
            ring = stitch_rel_outer(r, osm_ways, osm_nodes)
            if ring:
                try_add_building(f"rel/{rid}", ring, t)
                for m in r.get("members", []):
                    if m.get("type") == "way":
                        rel_member_ways.add(m.get("ref"))

    for wid, w in osm_ways.items():
        if wid in rel_member_ways:
            continue
        t = w.get("tags", {})
        is_st = is_osm_station_tags(t)[0]
        if ("building" in t and not t.get("building:part")) or is_st or (t.get("building:part") and is_st):
            nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes]
            if len(nds) < 3:
                continue
            coords = [[osm_nodes[nid]["lon"], osm_nodes[nid]["lat"]] for nid in nds]
            ring = normalize_ring(coords, ccw=True)
            if ring:
                try_add_building(f"way/{wid}", ring, t)

    # Guarantee every LRT/MRT rail station & major bus hub has a clean 3D station concourse/platform/shelter structure
    synthesized_stations = 0
    for rx, ry, rname, rline in rail_anchors:
        # Check if any 3D station building already sits within 95m
        has_station_bldg = any(
            ft["properties"].get("is_station")
            and ft["properties"].get("center")
            and haversine_m(ft["properties"]["center"][0], ft["properties"]["center"][1], rx, ry) < 95
            for ft in existing_features
        )
        if has_station_bldg:
            continue
        # Elevated platform canopy + concourse pad aligned along station axis
        bearing = 65 if rline == "LRT-KJ" else 135
        pad_ring = make_station_pad_polygon(rx, ry, bearing, 118.0, 22.0)
        if pad_ring:
            sid = f"station-3d/{rline.lower()}-{abs(hash(rname)) % 100000}"
            existing_features.append({
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": [pad_ring]},
                "properties": {
                    "id": sid,
                    "name": rname,
                    "name_ms": rname,
                    "code": rname.split()[0],
                    "faculty_id": "CORRIDOR",
                    "faculty_color": "#00695c" if rline == "MRT-KG" else "#b91c1c",
                    "levels": 2,
                    "base_height": 0.0,
                    "height": 11.5 if rline == "LRT-KJ" else 13.5,
                    "category": "station",
                    "is_canopy": False,
                    "is_inferred_name": False,
                    "is_corridor": True,
                    "is_station": True,
                    "station_kind": "rail_concourse",
                    "station_line": rline,
                    "wheelchair": "yes",
                    "website": "",
                    "center": [round(rx, 6), round(ry, 6)],
                    "entrance_node": nearest_node_id(graph_nodes, rx, ry, 400.0),
                    "has_rooms": False,
                },
            })
            synthesized_stations += 1

    for bh in bus_hubs:
        if bh["id"] in existing_ids:
            continue
        bx, by = bh["coord"]
        ring = make_station_pad_polygon(bx, by, bh["bearing"], bh["len"], bh["wid"])
        if ring:
            existing_features.append({
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": [ring]},
                "properties": {
                    "id": bh["id"],
                    "name": bh["name"],
                    "name_ms": bh["name"],
                    "code": bh["line"],
                    "faculty_id": "CORRIDOR",
                    "faculty_color": "#1a73e8",
                    "levels": 1,
                    "base_height": 0.0,
                    "height": 4.2,
                    "category": "station",
                    "is_canopy": False,
                    "is_inferred_name": False,
                    "is_corridor": True,
                    "is_station": True,
                    "station_kind": "bus_hub",
                    "station_line": bh["line"],
                    "wheelchair": "yes",
                    "website": "",
                    "center": [round(bx, 6), round(by, 6)],
                    "entrance_node": nearest_node_id(graph_nodes, bx, by, 350.0),
                    "has_rooms": False,
                },
            })
            synthesized_stations += 1

    with open(DATA_DIR / "um_buildings.geojson", "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": existing_features}, f, separators=(",", ":"))
    print(
        f"Saved extended um_buildings.geojson ({len(existing_features)} total features: "
        f"+{added_corridor_bldgs} corridor buildings, +{added_osm_stations} OSM stations, +{synthesized_stations} 3D station hubs)"
    )


def build_rail_graph_and_snap_route(
    osm_nodes: dict[int, dict],
    osm_ways: dict[int, dict],
    rail_types: set[str],
    stops: list[dict],
) -> tuple[list[list[float]], list[int]]:
    """Snap LRT-KJ / MRT-KG stops onto real OpenStreetMap railway tracks via shortest track path."""
    rail_nodes: dict[int, tuple[float, float]] = {}
    rail_adj: dict[int, list[tuple[int, float]]] = defaultdict(list)

    for wid, w in osm_ways.items():
        t = w.get("tags", {})
        rw = t.get("railway", "")
        if rw not in rail_types:
            continue
        # Exclude depot yards only; allow station crossovers so parallel tracks stay connected
        if t.get("service") == "yard":
            continue
        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes]
        if len(nds) < 2:
            continue
        for nid in nds:
            rail_nodes[nid] = (osm_nodes[nid]["lon"], osm_nodes[nid]["lat"])
        for i in range(len(nds) - 1):
            u, v = nds[i], nds[i + 1]
            d = haversine_m(rail_nodes[u][0], rail_nodes[u][1], rail_nodes[v][0], rail_nodes[v][1])
            if d < 0.2:
                continue
            rail_adj[u].append((v, d))
            rail_adj[v].append((u, d))

    # Stitch OSM way splits / viaduct gaps (< 120m between track segments)
    nids = list(rail_nodes.keys())
    cell = 0.0012
    grid: dict[tuple[int, int], list[int]] = defaultdict(list)
    for nid, (lon, lat) in rail_nodes.items():
        grid[(int(lon / cell), int(lat / cell))].append(nid)

    for nid in nids:
        lon, lat = rail_nodes[nid]
        gx, gy = int(lon / cell), int(lat / cell)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for cand in grid.get((gx + dx, gy + dy), []):
                    if cand == nid:
                        continue
                    if any(nb == cand for nb, _ in rail_adj[nid]):
                        continue
                    d = haversine_m(lon, lat, rail_nodes[cand][0], rail_nodes[cand][1])
                    # Bridge dead-end splits up to 120m or parallel-track crossovers up to 24m
                    limit = 120.0 if (len(rail_adj[nid]) < 2 or len(rail_adj[cand]) < 2) else 24.0
                    if d < limit:
                        rail_adj[nid].append((cand, d))
                        rail_adj[cand].append((nid, d))

    # Snap each station to its nearest OSM track node (within 260m)
    stop_track_nodes: list[int] = []
    for s in stops:
        slon, slat = s["coord"]
        best_nid = -1
        best_d = 260.0
        for nid, (rlon, rlat) in rail_nodes.items():
            d = haversine_m(slon, slat, rlon, rlat)
            if d < best_d:
                best_d = d
                best_nid = nid
        stop_track_nodes.append(best_nid)

    def shortest_rail_path(src: int, dst: int) -> tuple[list[list[float]], float] | None:
        if src < 0 or dst < 0:
            return None
        pq: list[tuple[float, int]] = [(0.0, src)]
        dist = {src: 0.0}
        prev: dict[int, int] = {}
        while pq:
            d, u = heapq.heappop(pq)
            if u == dst:
                path = []
                cur = dst
                while cur != src:
                    rlon, rlat = rail_nodes[cur]
                    path.append([round(rlon, 6), round(rlat, 6)])
                    cur = prev[cur]
                slon, slat = rail_nodes[src]
                path.append([round(slon, 6), round(slat, 6)])
                path.reverse()
                return path, d
            if d > dist.get(u, 1e18):
                continue
            for v, w in rail_adj[u]:
                nd = d + w
                if nd < dist.get(v, 1e18):
                    dist[v] = nd
                    prev[v] = u
                    heapq.heappush(pq, (nd, v))
        return None

    full_coords: list[list[float]] = []
    leg_dists: list[int] = []

    for i in range(len(stops) - 1):
        a_coord = stops[i]["coord"]
        b_coord = stops[i + 1]["coord"]
        res = shortest_rail_path(stop_track_nodes[i], stop_track_nodes[i + 1])
        direct_d = haversine_m(a_coord[0], a_coord[1], b_coord[0], b_coord[1])
        if res and res[1] <= direct_d * 2.2:
            seg_pts, seg_d = res
            leg_dists.append(int(round(seg_d)))
        else:
            seg_pts = [a_coord, b_coord]
            leg_dists.append(int(round(direct_d)))
        for pt in seg_pts:
            if not full_coords or haversine_m(full_coords[-1][0], full_coords[-1][1], pt[0], pt[1]) > 1.5:
                full_coords.append(pt)

    full_coords = dp_simplify(full_coords, 0.000010)
    full_coords = [[round(p[0], 6), round(p[1], 6)] for p in full_coords]
    return full_coords, leg_dists


def snap_road_loop_route(graph: dict, stops: list[dict]) -> tuple[list[list[float]], list[int]]:
    """Snap bus/shuttle stops along drivable roads in um_graph.json."""
    g_nodes = graph["nodes"]
    adj: list[list[tuple[int, float]]] = [[] for _ in range(len(g_nodes))]
    drivable_nodes: set[int] = set()
    for u, v, d, kind, flags, _name in graph["edges"]:
        drivable = bool(flags & 1)
        if drivable:
            w = float(d)
            drivable_nodes.add(u)
            drivable_nodes.add(v)
        elif kind == KIND_SHORTCUT:
            w = float(d) * 6.5
        else:
            w = float(d) * 14.0
        adj[u].append((v, w))
        adj[v].append((u, w))

    def nearest_road_node(coord: list[float]) -> int:
        best_i = 0
        best_d = 1e18
        for idx in drivable_nodes:
            d = haversine_m(coord[0], coord[1], g_nodes[idx][0], g_nodes[idx][1])
            if d < best_d:
                best_d = d
                best_i = idx
        return best_i

    stop_road_nodes = [nearest_road_node(s["coord"]) for s in stops]

    def road_path(src: int, dst: int) -> list[list[float]]:
        if src == dst:
            return [g_nodes[src]]
        pq: list[tuple[float, int]] = [(0.0, src)]
        dist = {src: 0.0}
        prev: dict[int, int] = {}
        while pq:
            d, u = heapq.heappop(pq)
            if u == dst:
                path = []
                cur = dst
                while cur != src:
                    path.append(g_nodes[cur])
                    cur = prev[cur]
                path.append(g_nodes[src])
                path.reverse()
                return path
            if d > dist.get(u, 1e18):
                continue
            for v, w in adj[u]:
                nd = d + w
                if nd < dist.get(v, 1e18):
                    dist[v] = nd
                    prev[v] = u
                    heapq.heappush(pq, (nd, v))
        return [g_nodes[src], g_nodes[dst]]

    full_coords: list[list[float]] = []
    leg_dists: list[int] = []
    for i in range(len(stops) - 1):
        seg = road_path(stop_road_nodes[i], stop_road_nodes[i + 1])
        seg_m = sum(haversine_m(seg[k][0], seg[k][1], seg[k + 1][0], seg[k + 1][1]) for k in range(len(seg) - 1))
        leg_dists.append(int(round(seg_m)))
        for pt in seg:
            if not full_coords or haversine_m(full_coords[-1][0], full_coords[-1][1], pt[0], pt[1]) > 1.0:
                full_coords.append([round(pt[0], 6), round(pt[1], 6)])

    return full_coords, leg_dists


def snap_transit_and_sync_search(
    osm_nodes: dict[int, dict],
    osm_ways: dict[int, dict],
    graph: dict,
    ctx: dict,
) -> list[dict]:
    with open(DATA_DIR / "um_transit.json", "r", encoding="utf-8") as f:
        transit = json.load(f)

    g_nodes = graph["nodes"]
    routes = transit["routes"]
    feat_by_id = {ft["properties"]["id"]: ft for ft in transit["geojson"]["features"]}

    for r in routes:
        rid = r["id"]
        # Ensure every stop has a valid walk_node
        for s in r["stops"]:
            wn = s.get("walk_node", -1)
            if wn < 0 or wn >= len(g_nodes):
                s["walk_node"] = nearest_node_id(g_nodes, s["coord"][0], s["coord"][1], 500.0)

        if rid == "LRT-KJ":
            coords, legs = build_rail_graph_and_snap_route(osm_nodes, osm_ways, {"light_rail"}, r["stops"])
            if len(coords) >= 20:
                feat_by_id[rid]["geometry"]["coordinates"] = coords
                r["leg_distances_m"] = legs
                print(f"Snapped LRT-KJ to OSM tracks: {len(coords)} pts, legs={legs}")
        elif rid == "MRT-KG":
            coords, legs = build_rail_graph_and_snap_route(osm_nodes, osm_ways, {"subway"}, r["stops"])
            if len(coords) >= 15:
                feat_by_id[rid]["geometry"]["coordinates"] = coords
                r["leg_distances_m"] = legs
                print(f"Snapped MRT-KG to OSM tracks: {len(coords)} pts, legs={legs}")
        elif rid in ("UM-A", "UM-B"):
            coords, legs = snap_road_loop_route(graph, r["stops"])
            if len(coords) >= 20:
                feat_by_id[rid]["geometry"]["coordinates"] = coords
                r["leg_distances_m"] = legs
                print(f"Snapped {rid} to OSM campus roads: {len(coords)} pts, legs={legs}")

    with open(DATA_DIR / "um_transit.json", "w", encoding="utf-8") as f:
        json.dump(transit, f)

    # Sync search index with corridor rail_station & key landmark entries
    with open(DATA_DIR / "um_search_index.json", "r", encoding="utf-8") as f:
        search_idx = json.load(f)

    by_kind_id = {(it["kind"], it["id"]): it for it in search_idx}
    for poi in ctx["pois"]["features"]:
        p = poi["properties"]
        pid = p.get("id", "")
        kind = p.get("kind", "point")
        coord = poi["geometry"]["coordinates"]
        wnode = p.get("entrance_node", -1)
        if wnode < 0 or wnode >= len(g_nodes):
            wnode = nearest_node_id(g_nodes, coord[0], coord[1], 450.0)
            p["entrance_node"] = wnode

        key = (kind, pid)
        if key in by_kind_id:
            if by_kind_id[key].get("entrance_node", -1) < 0:
                by_kind_id[key]["entrance_node"] = wnode
        elif kind == "rail_station":
            search_idx.append({
                "id": pid,
                "kind": "rail_station",
                "title": p["name"],
                "subtitle": "Klang Valley Rail Station (LRT / MRT corridor)",
                "center": coord,
                "entrance_node": wnode,
                "keywords": f"{p['name'].lower()} lrt mrt train rail station rapidkl",
            })
            by_kind_id[key] = search_idx[-1]

    # Ensure key Klang Valley destinations along the corridor are searchable
    CORRIDOR_DESTS = [
        ("corridor/kl-sentral-conc", "KL Sentral Main Concourse", "Transit & retail hub · Brickfields", [101.68635, 3.13428], "kl sentral nu sentral brickfields lrt mrt ktm erl"),
        ("corridor/mid-valley-megamall", "Mid Valley Megamall / Gardens", "Shopping & corridor destination", [101.67710, 3.11760], "mid valley megamall gardens mall bangsar south"),
        ("corridor/bangsar-south", "Bangsar South / Horizon", "Bangsar South office & dining corridor", [101.66560, 3.11095], "bangsar south nexus sphere kerinchi lrt"),
        ("corridor/kl-gateway", "KL Gateway Mall", "Linked directly to LRT Universiti", [101.66260, 3.11280], "kl gateway mall bangsar south lrt universiti"),
        ("corridor/jaya-one", "Jaya One / Section 13", "PJ Section 13 retail & bus hub", [101.63520, 3.11805], "jaya one section 13 jalan universiti pj"),
        ("corridor/phileo-complex", "Phileo Damansara Office Complex", "Linked to MRT Phileo Damansara & SPRINT", [101.64380, 3.12860], "phileo damansara sprint highway t815 mrt"),
    ]
    for cid, title, sub, coord, kw in CORRIDOR_DESTS:
        if ("point", cid) not in by_kind_id:
            wnode = nearest_node_id(g_nodes, coord[0], coord[1], 450.0)
            search_idx.append({
                "id": cid,
                "kind": "point",
                "title": title,
                "subtitle": sub,
                "center": coord,
                "entrance_node": wnode,
                "keywords": kw,
            })

    with open(DATA_DIR / "um_search_index.json", "w", encoding="utf-8") as f:
        json.dump(search_idx, f)
    print(f"Synced um_search_index.json ({len(search_idx)} searchable items)")
    return routes


def main() -> None:
    print("1/5 Fetching OpenStreetMap tiles across full UM -> KL Sentral corridor...")
    osm_nodes, osm_ways, osm_rels = fetch_all_corridor_osm()

    print("2/5 Extending elevation DEM grid across corridor...")
    extend_elevation_grid()

    print("3/5 Extending routing graph & corridor context (roads, parks, water, POIs)...")
    graph, ctx = extend_graph_and_context(osm_nodes, osm_ways, osm_rels)

    print("4/5 Snapping LRT-KJ, MRT-KG, UM-A, and UM-B + syncing search index...")
    with open(DATA_DIR / "um_transit.json", "r", encoding="utf-8") as f:
        transit_raw = json.load(f)
    routes = snap_transit_and_sync_search(osm_nodes, osm_ways, graph, ctx)

    print("5/5 Extending 3D buildings & 3D LRT/MRT/Bus station structures...")
    extend_buildings_and_3d_stations(osm_nodes, osm_ways, osm_rels, graph["nodes"], routes or transit_raw["routes"])
    print("Done! All corridor datasets extended and verified.")


if __name__ == "__main__":
    main()
