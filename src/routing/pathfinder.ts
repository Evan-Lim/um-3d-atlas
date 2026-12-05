import type {
  ComputedRoute,
  GraphData,
  RouteMode,
  RouteStep,
  RouteWaypoint,
  SearchItem,
  TransitData,
  TransitRoute,
} from '../types/map';
import {
  evaluateRoadCongestion,
  getDriveEdgeTrafficFactor,
  type TrafficLevel,
} from '../utils/trafficUtils';

const METERS_PER_LAT = 110540;
const METERS_PER_LON = 111320 * Math.cos((3.122 * Math.PI) / 180);

const KIND_NAMES: Record<number, 'road' | 'footway' | 'shortcut' | 'steps'> = {
  0: 'road',
  1: 'footway',
  2: 'shortcut',
  3: 'steps',
};

interface AdjEdge {
  to: number;
  dist: number;
  kind: number;
  flags: number;
  name: string;
}

export function distMeters(a: [number, number], b: [number, number]): number {
  const dx = (b[0] - a[0]) * METERS_PER_LON;
  const dy = (b[1] - a[1]) * METERS_PER_LAT;
  return Math.hypot(dx, dy);
}

function compassDirection(from: [number, number], to: [number, number]): string {
  const dx = (to[0] - from[0]) * METERS_PER_LON;
  const dy = (to[1] - from[1]) * METERS_PER_LAT;
  const deg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return dirs[Math.round(deg / 45) % 8];
}

function turnVerb(p0: [number, number], p1: [number, number], p2: [number, number]): string {
  const ax = (p1[0] - p0[0]) * METERS_PER_LON;
  const ay = (p1[1] - p0[1]) * METERS_PER_LAT;
  const bx = (p2[0] - p1[0]) * METERS_PER_LON;
  const by = (p2[1] - p1[1]) * METERS_PER_LAT;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 0.5 || lb < 0.5) return 'Continue';
  const dot = (ax * bx + ay * by) / (la * lb);
  const cross = (ax * by - ay * bx) / (la * lb);
  const ang = (Math.atan2(cross, dot) * 180) / Math.PI;
  if (ang > 35 && ang < 135) return 'Turn left';
  if (ang >= 15 && ang <= 35) return 'Keep left';
  if (ang < -35 && ang > -135) return 'Turn right';
  if (ang <= -15 && ang >= -35) return 'Keep right';
  if (Math.abs(ang) >= 135) return 'Make a U-turn';
  return 'Continue straight';
}

class MinHeap {
  private data: { node: number; f: number }[] = [];

  get size() {
    return this.data.length;
  }

  push(node: number, f: number) {
    this.data.push({ node, f });
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].f <= this.data[i].f) break;
      const tmp = this.data[p];
      this.data[p] = this.data[i];
      this.data[i] = tmp;
      i = p;
    }
  }

  pop(): { node: number; f: number } | undefined {
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0 && last) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      while (true) {
        let best = i;
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        if (l < n && this.data[l].f < this.data[best].f) best = l;
        if (r < n && this.data[r].f < this.data[best].f) best = r;
        if (best === i) break;
        const tmp = this.data[i];
        this.data[i] = this.data[best];
        this.data[best] = tmp;
        i = best;
      }
    }
    return top;
  }
}

export interface ScenicContextData {
  parks?: GeoJSON.FeatureCollection;
  water?: GeoJSON.FeatureCollection;
  jogging?: GeoJSON.FeatureCollection;
}

function collectSampleCoords(fc: GeoJSON.FeatureCollection | undefined, maxStride = 3): [number, number][] {
  if (!fc?.features) return [];
  const pts: [number, number][] = [];
  for (const ft of fc.features) {
    const geom = ft.geometry;
    if (!geom) continue;
    if (geom.type === 'Point') {
      pts.push(geom.coordinates as [number, number]);
    } else if (geom.type === 'LineString') {
      for (let i = 0; i < geom.coordinates.length; i += maxStride) {
        pts.push(geom.coordinates[i] as [number, number]);
      }
    } else if (geom.type === 'Polygon') {
      const ring = geom.coordinates[0] || [];
      if (ring.length > 0) {
        let sx = 0;
        let sy = 0;
        for (let i = 0; i < ring.length; i += 1) {
          sx += ring[i][0];
          sy += ring[i][1];
        }
        pts.push([sx / ring.length, sy / ring.length]);
        for (let i = 0; i < ring.length; i += Math.max(4, Math.floor(ring.length / 4))) {
          pts.push(ring[i] as [number, number]);
        }
      }
    } else if (geom.type === 'MultiPolygon') {
      const ring = geom.coordinates[0]?.[0] || [];
      if (ring.length > 0) {
        let sx = 0;
        let sy = 0;
        for (let i = 0; i < ring.length; i += 1) {
          sx += ring[i][0];
          sy += ring[i][1];
        }
        pts.push([sx / ring.length, sy / ring.length]);
      }
    }
  }
  return pts;
}

const NODE_GRID_CELL_DEG = 0.0015; // ~166m at KL latitude

export class CampusRouter {
  private nodes: [number, number][];
  private adj: AdjEdge[][];
  private drivableNodes: Set<number>;
  private bikeableNodes: Set<number>;
  private accessibleNodes: Set<number>;
  private nodeGrid: Map<number, number[]>;
  private nodeScenicScore: Float32Array;
  private scenicAnchorNodes: number[] = [];
  private transitRoutes: TransitRoute[] = [];
  private routePolylines = new Map<string, [number, number][]>();

  constructor(graph: GraphData, transit?: TransitData, scenicContext?: ScenicContextData) {
    this.nodes = graph.nodes;
    this.adj = Array.from({ length: graph.nodes.length }, () => []);
    this.drivableNodes = new Set();
    this.bikeableNodes = new Set();
    this.accessibleNodes = new Set();
    this.nodeGrid = new Map();
    this.nodeScenicScore = new Float32Array(graph.nodes.length);

    for (let i = 0; i < graph.nodes.length; i += 1) {
      const [lon, lat] = graph.nodes[i];
      const key = this.gridKey(this.gridX(lon), this.gridY(lat));
      const bucket = this.nodeGrid.get(key);
      if (bucket) {
        bucket.push(i);
      } else {
        this.nodeGrid.set(key, [i]);
      }
    }

    const namesTable = graph.names;
    for (const [u, v, dist, kind, flags, nameRef] of graph.edges) {
      const name = typeof nameRef === 'number' ? (namesTable?.[nameRef] ?? '') : nameRef;
      this.adj[u].push({ to: v, dist, kind, flags, name });
      this.adj[v].push({ to: u, dist, kind, flags, name });
      if (flags & 1) {
        this.drivableNodes.add(u);
        this.drivableNodes.add(v);
      }
      if (kind !== 3 && ((flags & 1) || (flags & 2))) {
        this.bikeableNodes.add(u);
        this.bikeableNodes.add(v);
      }
      if (kind !== 3 && flags & 2) {
        this.accessibleNodes.add(u);
        this.accessibleNodes.add(v);
      }
    }

    if (transit) {
      this.transitRoutes = transit.routes;
      for (const ft of transit.geojson.features) {
        const rid = String((ft.properties as Record<string, unknown>)?.id ?? '');
        if (ft.geometry.type === 'LineString' && rid) {
          this.routePolylines.set(rid, ft.geometry.coordinates as [number, number][]);
        }
      }
    }

    if (scenicContext) {
      this.computeScenicScores(scenicContext);
    }
  }

  private gridX(lon: number): number {
    return Math.floor((lon - 100.0) / NODE_GRID_CELL_DEG);
  }

