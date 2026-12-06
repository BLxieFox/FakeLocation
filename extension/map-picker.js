import { mapStyle } from './tianditu.mjs';

const DEFAULT_CENTER = [104, 35];
const MAX_MAP_LATITUDE = 85.051129;
const clampForMap = (latitude) => Math.max(-MAX_MAP_LATITUDE, Math.min(MAX_MAP_LATITUDE, latitude));
const PICK_HINT = '点击地图选点。找入口时可切到卫星图放大。';

export function createMapPicker(onPick) {
  const container = document.querySelector('#location-map');
  const shell = container.parentElement;
  const message = document.querySelector('#map-message');
  const retry = document.querySelector('#reload-map');
  const pickCenter = document.querySelector('#pick-center');
  let map;
  let marker;
  let draft;
  let viewport;
  let configuration;
  let loaded = false;
  let contextLost = false;
  let canPick = false;
  let generation = 0;
  let timer;

  function updateAvailability() {
    const active = loaded && !contextLost;
    shell.classList.toggle('interactive', active);
    pickCenter.disabled = !active || !canPick;
  }

  function notify(text, canRetry = false) {
    if (message.textContent !== text) message.textContent = text;
    retry.hidden = !canRetry;
  }

  function pointPicked(lngLat) {
    if (!loaded || contextLost || !canPick) return;
    const { lng, lat } = lngLat.wrap();
    const round = (coordinate) => Number(coordinate.toFixed(7));
    const point = { latitude: round(lat), longitude: round(lng) };
    setPoint(point);
    onPick(point);
    notify('坐标已填入，点击「保存并启用」生效。');
  }

  function updateMarker() {
    if (!map || !marker || !draft) return;
    if (Math.abs(draft.latitude) > MAX_MAP_LATITUDE) {
      marker.remove();
      return;
    }
    marker.setLngLat([draft.longitude, draft.latitude]).addTo(map);
  }

  function setPoint(point, { recenter = false, zoom = 16, force = false } = {}) {
    const changed = !draft || draft.latitude !== point.latitude || draft.longitude !== point.longitude;
    draft = point;
    updateMarker();
    if (recenter && (changed || force)) {
      const center = [point.longitude, clampForMap(point.latitude)];
      viewport = { center, zoom: Math.max(zoom, map?.getZoom() ?? 0) };
      map?.jumpTo(viewport);
    }
  }

  async function start(next = configuration) {
    const attempt = ++generation;
    clearTimeout(timer);
    if (map) viewport = { center: map.getCenter(), zoom: map.getZoom() };
    map?.remove();
    map = undefined;
    marker = undefined;
    configuration = next;
    loaded = false;
    contextLost = false;
    updateAvailability();
    if (!next?.token) {
      notify('配置天地图 Key 后可打开底图和搜索。');
      return;
    }
    notify('正在加载天地图…');
    try {
      const lib = await import('./vendor/maplibre/maplibre-gl.mjs');
      if (generation !== attempt) return;
      lib.setWorkerUrl(new URL('./vendor/maplibre/maplibre-gl-worker.mjs', import.meta.url).href);
      lib.setWorkerCount(1);
      map = new lib.Map({
        container,
        style: mapStyle(next.token, next.mode),
        center: viewport?.center ?? DEFAULT_CENTER,
        zoom: viewport?.zoom ?? 3.25,
        minZoom: 2,
        maxZoom: 20,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        maxPitch: 0,
        attributionControl: false,
        locale: {
          'NavigationControl.ZoomIn': '放大', 'NavigationControl.ZoomOut': '缩小',
          'Map.Title': '天地图定位选点', 'ScaleControl.Feet': '英尺',
          'ScaleControl.Meters': '米', 'ScaleControl.Kilometers': '千米'
        }
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right');
      map.addControl(new lib.ScaleControl({ maxWidth: 80, unit: 'metric' }), 'bottom-left');
      const pin = document.createElement('div');
      pin.className = 'picked-pin';
      pin.setAttribute('aria-hidden', 'true');
      marker = new lib.Marker({ element: pin, anchor: 'bottom' });
      updateMarker();
      map.on('click', event => pointPicked(event.lngLat));
      const received = new Set();
      let rendered = false;
      function ready() {
        if (generation !== attempt || !rendered || !received.has('base')) return;
        if (!loaded) {
          clearTimeout(timer);
          loaded = true;
          updateAvailability();
          if (!contextLost) notify(PICK_HINT);
        }
      }
      map.on('sourcedata', event => {
        if (event.tile?.hasData?.()) {
          received.add(event.sourceId);
          ready();
        }
      });
      map.once('load', () => { rendered = true; ready(); });
      map.on('error', () => {
        if (generation === attempt && !loaded) {
          notify('底图无法加载。请检查 Key、权限或网络。', true);
        }
      });
      map.on('webglcontextlost', () => {
        if (generation !== attempt) return;
        contextLost = true;
        updateAvailability();
        notify('地图显示中断，可重试或手动输入坐标。', true);
      });
      map.on('webglcontextrestored', () => {
        if (generation !== attempt) return;
        contextLost = false;
        updateAvailability();
        if (loaded) notify(PICK_HINT);
      });
      timer = setTimeout(() => {
        if (generation === attempt && !loaded) notify('底图加载超时，请检查 Key 或网络。', true);
      }, 10000);
    } catch {
      if (generation === attempt) notify('地图无法显示，仍可搜索或手动输入坐标。', true);
    }
  }

  retry.addEventListener('click', () => void start());
  pickCenter.addEventListener('click', () => { if (map) pointPicked(map.getCenter()); });

  return {
    start,
    setPoint,
    setEnabled(enabled) {
      canPick = enabled;
      updateAvailability();
    }
  };
}
