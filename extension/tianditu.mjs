export const MAP_SETTINGS = 'tiandituSettings';
const TILE_BASE = 'https://t0.tianditu.gov.cn';
const SEARCH_URL = 'https://api.tianditu.gov.cn/v2/search';
const VALID_TOKEN = /^[A-Za-z0-9_-]{12,128}$/;
const CHINA_BOUNDS = '70,0,140,55';
const { isPoint } = globalThis.FakeLocationSettings;

export const isToken = (token) => typeof token === 'string' && VALID_TOKEN.test(token);
export const mapMode = (mode) => mode === 'satellite' ? 'satellite' : 'street';

export function mapStyle(token, mode) {
  const [base, labels] = mapMode(mode) === 'satellite' ? ['img', 'cia'] : ['vec', 'cva'];
  function raster(layer) {
    const wmts = `${TILE_BASE}/${layer}_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0` +
      `&LAYER=${layer}&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}` +
      `&TILEROW={y}&TILECOL={x}&tk=${encodeURIComponent(token)}`;
    return { type: 'raster', tiles: [wmts], minzoom: 1, maxzoom: layer === 'cva' ? 19 : 18, tileSize: 256 };
  }
  return {
    version: 8,
    sources: { base: raster(base), labels: raster(labels) },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#edf4f0' } },
      { id: 'base', type: 'raster', source: 'base', paint: { 'raster-fade-duration': 0 } },
      { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-fade-duration': 0 } }
    ]
  };
}

function searchPoint(lonLat) {
  if (typeof lonLat !== 'string') return null;
  const parts = lonLat.split(',').map(part => part.trim());
  if (parts.length !== 2 || parts.some(part => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(part))) return null;
  const [longitude, latitude] = parts.map(Number);
  const point = { longitude, latitude };
  return isPoint(point) ? point : null;
}

export async function searchPlaces(term, token, signal) {
  const url = new URL(SEARCH_URL);
  url.search = new URLSearchParams({
    type: 'query', tk: token,
    postStr: JSON.stringify({ keyWord: term, mapBound: CHINA_BOUNDS, level: 12, queryType: 1, start: 0, count: 12 })
  });
  const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== 'object') throw new Error('Search service unavailable');
  const code = body.status?.infocode;
  if (code != null && String(code) !== '1000') {
    // Do not expose provider response text, which could echo API credentials.
    throw new Error('Search service rejected the request');
  }
  if (body.code != null && body.status == null && !Array.isArray(body.pois)) throw new Error('Search service error');
  if (!Array.isArray(body.pois)) return [];
  const seen = new Set();
  const places = [];
  for (const entry of body.pois) {
    const name = typeof entry?.name === 'string' ? entry.name.trim().slice(0, 120) : '';
    const point = searchPoint(entry?.lonlat);
    if (!name || !point) continue;
    const address = typeof entry.address === 'string' ? entry.address.trim().slice(0, 180) : '';
    const unique = `${name},${point.longitude},${point.latitude}`;
    if (seen.has(unique)) continue;
    seen.add(unique);
    places.push({ name, address, point });
    if (places.length === 12) break;
  }
  return places;
}