  private gridY(lat: number): number {
    return Math.floor((lat - 2.0) / NODE_GRID_CELL_DEG);
  }

  private gridKey(gx: number, gy: number): number {
    return ((gx & 0xffff) << 16) | (gy & 0xffff);
  }

  private computeScenicScores(ctx: ScenicContextData) {
    const waterPts = collectSampleCoords(ctx.water, 2);
    const parkPts = collectSampleCoords(ctx.parks, 3);
    const jogPts = collectSampleCoords(ctx.jogging, 3);
    const n = this.nodes.length;
    const waterScores = new Float32Array(n);
    const parkScores = new Float32Array(n);
    const jogScores = new Float32Array(n);

    const stampRadius = (
      pts: [number, number][],
      radiusM: number,
      maxWeight: number,
      target: Float32Array,
    ) => {
      for (let p = 0; p < pts.length; p += 1) {
        const pt = pts[p];
        const gx = this.gridX(pt[0]);
        const gy = this.gridY(pt[1]);
        for (let dx = -1; dx <= 1; dx += 1) {
          for (let dy = -1; dy <= 1; dy += 1) {
            const bucket = this.nodeGrid.get(this.gridKey(gx + dx, gy + dy));
            if (!bucket) continue;
            for (let k = 0; k < bucket.length; k += 1) {
              const ni = bucket[k];
              const d = distMeters(this.nodes[ni], pt);
              if (d < radiusM) {
                const s = maxWeight * (1 - d / radiusM);
                if (s > target[ni]) target[ni] = s;
              }
            }
          }
        }
      }
    };

    stampRadius(waterPts, 150, 0.55, waterScores);
    stampRadius(parkPts, 120, 0.42, parkScores);
    stampRadius(jogPts, 55, 0.48, jogScores);

    const candidates: { idx: number; score: number }[] = [];
    for (let i = 0; i < n; i += 1) {
      const total = Math.min(1, waterScores[i] + parkScores[i] + jogScores[i]);
      this.nodeScenicScore[i] = total;
      if (total >= 0.42 && this.adj[i].length >= 2) {
        candidates.push({ idx: i, score: total });
      }
    }

    // Select up to 18 well-spaced high-scenic campus anchors (Tasik Varsiti, Rimba Ilmu, parks)
    candidates.sort((a, b) => b.score - a.score);
    const picked: number[] = [];
    for (const c of candidates) {
      if (picked.length >= 18) break;
      const tooClose = picked.some((p) => distMeters(this.nodes[p], this.nodes[c.idx]) < 150);
      if (!tooClose) picked.push(c.idx);
    }
    this.scenicAnchorNodes = picked;
  }

