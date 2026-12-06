import { createMapPicker } from './map-picker.js';
import { setupPlaces } from './place-search.js';

(() => {
  'use strict';

  const { key, isPoint, parseDecimal, formatDecimal } = globalThis.FakeLocationSettings;
  const form = document.querySelector('#location-form');
  const controls = document.querySelector('#controls');
  const latitudeInput = document.querySelector('#latitude');
  const longitudeInput = document.querySelector('#longitude');
  const status = document.querySelector('.status');
  const statusText = document.querySelector('#status-text');
  const activePoint = document.querySelector('#active-point');
  const feedback = document.querySelector('#feedback');
  const disable = document.querySelector('#disable');
  let settings;
  function fillPoint({ latitude, longitude }) {
    latitudeInput.value = formatDecimal(latitude);
    longitudeInput.value = formatDecimal(longitude);
    showError('');
  }
  const picker = createMapPicker(fillPoint);
  setupPlaces(picker, fillPoint);

  function render() {
    const enabled = settings?.enabled === true && isPoint(settings);
    status.classList.toggle('active', enabled);
    statusText.textContent = enabled ? '模拟定位已启用' : '正在使用正常定位';
    activePoint.textContent = enabled ? `${formatDecimal(settings.latitude)}, ${formatDecimal(settings.longitude)}` : '';
    disable.disabled = !enabled;
  }

  function showError(message, input) {
    feedback.textContent = message;
    feedback.hidden = !message;
    for (const field of [latitudeInput, longitudeInput]) {
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-describedby');
    }
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'feedback');
      input.focus();
    }
  }

  async function save(next) {
    controls.disabled = true;
    picker.setEnabled(false);
    showError('');
    try {
      await chrome.storage.local.set({ [key]: next });
      settings = next;
      if (next.enabled) picker.setPoint(next, { recenter: true });
      render();
    } catch {
      showError('保存失败，请重新打开扩展后重试。');
    } finally {
      controls.disabled = false;
      picker.setEnabled(true);
    }
  }

  form.addEventListener('input', () => showError(''));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const latitude = parseDecimal(latitudeInput.value);
    const longitude = parseDecimal(longitudeInput.value);
    if (!(Math.abs(latitude) <= 90)) return showError('请输入 −90 到 90 之间的纬度。', latitudeInput);
    if (!(Math.abs(longitude) <= 180)) return showError('请输入 −180 到 180 之间的经度。', longitudeInput);
    void save({ enabled: true, latitude, longitude });
  });
  disable.addEventListener('click', () => void save({ ...settings, enabled: false }));

  void chrome.storage.local.get(key).then((stored) => {
    settings = stored[key];
    if (isPoint(settings)) {
      latitudeInput.value = formatDecimal(settings.latitude);
      longitudeInput.value = formatDecimal(settings.longitude);
      picker.setPoint(settings, { recenter: true });
    }
    render();
    controls.disabled = false;
    picker.setEnabled(true);
  }).catch(() => {
    statusText.textContent = '无法读取设置';
    showError('请重新打开扩展后重试。');
  });
})();
