(() => {
  'use strict';
  if (!window.isSecureContext || !navigator.geolocation) return;

  const REQUEST = 'fake-location:request:v1';
  const STATE = 'fake-location:state:v1';
  const geo = navigator.geolocation;
  const proto = Object.getPrototypeOf(geo);
  const nativeGet = proto.getCurrentPosition;
  const nativeWatch = proto.watchPosition;
  const nativeClear = proto.clearWatch;
  const dispatch = window.dispatchEvent.bind(window);
  const listen = window.addEventListener.bind(window);
  const delay = window.setTimeout.bind(window);
  const cancelDelay = window.clearTimeout.bind(window);
  const CustomEventCtor = window.CustomEvent;
  const parse = JSON.parse;
  const watches = new Map();
  const responses = new Map();
  const OFF = { enabled: false, point: null };
  let state;
  let resolveInitial;
  let nextRequest = 0;
  let nextWatch = -1;

  listen(STATE, (event) => {
    let incoming;
    try { incoming = parse(event.detail); } catch { return; }
    if (typeof incoming?.enabled !== 'boolean') return;
    const { latitude, longitude } = incoming.point || {};
    const point = incoming.enabled && Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
      Number.isFinite(longitude) && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
    state = { enabled: incoming.enabled, point };
    for (const watch of watches.values()) reconcile(watch);
    responses.get(incoming.requestId)?.();
    resolveInitial?.();
  });

  function refresh(initial = false) {
    return new Promise((resolve) => {
      const id = ++nextRequest;
      const finish = () => {
        cancelDelay(timer);
        responses.delete(id);
        if (initial) resolveInitial = undefined;
        resolve();
      };
      const timer = delay(finish, 1500);
      responses.set(id, finish);
      if (initial) resolveInitial = finish;
      dispatch(new CustomEventCtor(REQUEST, { detail: id }));
    });
  }

  const ready = refresh(true).then(() => { state ??= OFF; });

  function position({ latitude, longitude }) {
    const values = { latitude, longitude, accuracy: 10, altitude: null,
      altitudeAccuracy: null, heading: null, speed: null };
    const timestamp = Date.now();
    const coords = { ...values, toJSON: () => ({ ...values }) };
    return { coords, timestamp, toJSON: () => ({ coords: coords.toJSON(), timestamp }) };
  }

  function clearNative(watch) {
    if (watch.nativeId === null) return;
    nativeClear.call(geo, watch.nativeId);
    watch.nativeId = null;
  }

  function reconcile(watch) {
    if (!state || !watches.has(watch.id)) return;
    if (state.point) {
      clearNative(watch);
      const { latitude, longitude } = state.point;
      const key = `${latitude},${longitude}`;
      if (key !== watch.pointKey) {
        watch.pointKey = key;
        const emission = ++watch.emission;
        delay(() => {
          if (watches.has(watch.id) && watch.emission === emission && state.point) {
            const callback = watch.success;
            callback(position(state.point));
          }
        }, 0);
      }
      return;
    }
    watch.pointKey = null;
    watch.emission++;
    if (watch.nativeId !== null) return;
    const nativeId = nativeWatch.call(geo,
      (result) => routeNative(watch.success, result, true, () => watch.nativeId === nativeId),
      (error) => routeNative(watch.error, error, false, () => watch.nativeId === nativeId),
      watch.options);
    watch.nativeId = nativeId;
  }

  function routeNative(callback, result, success, stillWatching = () => true) {
    if (!stillWatching()) return;
    if (!state.enabled) {
      callback?.(result);
      return;
    }
    // Let Edge handle the permission prompt, but never forward a real position
    // while simulation is active (even just after the user grants permission).
    void refresh().then(() => {
      if (stillWatching() && (!state.enabled || (!success && !state.point))) callback?.(result);
    });
  }

  function checkCallbacks(success, error) {
    if (typeof success !== 'function' || (error != null && typeof error !== 'function')) {
      throw new TypeError('Geolocation callbacks must be functions.');
    }
  }

  function getCurrentPosition(success, error, options) {
    if (this !== geo) return nativeGet.apply(this, arguments);
    checkCallbacks(success, error);
    function complete(succeeded, result) {
      if (!state.enabled) return (succeeded ? success : error)?.(result);
      void refresh().then(() => {
        if (state.point) success(position(state.point));
        else if (!state.enabled) (succeeded ? success : error)?.(result);
        else if (!succeeded) error?.(result);
        else error?.({ code: 2, message: 'Simulated position unavailable.' });
      });
    }
    void ready.then(() => {
      if (state.point) success(position(state.point));
      else nativeGet.call(geo, (result) => complete(true, result),
        (result) => complete(false, result), options);
    });
  }

  function watchPosition(success, error, options) {
    if (this !== geo) return nativeWatch.apply(this, arguments);
    checkCallbacks(success, error);
    const id = nextWatch--;
    const watch = { id, success, error, options, nativeId: null, pointKey: null, emission: 0 };
    watches.set(id, watch);
    void ready.then(() => reconcile(watch));
    return id;
  }

  function clearWatch(id) {
    if (this !== geo || !arguments.length) return nativeClear.apply(this, arguments);
    const numericId = (+id) | 0;
    const watch = watches.get(numericId);
    if (!watch) return nativeClear.call(geo, numericId);
    watches.delete(numericId);
    clearNative(watch);
  }

  for (const method of [getCurrentPosition, watchPosition, clearWatch]) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, method.name);
    Object.defineProperty(proto, method.name, { ...descriptor, value: method });
  }
})();