  findNearestNode(coord: [number, number], mode: RouteMode = 'walk', stepFree = false): number {
    let bestIdx = 0;
    let bestD = Infinity;
    const filterSet =
      mode === 'drive'
        ? this.drivableNodes
        : mode === 'bike'
          ? this.bikeableNodes.size > 0
            ? this.bikeableNodes
            : null
          : stepFree
            ? this.accessibleNodes
            : null;

    const gx0 = this.gridX(coord[0]);
    const gy0 = this.gridY(coord[1]);
    const maxRing = 18;
    let stopRing = maxRing;

    for (let ring = 0; ring <= stopRing; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dy = -ring; dy <= ring; dy += 1) {
          if (ring > 0 && Math.abs(dx) !== ring && Math.abs(dy) !== ring) continue;
          const bucket = this.nodeGrid.get(this.gridKey(gx0 + dx, gy0 + dy));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const idx = bucket[k];
            if (filterSet && !filterSet.has(idx)) continue;
            const d = distMeters(coord, this.nodes[idx]);
            if (d < bestD) {
              bestD = d;
              bestIdx = idx;
            }
          }
        }
      }
      if (bestD < Infinity && ring * 165 > bestD + 165) {
        break;
      }
      if (bestD < Infinity && stopRing === maxRing) {
        stopRing = Math.min(maxRing, ring + 1);
      }
    }

    if (bestD < Infinity) return bestIdx;

    for (let i = 0; i < this.nodes.length; i++) {
      if (filterSet && !filterSet.has(i)) continue;
      const d = distMeters(coord, this.nodes[i]);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private edgeKey(u: number, v: number): string {
    return u < v ? `${u}:${v}` : `${v}:${u}`;
  }

  private edgeWeight(
    edge: AdjEdge,
    fromNode: number,
    mode: 'walk' | 'bike' | 'drive',
    stepFree: boolean,
    scenic = false,
    penalizedEdges?: Set<string>,
    trafficDate?: Date,
  ): number {
    const penalty = penalizedEdges?.has(this.edgeKey(fromNode, edge.to)) ? 2.35 : 1.0;

    if (mode === 'drive') {
      if (!(edge.flags & 1)) return Infinity;
      const tf = trafficDate
        ? getDriveEdgeTrafficFactor(edge.name, this.nodes[edge.to], trafficDate)
        : 1.0;
      return edge.dist * (1 + (tf - 1) * 0.48) * penalty;
    }
    if (scenic) {
      const green = this.nodeScenicScore[edge.to] || 0;
      const greenDiscount = 1 - green * 0.42; // up to 42% preference for lakes, parks, & jogging paths
      if (mode === 'bike') {
        if (edge.kind === 3 || !((edge.flags & 1) || (edge.flags & 2))) return Infinity;
        if (edge.kind === 1 || edge.kind === 2) return edge.dist * 0.78 * greenDiscount * penalty;
        return edge.dist * 1.45 * greenDiscount * penalty;
      }
      if (stepFree && (edge.kind === 3 || !(edge.flags & 2))) return Infinity;
      if (edge.kind === 1) return edge.dist * 0.72 * greenDiscount * penalty;
      if (edge.kind === 2) return edge.dist * 0.76 * greenDiscount * penalty;
      if (edge.kind === 3) return edge.dist * 1.32 * penalty;
      // Strongly discourage motor roads on meandering scenic walks
      return edge.dist * 1.78 * greenDiscount * penalty;
    }
    if (mode === 'bike') {
      // Strictly avoid stairs; prefer campus roads and paved paths
      if (edge.kind === 3 || !((edge.flags & 1) || (edge.flags & 2))) return Infinity;
      if (edge.kind === 0) return edge.dist * 0.92 * penalty;
      if (edge.kind === 1) return edge.dist * 1.0 * penalty;
      return edge.dist * 1.08 * penalty;
    }
    if (stepFree) {
      if (edge.kind === 3 || !(edge.flags & 2)) return Infinity;
      if (edge.kind === 2) return edge.dist * 0.9 * penalty;
      if (edge.kind === 0) return edge.dist * 1.15 * penalty;
      return edge.dist * penalty;
    }
    if (edge.kind === 2) return edge.dist * 0.85 * penalty;
    if (edge.kind === 1) return edge.dist * 0.96 * penalty;
    if (edge.kind === 3) return edge.dist * 1.12 * penalty;
    return edge.dist * 1.22 * penalty;
  }

  private runAStar(
    startIdx: number,
    goalIdx: number,
    mode: 'walk' | 'bike' | 'drive',
    stepFree: boolean,
    scenic = false,
    penalizedEdges?: Set<string>,
    trafficDate?: Date,
  ): { nodeSeq: number[]; edgeSeq: AdjEdge[] } | null {
    const n = this.nodes.length;
    const gScore = new Float64Array(n).fill(Infinity);
    const parent = new Int32Array(n).fill(-1);
    const parentEdge: (AdjEdge | null)[] = new Array(n).fill(null);
    const closed = new Uint8Array(n);

    const hScale = penalizedEdges?.size
      ? 0.65
      : scenic
        ? 0.42
        : mode === 'drive'
          ? 0.96
          : mode === 'bike'
            ? 0.9
            : stepFree
              ? 0.88
              : 0.82;
    const goalCoord = this.nodes[goalIdx];

    gScore[startIdx] = 0;
    const heap = new MinHeap();
    heap.push(startIdx, distMeters(this.nodes[startIdx], goalCoord) * hScale);

    let found = false;
    while (heap.size > 0) {
      const cur = heap.pop()!;
      const u = cur.node;
      if (u === goalIdx) {
        found = true;
        break;
      }
      if (closed[u]) continue;
      closed[u] = 1;

      for (const edge of this.adj[u]) {
        if (closed[edge.to]) continue;
        const w = this.edgeWeight(edge, u, mode, stepFree, scenic, penalizedEdges, trafficDate);
        if (!Number.isFinite(w)) continue;
        const tentative = gScore[u] + w;
        if (tentative < gScore[edge.to]) {
          gScore[edge.to] = tentative;
          parent[edge.to] = u;
          parentEdge[edge.to] = edge;
          const h = distMeters(this.nodes[edge.to], goalCoord) * hScale;
          heap.push(edge.to, tentative + h);
        }
      }
    }

    if (!found) return null;

    const nodeSeq: number[] = [];
    const edgeSeq: AdjEdge[] = [];
    let cur = goalIdx;
    while (cur !== -1) {
      nodeSeq.push(cur);
      const pe = parentEdge[cur];
      if (pe) edgeSeq.push(pe);
      cur = parent[cur];
    }
    nodeSeq.reverse();
    edgeSeq.reverse();
    return { nodeSeq, edgeSeq };
  }

  private buildWalkLegs(
    nodeSeq: number[],
    edgeSeq: AdjEdge[],
    mode: 'walk' | 'bike' | 'drive' = 'walk',
  ) {
    const coordinates: [number, number][] = nodeSeq.map((idx) => this.nodes[idx]);
    const segments: ComputedRoute['segments'] = [];
    let totalDistanceM = 0;
    let shortcutCount = 0;
    let stepsCount = 0;

    interface RawLeg {
      kind: 'road' | 'footway' | 'shortcut' | 'steps';
      name: string;
      dist: number;
      coords: [number, number][];
    }
    const legs: RawLeg[] = [];

    for (let i = 0; i < edgeSeq.length; i++) {
      const e = edgeSeq[i];
      const k = KIND_NAMES[e.kind] || 'footway';
      const c0 = this.nodes[nodeSeq[i]];
      const c1 = this.nodes[nodeSeq[i + 1]];
      totalDistanceM += e.dist;

      if (segments.length > 0 && segments[segments.length - 1].kind === k) {
        segments[segments.length - 1].coordinates.push(c1);
      } else {
        segments.push({ kind: k, coordinates: [c0, c1] });
      }

      const prevLeg = legs[legs.length - 1];
      if (prevLeg && prevLeg.name === e.name && prevLeg.kind === k) {
        prevLeg.dist += e.dist;
        prevLeg.coords.push(c1);
      } else {
        if (k === 'shortcut') shortcutCount++;
        if (k === 'steps') stepsCount++;
        legs.push({ kind: k, name: e.name, dist: e.dist, coords: [c0, c1] });
      }
    }

    const steps: RouteStep[] = [];
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      if (leg.dist < 2 && legs.length > 1) continue;
      let action = '';
      if (i === 0) {
        const dir = compassDirection(leg.coords[0], leg.coords[leg.coords.length - 1]);
        action = mode === 'bike' ? `Cycle ${dir} on ${leg.name}` : `Head ${dir} on ${leg.name}`;
      } else {
        const prev = legs[i - 1];
        const verb = turnVerb(
          prev.coords[Math.max(0, prev.coords.length - 2)],
          leg.coords[0],
          leg.coords[Math.min(1, leg.coords.length - 1)],
        );
        if (leg.kind === 'shortcut') {
          action = `${verb} onto ${mode === 'bike' ? 'paved connector' : 'shortcut'} (${leg.name})`;
        } else if (leg.kind === 'steps') {
          action = `${verb} via stairway`;
        } else {
          action = `${verb} onto ${leg.name}`;
        }
      }
      const detail =
        mode === 'bike'
          ? leg.kind === 'road'
            ? 'Campus road · cycling'
            : leg.kind === 'shortcut'
              ? 'Covered connector · watch for pedestrians'
              : 'Paved campus path'
          : leg.kind === 'shortcut'
            ? 'Covered walkway / pedestrian shortcut'
            : leg.kind === 'steps'
              ? 'Outdoor campus steps'
              : leg.kind === 'road'
                ? mode === 'drive'
                  ? 'Campus road'
                  : 'Roadside'
                : 'Campus footpath';

      steps.push({
        instruction: action,
        detail,
        distanceM: Math.round(leg.dist),
        kind: leg.kind,
        coord: leg.coords[0],
      });
    }

    return { coordinates, segments, totalDistanceM, shortcutCount, stepsCount, steps };
  }

  /**
   * Join a custom start/end coordinate (map pick, device location) to the
   * nearest graph node so the drawn route begins where the visitor is.
   */
  private connectPointEnds(
    origin: SearchItem,
    dest: SearchItem,
    coordinates: [number, number][],
    segments: ComputedRoute['segments'],
  ): { startM: number; endM: number } {
    let startM = 0;
    let endM = 0;

    if (origin.entrance_node < 0 && coordinates.length > 0) {
      const gap = distMeters(origin.center, coordinates[0]);
      if (gap > 3) {
        const first = coordinates[0];
        coordinates.unshift(origin.center);
        if (segments.length > 0) {
          segments[0].coordinates.unshift(origin.center);
        } else if (coordinates.length > 1) {
          segments.push({ kind: 'footway', coordinates: [origin.center, first] });
        }
        startM = gap;
      }
    }

    if (dest.entrance_node < 0 && coordinates.length > 0) {
      const last = coordinates[coordinates.length - 1];
      const gap = distMeters(last, dest.center);
      if (gap > 3) {
        coordinates.push(dest.center);
        if (segments.length > 0) {
          segments[segments.length - 1].coordinates.push(dest.center);
        } else {
          segments.push({ kind: 'footway', coordinates: [last, dest.center] });
        }
        endM = gap;
      }
    }

    return { startM, endM };
  }

  private sliceBusPolyline(
    routeId: string,
    boardCoord: [number, number],
    alightCoord: [number, number],
  ): [number, number][] {
    const poly = this.routePolylines.get(routeId);
    if (!poly || poly.length < 2) return [boardCoord, alightCoord];
    let i0 = 0;
    let d0 = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const d = distMeters(poly[i], boardCoord);
      if (d < d0) {
        d0 = d;
        i0 = i;
      }
    }
    let i1 = i0;
    let d1 = Infinity;
    // Search forward first along loop
    for (let i = i0; i < poly.length; i++) {
      const d = distMeters(poly[i], alightCoord);
      if (d < d1) {
        d1 = d;
        i1 = i;
      }
    }
    if (d1 > 120) {
      // Allow wrap-around on circular route
      for (let i = 0; i < i0; i++) {
        const d = distMeters(poly[i], alightCoord);
        if (d < d1) {
          d1 = d;
          i1 = i;
        }
      }
    }
    if (i1 >= i0) {
      const sl = poly.slice(i0, i1 + 1);
      return sl.length >= 2 ? sl : [boardCoord, alightCoord];
    }
    const wrapped = [...poly.slice(i0), ...poly.slice(0, i1 + 1)];
    return wrapped.length >= 2 ? wrapped : [boardCoord, alightCoord];
  }

  private routeOverlapRatio(a: [number, number][], b: [number, number][]): number {
    if (a.length < 2 || b.length < 2) return 1;
    const strideA = Math.max(1, Math.floor(a.length / 26));
    const strideB = Math.max(1, Math.floor(b.length / 24));
    const samplesA: [number, number][] = [];
    for (let i = 0; i < a.length; i += strideA) samplesA.push(a[i]);
    let matched = 0;
    let total = 0;
    for (let j = 0; j < b.length; j += strideB) {
      total += 1;
      const pt = b[j];
      for (let k = 0; k < samplesA.length; k += 1) {
        if (distMeters(pt, samplesA[k]) <= 28) {
          matched += 1;
          break;
        }
      }
    }
    return total > 0 ? matched / total : 1;
  }

  private collectMidPathPenaltySet(nodeSeq: number[], existing?: Set<string>): Set<string> {
    const out = new Set<string>(existing ?? []);
    if (nodeSeq.length < 6) return out;
    const lo = Math.max(1, Math.floor(nodeSeq.length * 0.16));
    const hi = Math.min(nodeSeq.length - 1, Math.ceil(nodeSeq.length * 0.84));
    for (let i = lo; i < hi; i += 1) {
      out.add(this.edgeKey(nodeSeq[i - 1], nodeSeq[i]));
    }
    return out;
  }

  private collectBusCandidates(origin: SearchItem, dest: SearchItem): {
    legs: { route: TransitRoute; boardIdx: number; alightIdx: number; busDistM: number; stopCount: number }[];
    firstStopWalkM: number;
    lastStopWalkM: number;
    scoreMin: number;
  }[] {
    interface BusCandidate {
      legs: { route: TransitRoute; boardIdx: number; alightIdx: number; busDistM: number; stopCount: number }[];
      firstStopWalkM: number;
      lastStopWalkM: number;
      scoreMin: number;
    }

    const bestByKey = new Map<string, BusCandidate>();
    const consider = (cand: BusCandidate) => {
      const key = cand.legs.map((l) => l.route.id).join('>');
      const prev = bestByKey.get(key);
      if (!prev || cand.scoreMin < prev.scoreMin) {
        bestByKey.set(key, cand);
      }
    };

    const legDistance = (r: TransitRoute, i: number, j: number): { dist: number; stops: number } => {
      const m = r.leg_distances_m.length;
      if (m === 0) return { dist: distMeters(r.stops[i].coord, r.stops[j].coord), stops: 1 };
      let d = 0;
      let count = 0;
      let idx = i;
      let safety = 0;
      while (idx !== j && safety <= m + 2) {
        d += r.leg_distances_m[idx % m] ?? 250;
        idx = (idx + 1) % r.stops.length;
        if (idx === r.stops.length - 1 && j < i) idx = 0;
        count += 1;
        safety += 1;
      }
      return { dist: d, stops: Math.max(1, count) };
    };

    for (const r of this.transitRoutes) {
      for (let i = 0; i < r.stops.length; i++) {
        const w1 = distMeters(origin.center, r.stops[i].coord);
        if (w1 > 780) continue;
        for (let j = 0; j < r.stops.length; j++) {
          if (i === j) continue;
          const isLoop = r.code !== 'D' || j > i;
          if (!isLoop && j < i) continue;
          const w2 = distMeters(r.stops[j].coord, dest.center);
          if (w2 > 780) continue;
          const { dist: bd, stops } = legDistance(r, i, j);
          if (bd < 180) continue;
          const score = (w1 + w2) / 75 + r.headway_min * 0.45 + bd / 360;
          consider({
            legs: [{ route: r, boardIdx: i, alightIdx: j, busDistM: bd, stopCount: stops }],
            firstStopWalkM: w1,
            lastStopWalkM: w2,
            scoreMin: score,
          });
        }
      }
    }

    for (const r1 of this.transitRoutes) {
      for (let i = 0; i < r1.stops.length; i++) {
        const w1 = distMeters(origin.center, r1.stops[i].coord);
        if (w1 > 700) continue;
        for (let t1 = 0; t1 < r1.stops.length; t1++) {
          if (t1 === i) continue;
          const { dist: bd1, stops: s1 } = legDistance(r1, i, t1);
          if (bd1 < 180) continue;
          for (const r2 of this.transitRoutes) {
            if (r2.id === r1.id) continue;
            for (let t2 = 0; t2 < r2.stops.length; t2++) {
              if (distMeters(r1.stops[t1].coord, r2.stops[t2].coord) > 130) continue;
              for (let j = 0; j < r2.stops.length; j++) {
                if (j === t2) continue;
                const w2 = distMeters(r2.stops[j].coord, dest.center);
                if (w2 > 700) continue;
                const { dist: bd2, stops: s2 } = legDistance(r2, t2, j);
                if (bd2 < 180) continue;
                const score =
                  (w1 + w2) / 75 +
                  (r1.headway_min + r2.headway_min) * 0.4 +
                  (bd1 + bd2) / 360 +
                  4.5;
                consider({
                  legs: [
                    { route: r1, boardIdx: i, alightIdx: t1, busDistM: bd1, stopCount: s1 },
                    { route: r2, boardIdx: t2, alightIdx: j, busDistM: bd2, stopCount: s2 },
                  ],
                  firstStopWalkM: w1,
                  lastStopWalkM: w2,
                  scoreMin: score,
                });
              }
            }
          }
        }
      }
    }

    return Array.from(bestByKey.values()).sort((a, b) => a.scoreMin - b.scoreMin);
  }

  private assembleBusCandidate(
    origin: SearchItem,
    dest: SearchItem,
    stepFree: boolean,
    startNode: number,
    goalNode: number,
    best: {
      legs: { route: TransitRoute; boardIdx: number; alightIdx: number; busDistM: number; stopCount: number }[];
      firstStopWalkM: number;
      lastStopWalkM: number;
      scoreMin: number;
    },
    meta?: { id?: string; variantLabel?: string; isPrimary?: boolean },
  ): ComputedRoute {
    const firstBoardStop = best.legs[0].route.stops[best.legs[0].boardIdx];
    const lastAlightStop = best.legs[best.legs.length - 1].route.stops[best.legs[best.legs.length - 1].alightIdx];

    const coordinates: [number, number][] = [];
    const segments: ComputedRoute['segments'] = [];
    const steps: RouteStep[] = [];
    let totalDistanceM = 0;
    let shortcutCount = 0;
    let stepsCount = 0;

    if (origin.kind === 'room' && origin.floor && origin.floor > 0) {
      steps.push({
        instruction: `Exit ${origin.title} (Level ${origin.floor})`,
        detail: 'Head down to ground exit',
        distanceM: 15,
        kind: 'indoor',
        coord: origin.center,
      });
    }

    const walkIn = this.runAStar(startNode, firstBoardStop.walk_node, 'walk', stepFree);
    if (walkIn) {
      const parsed = this.buildWalkLegs(walkIn.nodeSeq, walkIn.edgeSeq);
      coordinates.push(...parsed.coordinates);
      segments.push(...parsed.segments);
      totalDistanceM += parsed.totalDistanceM;
      shortcutCount += parsed.shortcutCount;
      stepsCount += parsed.stepsCount;
      if (parsed.totalDistanceM >= 20) {
        steps.push({
          instruction: `Walk to ${firstBoardStop.name}`,
          detail: `${Math.round(parsed.totalDistanceM)} m via campus walkways`,
          distanceM: Math.round(parsed.totalDistanceM),
          kind: 'footway',
          coord: origin.center,
        });
      }
    }

    const busRoutesUsed: string[] = [];
    for (let li = 0; li < best.legs.length; li++) {
      const leg = best.legs[li];
      const boardStop = leg.route.stops[leg.boardIdx];
      const alightStop = leg.route.stops[leg.alightIdx];
      busRoutesUsed.push(leg.route.code);

      if (li > 0) {
        const prevAlight = best.legs[li - 1].route.stops[best.legs[li - 1].alightIdx];
        const xferWalk = distMeters(prevAlight.coord, boardStop.coord);
        if (xferWalk > 12) {
          segments.push({ kind: 'footway', coordinates: [prevAlight.coord, boardStop.coord] });
          steps.push({
            instruction: `Transfer walk to ${boardStop.name}`,
            detail: `${Math.round(xferWalk)} m transfer`,
            distanceM: Math.round(xferWalk),
            kind: 'footway',
            coord: prevAlight.coord,
          });
          totalDistanceM += xferWalk;
        }
      }

      const poly = this.sliceBusPolyline(leg.route.id, boardStop.coord, alightStop.coord);
      coordinates.push(...poly);
      segments.push({
        kind: 'bus',
        color: leg.route.color,
        routeCode: leg.route.code,
        coordinates: poly,
      });
      totalDistanceM += leg.busDistM;

      steps.push({
        instruction: `Board ${leg.route.code} (${leg.route.operator})`,
        detail: `${boardStop.name} → ${alightStop.name} (${leg.stopCount} stop${leg.stopCount > 1 ? 's' : ''}) • every ~${leg.route.headway_min} min`,
        distanceM: Math.round(leg.busDistM),
        kind: 'bus',
        routeCode: leg.route.code,
        routeColor: leg.route.color,
        coord: boardStop.coord,
      });
    }

    const walkOut = this.runAStar(lastAlightStop.walk_node, goalNode, 'walk', stepFree);
    if (walkOut) {
      const parsed = this.buildWalkLegs(walkOut.nodeSeq, walkOut.edgeSeq);
      coordinates.push(...parsed.coordinates);
      segments.push(...parsed.segments);
      totalDistanceM += parsed.totalDistanceM;
      shortcutCount += parsed.shortcutCount;
      stepsCount += parsed.stepsCount;
      if (parsed.totalDistanceM >= 20) {
        steps.push({
          instruction: `Alight at ${lastAlightStop.name} and walk to ${dest.title}`,
          detail: `${Math.round(parsed.totalDistanceM)} m final walk`,
          distanceM: Math.round(parsed.totalDistanceM),
          kind: 'footway',
          coord: lastAlightStop.coord,
        });
      }
    }

    const connector = this.connectPointEnds(origin, dest, coordinates, segments);
    totalDistanceM += connector.startM + connector.endM;
    if (connector.startM > 3) {
      steps.unshift({
        instruction: `Start from ${origin.title}`,
        detail: 'Head to the nearest campus path',
        distanceM: Math.round(connector.startM),
        kind: 'footway',
        coord: origin.center,
      });
    }

    if (dest.kind === 'room') {
      const floorText = dest.floor && dest.floor > 0 ? `Level ${dest.floor}` : 'Ground Floor (G)';
      steps.push({
        instruction: `Enter building and proceed to ${floorText}`,
        detail: `Head inside to ${dest.title}`,
        distanceM: 15,
        kind: 'indoor',
        coord: dest.center,
      });
    }
    steps.push({
      instruction: `Arrive at ${dest.title}`,
      detail: dest.subtitle,
      distanceM: 0,
      kind: 'indoor',
      coord: dest.center,
    });

    const walkDist = Math.max(0, best.firstStopWalkM + best.lastStopWalkM + connector.startM + connector.endM);
    const busDist = Math.max(0, totalDistanceM - walkDist);
    const waitMin = best.legs.reduce((acc, l) => acc + l.route.headway_min * 0.45, 0);
    const estimatedMinutes = Math.max(2, Math.round(walkDist / 78 + busDist / 420 + waitMin));

    return {
      id: meta?.id,
      variantLabel: meta?.variantLabel,
      isPrimary: meta?.isPrimary,
      mode: 'bus',
      stepFreeUsed: stepFree,
      coordinates,
      segments,
      totalDistanceM: Math.round(totalDistanceM),
      estimatedMinutes,
      shortcutCount,
      stepsCount,
      busRoutesUsed,
      steps,
      originLabel: origin.title,
      destLabel: dest.title,
    };
  }

  private computeBusRoute(
    origin: SearchItem,
    dest: SearchItem,
    stepFree: boolean,
  ): ComputedRoute | null {
    if (this.transitRoutes.length === 0) {
      return this.computeWalkOrDrive(origin, dest, 'walk', stepFree);
    }

    const startNode =
      !stepFree && origin.entrance_node >= 0 && origin.entrance_node < this.nodes.length
        ? origin.entrance_node
        : this.findNearestNode(origin.center, 'walk', stepFree);
    const goalNode =
      !stepFree && dest.entrance_node >= 0 && dest.entrance_node < this.nodes.length
        ? dest.entrance_node
        : this.findNearestNode(dest.center, 'walk', stepFree);

    const candidates = this.collectBusCandidates(origin, dest);
    if (candidates.length === 0) {
      return this.computeWalkOrDrive(origin, dest, 'walk', stepFree);
    }

    return this.assembleBusCandidate(origin, dest, stepFree, startNode, goalNode, candidates[0], {
      id: 'bus-primary',
      variantLabel: 'Recommended',
      isPrimary: true,
    });
  }

  private computeGreenRatio(nodeSeq: number[], edgeSeq: AdjEdge[]): number {
    let total = 0;
    let green = 0;
    for (let i = 0; i < edgeSeq.length; i += 1) {
      const e = edgeSeq[i];
      const sc = Math.max(this.nodeScenicScore[nodeSeq[i]] || 0, this.nodeScenicScore[nodeSeq[i + 1]] || 0);
      total += e.dist;
      if (e.kind === 1 || e.kind === 2 || sc >= 0.3) {
        green += e.dist;
      }
    }
    return total > 0 ? Math.round((green / total) * 100) : 0;
  }

  private finalizeWalkOrDrive(
    origin: SearchItem,
    dest: SearchItem,
    mode: 'walk' | 'bike' | 'drive',
    stepFree: boolean,
    useScenic: boolean,
    res: { nodeSeq: number[]; edgeSeq: AdjEdge[] },
    trafficDate: Date,
    meta?: { id?: string; variantLabel?: string; isPrimary?: boolean },
  ): ComputedRoute {
    const greenPathPct = this.computeGreenRatio(res.nodeSeq, res.edgeSeq);
    const built = this.buildWalkLegs(res.nodeSeq, res.edgeSeq, mode);
    const connector = this.connectPointEnds(origin, dest, built.coordinates, built.segments);
    built.totalDistanceM += connector.startM + connector.endM;
    const steps: RouteStep[] = [];
    let totalDistanceM = built.totalDistanceM;

    if (origin.kind === 'room' && origin.floor && origin.floor > 0) {
      steps.push({
        instruction: `Exit ${origin.title} (Level ${origin.floor})`,
        detail: 'Take stairs or lift to Ground floor and exit building',
        distanceM: 15,
        kind: 'indoor',
        coord: origin.center,
      });
    }

    if (connector.startM > 3) {
      steps.push({
        instruction: `Start from ${origin.title}`,
        detail: mode === 'bike' ? 'Join the nearest campus road or paved path' : 'Head to the nearest campus path',
        distanceM: Math.round(connector.startM),
        kind: 'footway',
        coord: origin.center,
      });
    }

    steps.push(...built.steps);

    const lastCoord = built.coordinates[built.coordinates.length - 1] ?? dest.center;
    const finalGap = distMeters(lastCoord, dest.center);
    if (mode === 'drive' && finalGap > 20) {
      steps.push({
        instruction: `Park nearby and walk ${Math.round(finalGap)} m to entrance`,
        detail: 'Destination is inside pedestrian campus zone',
        distanceM: Math.round(finalGap),
        kind: 'footway',
        coord: dest.center,
      });
      totalDistanceM += finalGap;
    } else if (mode === 'bike' && finalGap > 30) {
      steps.push({
        instruction: `Park bicycle and walk ${Math.round(finalGap)} m to entrance`,
        detail: 'Final approach to building entrance',
        distanceM: Math.round(finalGap),
        kind: 'footway',
        coord: dest.center,
      });
      totalDistanceM += finalGap;
    }

    if (dest.kind === 'room') {
      const floorText = dest.floor && dest.floor > 0 ? `Level ${dest.floor}` : 'Ground Floor (G)';
      steps.push({
        instruction: `Enter building and proceed to ${floorText}`,
        detail:
          dest.floor && dest.floor > 0
            ? `Use main lobby stairs or lift to ${floorText}`
            : 'Room is on the ground floor',
        distanceM: 15,
        kind: 'indoor',
        coord: dest.center,
      });
    }

    steps.push({
      instruction: `Arrive at ${dest.title}`,
      detail: dest.subtitle,
      distanceM: 0,
      kind: 'indoor',
      coord: dest.center,
    });

    let estimatedMinutes: number;
    let trafficDelayMin: number | undefined;
    let trafficLevel: TrafficLevel | undefined;

    if (mode === 'drive') {
      let weightedSpeedSum = 0;
      let weightedDist = 0;
      for (let i = 0; i < res.edgeSeq.length; i += 1) {
        const e = res.edgeSeq[i];
        const coord = this.nodes[res.nodeSeq[i + 1]];
        const c = evaluateRoadCongestion(e.name, 'road', coord, trafficDate);
        weightedSpeedSum += c.speedFactor * e.dist;
        weightedDist += e.dist;
      }
      const avgSpeedFactor = weightedDist > 0 ? weightedSpeedSum / weightedDist : 0.8;
      const baseDriveMin = Math.max(1, Math.round(totalDistanceM / 560));
      const liveDriveMin = Math.max(1, Math.round(totalDistanceM / (560 * Math.max(0.28, avgSpeedFactor))));
      estimatedMinutes = liveDriveMin;
      trafficDelayMin = Math.max(0, liveDriveMin - baseDriveMin);
      trafficLevel =
        avgSpeedFactor < 0.36
          ? 'severe'
          : avgSpeedFactor < 0.56
            ? 'heavy'
            : avgSpeedFactor < 0.78
              ? 'moderate'
              : 'free';
    } else {
      const speedMpm = mode === 'bike' ? (useScenic ? 215 : 240) : stepFree ? 68 : useScenic ? 74 : 80;
      estimatedMinutes = Math.max(1, Math.round(totalDistanceM / speedMpm));
    }

    return {
      id: meta?.id,
      variantLabel: meta?.variantLabel,
      isPrimary: meta?.isPrimary,
      mode,
      stepFreeUsed: mode === 'bike' || (mode === 'walk' && stepFree),
      scenicUsed: useScenic,
      greenPathPct,
      trafficDelayMin,
      trafficLevel,
      coordinates: built.coordinates,
      segments: built.segments,
      totalDistanceM: Math.round(totalDistanceM),
      estimatedMinutes,
      shortcutCount: built.shortcutCount,
      stepsCount: built.stepsCount,
      busRoutesUsed: [],
      steps,
      originLabel: origin.title,
      destLabel: dest.title,
    };
  }

  private computeWalkOrDriveRaw(
    origin: SearchItem,
    dest: SearchItem,
    mode: 'walk' | 'bike' | 'drive',
    stepFree: boolean,
    scenic = false,
    penalizedEdges?: Set<string>,
    trafficDate: Date = new Date(),
  ): { nodeSeq: number[]; edgeSeq: AdjEdge[] } | null {
    const startIdx =
      mode === 'walk' && !stepFree && origin.entrance_node >= 0 && origin.entrance_node < this.nodes.length
        ? origin.entrance_node
        : this.findNearestNode(origin.center, mode, stepFree);
    const goalIdx =
      mode === 'walk' && !stepFree && dest.entrance_node >= 0 && dest.entrance_node < this.nodes.length
        ? dest.entrance_node
        : this.findNearestNode(dest.center, mode, stepFree);

    const useScenic = scenic && (mode === 'walk' || mode === 'bike');
    let res = this.runAStar(
      startIdx,
      goalIdx,
      mode,
      stepFree,
      useScenic,
      penalizedEdges,
      mode === 'drive' ? trafficDate : undefined,
    );

    if (useScenic && res && !penalizedEdges?.size && this.scenicAnchorNodes.length > 0) {
      const directDist = res.edgeSeq.reduce((acc, e) => acc + e.dist, 0);
      if (directDist >= 180) {
        const directGreen = this.computeGreenRatio(res.nodeSeq, res.edgeSeq);
        let bestCandidate = res;
        let bestValue = directGreen;

        const eligibleAnchors = this.scenicAnchorNodes
          .map((anchorIdx) => {
            const dA = distMeters(this.nodes[startIdx], this.nodes[anchorIdx]);
            const dB = distMeters(this.nodes[anchorIdx], this.nodes[goalIdx]);
            return { anchorIdx, approxDetour: (dA + dB) / Math.max(1, directDist), dA, dB };
          })
          .filter((a) => a.dA > 75 && a.dB > 75 && a.approxDetour <= 1.52)
          .sort((a, b) => a.approxDetour - b.approxDetour)
          .slice(0, 4);

        for (const cand of eligibleAnchors) {
          const leg1 = this.runAStar(startIdx, cand.anchorIdx, mode, stepFree, true);
          const leg2 = this.runAStar(cand.anchorIdx, goalIdx, mode, stepFree, true);
          if (!leg1 || !leg2) continue;

          const leg1Set = new Set(leg1.nodeSeq.slice(0, -1));
          let overlapCount = 0;
          for (const nid of leg2.nodeSeq.slice(1)) {
            if (leg1Set.has(nid)) overlapCount += 1;
          }
          if (overlapCount > 3) continue;

          const combinedNodes = [...leg1.nodeSeq, ...leg2.nodeSeq.slice(1)];
          const combinedEdges = [...leg1.edgeSeq, ...leg2.edgeSeq];
          const combDist = combinedEdges.reduce((acc, e) => acc + e.dist, 0);
          const ratio = combDist / Math.max(1, directDist);
          if (ratio < 1.08 || ratio > 1.58) continue;

          const greenPct = this.computeGreenRatio(combinedNodes, combinedEdges);
          const scenicScore = greenPct + (this.nodeScenicScore[cand.anchorIdx] || 0) * 24 - (ratio - 1.2) * 18;
          if (scenicScore > bestValue + 4) {
            bestValue = scenicScore;
            bestCandidate = { nodeSeq: combinedNodes, edgeSeq: combinedEdges };
          }
        }
        res = bestCandidate;
      }
    }

    return res;
  }

  private computeWalkOrDrive(
    origin: SearchItem,
    dest: SearchItem,
    mode: 'walk' | 'bike' | 'drive',
    stepFree: boolean,
    scenic = false,
  ): ComputedRoute | null {
    const trafficDate = new Date();
    const useScenic = scenic && (mode === 'walk' || mode === 'bike');
    const res = this.computeWalkOrDriveRaw(origin, dest, mode, stepFree, useScenic, undefined, trafficDate);

    if (!res) {
      if (mode === 'bike') {
        const accessibleFallback = this.computeWalkOrDrive(origin, dest, 'walk', true, useScenic);
        if (accessibleFallback) return { ...accessibleFallback, mode: 'bike', stepFreeUsed: true };
        const walkFallback = this.computeWalkOrDrive(origin, dest, 'walk', false, useScenic);
        return walkFallback ? { ...walkFallback, mode: 'bike' } : null;
      }
      if (mode === 'drive' || stepFree) {
        return this.computeWalkOrDrive(origin, dest, 'walk', false, false);
      }
      return null;
    }

    return this.finalizeWalkOrDrive(origin, dest, mode, stepFree, useScenic, res, trafficDate, {
      id: `${mode}-primary`,
      variantLabel: useScenic ? 'Scenic Best' : mode === 'drive' ? 'Fastest Traffic' : 'Recommended',
      isPrimary: true,
    });
  }

  computeRoute(
    origin: SearchItem,
    dest: SearchItem,
    mode: RouteMode,
    options?: { stepFree?: boolean; scenic?: boolean },
  ): ComputedRoute | null {
    const stepFree = Boolean(options?.stepFree);
    const scenic = Boolean(options?.scenic);
    if (mode === 'bus') {
      return this.computeBusRoute(origin, dest, stepFree);
    }
    return this.computeWalkOrDrive(origin, dest, mode, stepFree, scenic);
  }

  /**
   * Computes primary + up to 2-3 distinct alternative routes (and extra scenic variants when scenic is active).
   */
  computeRouteAlternatives(
    origin: SearchItem,
    stops: SearchItem[],
    dest: SearchItem,
    mode: RouteMode,
    options?: { stepFree?: boolean; scenic?: boolean },
  ): ComputedRoute[] {
    const stepFree = Boolean(options?.stepFree);
    const scenic = Boolean(options?.scenic);
    const trafficDate = new Date();

    // Multi-stop itineraries: return primary + 1 alternative when distinct
    if (stops.length > 0) {
      const primary = this.computeMultiStopRoute(origin, stops, dest, mode, options);
      if (!primary) return [];
      primary.id = `${mode}-multi-1`;
      primary.variantLabel = scenic ? 'Scenic Best' : 'Recommended';
      primary.isPrimary = true;
      return [primary];
    }

    // Transit alternatives: up to 3 distinct route/transfer combinations
    if (mode === 'bus') {
      const candidates = this.collectBusCandidates(origin, dest);
      if (candidates.length === 0) {
        return this.computeRouteAlternatives(origin, [], dest, 'walk', options);
      }
      const startNode =
        !stepFree && origin.entrance_node >= 0 && origin.entrance_node < this.nodes.length
          ? origin.entrance_node
          : this.findNearestNode(origin.center, 'walk', stepFree);
      const goalNode =
        !stepFree && dest.entrance_node >= 0 && dest.entrance_node < this.nodes.length
          ? dest.entrance_node
          : this.findNearestNode(dest.center, 'walk', stepFree);

      return candidates.slice(0, 3).map((c, idx) =>
        this.assembleBusCandidate(origin, dest, stepFree, startNode, goalNode, c, {
          id: `bus-alt-${idx + 1}`,
          variantLabel:
            idx === 0
              ? 'Fastest'
              : c.legs.length === 1
                ? `Direct ${c.legs[0].route.code}`
                : `Via ${c.legs.map((l) => l.route.code).join(' + ')}`,
          isPrimary: idx === 0,
        }),
      );
    }

    const useScenic = scenic && (mode === 'walk' || mode === 'bike');
    const primaryRaw = this.computeWalkOrDriveRaw(origin, dest, mode, stepFree, useScenic, undefined, trafficDate);
    if (!primaryRaw) {
      const fallback = this.computeRoute(origin, dest, mode, options);
      return fallback ? [fallback] : [];
    }

    const results: ComputedRoute[] = [
      this.finalizeWalkOrDrive(origin, dest, mode, stepFree, useScenic, primaryRaw, trafficDate, {
        id: `${mode}-alt-1`,
        variantLabel: useScenic ? 'Scenic Best' : mode === 'drive' ? 'Fastest' : 'Recommended',
        isPrimary: true,
      }),
    ];
    const maxRoutes = useScenic ? 4 : 3;
    const maxDistRatio = useScenic ? 1.72 : 1.48;

    // Extra scenic anchor variants (Lakeside / Rimba Ridge / Park Loop) when scenic mode is on
    if (useScenic && this.scenicAnchorNodes.length > 0) {
      const startIdx =
        mode === 'walk' && !stepFree && origin.entrance_node >= 0 && origin.entrance_node < this.nodes.length
          ? origin.entrance_node
          : this.findNearestNode(origin.center, mode, stepFree);
      const goalIdx =
        mode === 'walk' && !stepFree && dest.entrance_node >= 0 && dest.entrance_node < this.nodes.length
          ? dest.entrance_node
          : this.findNearestNode(dest.center, mode, stepFree);

      const directDist = Math.max(1, results[0].totalDistanceM);
      const eligible = this.scenicAnchorNodes
        .map((anchorIdx) => {
          const dA = distMeters(this.nodes[startIdx], this.nodes[anchorIdx]);
          const dB = distMeters(this.nodes[anchorIdx], this.nodes[goalIdx]);
          return { anchorIdx, approxDetour: (dA + dB) / directDist, dA, dB };
        })
        .filter((a) => a.dA > 70 && a.dB > 70 && a.approxDetour <= 1.75)
        .sort((a, b) => a.approxDetour - b.approxDetour)
        .slice(0, 6);

      const scenicNames = ['Green Canopy Loop', 'Lakeside / Park Trail', 'Scenic Ridge Detour'];
      let scenicCounter = 0;

      for (const cand of eligible) {
        if (results.length >= maxRoutes) break;
        const leg1 = this.runAStar(startIdx, cand.anchorIdx, mode, stepFree, true);
        const leg2 = this.runAStar(cand.anchorIdx, goalIdx, mode, stepFree, true);
        if (!leg1 || !leg2) continue;

        const leg1Set = new Set(leg1.nodeSeq.slice(0, -1));
        let overlapCount = 0;
        for (const nid of leg2.nodeSeq.slice(1)) {
          if (leg1Set.has(nid)) overlapCount += 1;
        }
        if (overlapCount > 4) continue;

        const combined = {
          nodeSeq: [...leg1.nodeSeq, ...leg2.nodeSeq.slice(1)],
          edgeSeq: [...leg1.edgeSeq, ...leg2.edgeSeq],
        };
        const candidateRoute = this.finalizeWalkOrDrive(
          origin,
          dest,
          mode,
          stepFree,
          true,
          combined,
          trafficDate,
          {
            id: `${mode}-scenic-${results.length + 1}`,
            variantLabel: scenicNames[scenicCounter % scenicNames.length],
            isPrimary: false,
          },
        );
        if (candidateRoute.totalDistanceM > directDist * maxDistRatio) continue;
        const tooSimilar = results.some(
          (r) => this.routeOverlapRatio(r.coordinates, candidateRoute.coordinates) > 0.80,
        );
        if (!tooSimilar) {
          results.push(candidateRoute);
          scenicCounter += 1;
        }
      }
    }

    // Standard middle-edge penalty alternatives (Bypass / Alternate Corridor)
    let penaltySet = this.collectMidPathPenaltySet(primaryRaw.nodeSeq);
    const altLabels =
      mode === 'drive'
        ? ['Bypass Road', 'Alt Corridor']
        : useScenic
          ? ['Quiet Green Alt', 'Shaded Detour']
          : ['Alt Path', 'Secondary Route'];

    for (let attempt = 0; attempt < 2 && results.length < maxRoutes; attempt += 1) {
      const altRaw = this.computeWalkOrDriveRaw(
        origin,
        dest,
        mode,
        stepFree,
        useScenic,
        penaltySet,
        trafficDate,
      );
      if (!altRaw) break;
      const altRoute = this.finalizeWalkOrDrive(
        origin,
        dest,
        mode,
        stepFree,
        useScenic,
        altRaw,
        trafficDate,
        {
          id: `${mode}-corridor-${results.length + 1}`,
          variantLabel: altLabels[attempt % altLabels.length],
          isPrimary: false,
        },
      );
      if (altRoute.totalDistanceM <= results[0].totalDistanceM * maxDistRatio) {
        const tooSimilar = results.some(
          (r) => this.routeOverlapRatio(r.coordinates, altRoute.coordinates) > 0.82,
        );
        if (!tooSimilar) {
          results.push(altRoute);
        }
      }
      penaltySet = this.collectMidPathPenaltySet(altRaw.nodeSeq, penaltySet);
    }

    return results;
  }

  /**
   * Measures graph distance in meters between two points for the given mode.
   * Falls back to Euclidean distance when disconnected.
   */
  measureDistance(
    origin: SearchItem,
    dest: SearchItem,
    mode: RouteMode,
    stepFree = false,
  ): number {
    if (origin.id === dest.id && origin.kind === dest.kind) return 0;
    const pathMode: 'walk' | 'bike' | 'drive' = mode === 'bus' ? 'walk' : mode;
    const startIdx =
      pathMode === 'walk' && !stepFree && origin.entrance_node >= 0 && origin.entrance_node < this.nodes.length
        ? origin.entrance_node
        : this.findNearestNode(origin.center, pathMode, stepFree);
    const goalIdx =
      pathMode === 'walk' && !stepFree && dest.entrance_node >= 0 && dest.entrance_node < this.nodes.length
        ? dest.entrance_node
        : this.findNearestNode(dest.center, pathMode, stepFree);
    const res = this.runAStar(startIdx, goalIdx, pathMode, stepFree);
    if (!res) return distMeters(origin.center, dest.center);
    let dist = 0;
    for (const e of res.edgeSeq) dist += e.dist;
    return dist;
  }

  /**
   * Chains route computation cleanly across Origin -> Stop 1 -> ... -> Stop N -> Destination.
   */
  computeMultiStopRoute(
    origin: SearchItem,
    stops: SearchItem[],
    dest: SearchItem,
    mode: RouteMode,
    options?: { stepFree?: boolean; scenic?: boolean },
  ): ComputedRoute | null {
    if (stops.length === 0) {
      return this.computeRoute(origin, dest, mode, options);
    }

    const chain: SearchItem[] = [origin, ...stops, dest];
    const waypoints: RouteWaypoint[] = stops.map((s, idx) => ({
      index: idx + 1,
      label: s.title,
      coord: s.center,
    }));

    const coordinates: [number, number][] = [];
    const segments: ComputedRoute['segments'] = [];
    const steps: RouteStep[] = [];
    const busRoutesUsed: string[] = [];
    let totalDistanceM = 0;
    let estimatedMinutes = 0;
    let shortcutCount = 0;
    let stepsCount = 0;
    let stepFreeUsed = true;
    let scenicUsed = false;
    let greenWeightedSum = 0;
    let totalTrafficDelayMin = 0;
    let worstTrafficLevel: TrafficLevel | undefined;
    const trafficRank: Record<TrafficLevel, number> = { free: 0, moderate: 1, heavy: 2, severe: 3 };

    for (let i = 0; i < chain.length - 1; i++) {
      const from = chain[i];
      const to = chain[i + 1];
      const isLastLeg = i === chain.length - 2;

      if (from.id === to.id && from.kind === to.kind) {
        if (!isLastLeg) {
          steps.push({
            instruction: `Stop ${i + 1}: ${to.title}`,
            detail: to.subtitle || 'Intermediate stop',
            distanceM: 0,
            kind: 'waypoint',
            waypointIndex: i + 1,
            coord: to.center,
          });
        }
        continue;
      }

      const leg = this.computeRoute(from, to, mode, options);
      if (!leg) return null;

      for (let c = 0; c < leg.coordinates.length; c++) {
        const pt = leg.coordinates[c];
        if (
          c === 0 &&
          coordinates.length > 0 &&
          distMeters(coordinates[coordinates.length - 1], pt) < 0.5
        ) {
          continue;
        }
        coordinates.push(pt);
      }

      segments.push(...leg.segments);
      totalDistanceM += leg.totalDistanceM;
      estimatedMinutes += leg.estimatedMinutes;
      shortcutCount += leg.shortcutCount;
      stepsCount += leg.stepsCount;
      stepFreeUsed = stepFreeUsed && leg.stepFreeUsed;
      scenicUsed = scenicUsed || Boolean(leg.scenicUsed);
      greenWeightedSum += (leg.greenPathPct ?? 0) * leg.totalDistanceM;
      totalTrafficDelayMin += leg.trafficDelayMin ?? 0;
      if (
        leg.trafficLevel &&
        (!worstTrafficLevel || trafficRank[leg.trafficLevel] > trafficRank[worstTrafficLevel])
      ) {
        worstTrafficLevel = leg.trafficLevel;
      }

      for (const code of leg.busRoutesUsed) {
        if (!busRoutesUsed.includes(code)) busRoutesUsed.push(code);
      }

      if (!isLastLeg) {
        const legSteps = leg.steps.slice();
        if (
          legSteps.length > 0 &&
          legSteps[legSteps.length - 1].instruction.startsWith('Arrive at ')
        ) {
          legSteps.pop();
        }
        steps.push(...legSteps);
        steps.push({
          instruction: `Stop ${i + 1}: ${to.title}`,
          detail: to.subtitle || 'Intermediate stop',
          distanceM: 0,
          kind: 'waypoint',
          waypointIndex: i + 1,
          coord: to.center,
        });
      } else {
        steps.push(...leg.steps);
      }
    }

    if (coordinates.length < 2) {
      return null;
    }

    return {
      mode,
      stepFreeUsed,
      scenicUsed,
      greenPathPct: totalDistanceM > 0 ? Math.round(greenWeightedSum / totalDistanceM) : undefined,
      trafficDelayMin: mode === 'drive' ? totalTrafficDelayMin : undefined,
      trafficLevel: mode === 'drive' ? worstTrafficLevel : undefined,
      coordinates,
      segments,
      totalDistanceM: Math.round(totalDistanceM),
      estimatedMinutes: Math.max(1, Math.round(estimatedMinutes)),
      shortcutCount,
      stepsCount,
      busRoutesUsed,
      steps,
      waypoints,
      originLabel: origin.title,
      destLabel: dest.title,
    };
  }
}
