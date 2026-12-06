(() => {
  'use strict';
  if (!window.isSecureContext || !navigator.geolocation) return;

  const REQUEST = 'fake-location:request:v1';
  const STATE = 'fake-location:state:v1';
  const { key, isPoint } = globalThis.FakeLocationSettings;
  let settings;
  let settingsRevision = 0;
  let initialized = false;
  let permission;
  const ready = initialize();

  window.addEventListener(REQUEST, ({ detail }) => {
    if (!Number.isSafeInteger(detail)) return;
    void ready.then(() => publish(detail));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !Object.hasOwn(changes, key)) return;
    settingsRevision += 1;
    settings = changes[key].newValue;
    if (initialized) publish();
  });

  async function initialize() {
    const revision = settingsRevision;
    const [stored, status] = await Promise.all([
      chrome.storage.local.get(key).catch(() => ({})),
      navigator.permissions.query({ name: 'geolocation' }).catch(() => null)
    ]);
    if (revision === settingsRevision) settings = stored[key];
    permission = status;
    permission?.addEventListener('change', () => publish());
    initialized = true;
    publish();
  }

  function publish(requestId = null) {
    const enabled = settings?.enabled === true && isPoint(settings);
    // The page can read these events. Never send coordinates to a document
    // unless the browser grants that document geolocation access.
    const allowed = permission?.state === 'granted' &&
      (document.featurePolicy?.allowsFeature('geolocation') ?? true);
    const point = enabled && allowed
      ? { latitude: settings.latitude, longitude: settings.longitude }
      : null;
    window.dispatchEvent(new CustomEvent(STATE, {
      detail: JSON.stringify({ enabled, point, requestId })
    }));
  }
})();
