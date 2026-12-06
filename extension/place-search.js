import { MAP_SETTINGS, isToken, mapMode, searchPlaces } from './tianditu.mjs';

export function setupPlaces(picker, onPick) {
  const controls = document.querySelector('#provider-config');
  const configToggle = document.querySelector('#toggle-config');
  const tokenInput = document.querySelector('#provider-token');
  const tokenMessage = document.querySelector('#token-message');
  const searchForm = document.querySelector('#place-search');
  const query = document.querySelector('#place-query');
  const searchButton = document.querySelector('#search-button');
  const message = document.querySelector('#search-message');
  const results = document.querySelector('#place-results');
  const layers = document.querySelectorAll('[data-mode]');
  let settings;
  let search;
  let saving = false;

  function toggleConfig(open) {
    controls.hidden = !open;
    configToggle.setAttribute('aria-expanded', String(open));
    if (open) tokenInput.focus();
  }

  function showMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function clearResults() {
    results.replaceChildren();
    results.hidden = true;
  }

  function applySettings() {
    const ready = isToken(settings?.token);
    tokenInput.value = ready ? settings.token : '';
    query.disabled = !ready;
    searchButton.disabled = !ready;
    for (const layer of layers) {
      layer.disabled = !ready;
      layer.setAttribute('aria-pressed', String(layer.dataset.mode === mapMode(settings?.mode)));
    }
    void picker.start(ready ? settings : null);
  }

  async function store(next) {
    if (saving) return false;
    saving = true;
    try {
      await chrome.storage.local.set({ [MAP_SETTINGS]: next });
      settings = next;
      applySettings();
      return true;
    } catch {
      tokenMessage.textContent = '无法保存地图设置，请重试。';
      toggleConfig(true);
      return false;
    } finally {
      saving = false;
    }
  }

  configToggle.addEventListener('click', () => toggleConfig(controls.hidden));
  controls.addEventListener('submit', async event => {
    event.preventDefault();
    const token = tokenInput.value.trim();
    if (!isToken(token)) {
      tokenInput.setAttribute('aria-invalid', 'true');
      tokenMessage.textContent = '请输入有效的天地图 Key。';
      tokenInput.focus();
      return;
    }
    tokenInput.removeAttribute('aria-invalid');
    search?.abort();
    clearResults();
    showMessage('');
    if (await store({ token, mode: mapMode(settings?.mode) })) {
      tokenMessage.textContent = 'Key 已保存在本机，不会传给网页。';
      toggleConfig(false);
      query.focus();
    }
  });
  for (const layer of layers) {
    layer.addEventListener('click', () => {
      if (settings?.token && layer.dataset.mode !== settings.mode) {
        void store({ ...settings, mode: mapMode(layer.dataset.mode) });
      }
    });
  }

  searchForm.addEventListener('submit', async event => {
    event.preventDefault();
    const term = query.value.trim();
    if (!isToken(settings?.token)) return;
    search?.abort();
    clearResults();
    if (!term) {
      searchButton.removeAttribute('aria-busy');
      showMessage('请输入地点名称。');
      query.focus();
      return;
    }
    const request = new AbortController();
    search = request;
    searchButton.setAttribute('aria-busy', 'true');
    showMessage('正在搜索…');
    const timeout = setTimeout(() => request.abort('Timeout'), 8500);
    try {
      const places = await searchPlaces(term, settings.token, request.signal);
      if (search !== request || request.signal.aborted) return;
      if (!places.length) {
        showMessage('没有找到地点。试试加上城市名，或换个关键词。');
        return;
      }
      for (const { name, address, point } of places) {
        const item = document.createElement('li');
        const result = document.createElement('button');
        result.type = 'button';
        result.className = 'place-result';
        const title = document.createElement('strong');
        title.textContent = name;
        result.append(title);
        if (address) {
          const subtitle = document.createElement('span');
          subtitle.textContent = address;
          result.append(subtitle);
        }
        result.addEventListener('click', () => {
          onPick(point);
          picker.setPoint(point, { recenter: true, zoom: 17.5, force: true });
          clearResults();
          showMessage(`已选：${name}。可放大地图微调。`);
          query.focus();
        });
        item.append(result);
        results.append(item);
      }
      results.hidden = false;
      showMessage(`找到 ${places.length} 个地点，请选择。`);
    } catch {
      if (search !== request || (request.signal.aborted && request.signal.reason !== 'Timeout')) return;
      showMessage('搜索不可用，请检查 Key、服务权限或网络。');
    } finally {
      clearTimeout(timeout);
      if (search === request) searchButton.removeAttribute('aria-busy');
    }
  });

  query.addEventListener('input', () => {
    search?.abort();
    search = undefined;
    searchButton.removeAttribute('aria-busy');
    clearResults();
    showMessage('');
  });

  void chrome.storage.local.get(MAP_SETTINGS).then(stored => {
    settings = stored[MAP_SETTINGS];
    applySettings();
    if (!isToken(settings?.token)) {
      controls.hidden = false;
      configToggle.setAttribute('aria-expanded', 'true');
    }
  }).catch(() => { showMessage('无法读取地图设置。请重新打开扩展。'); });
}
