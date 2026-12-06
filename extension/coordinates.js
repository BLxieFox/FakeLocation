(() => {
  'use strict';

  const key = 'locationOverride';
  const isPoint = (point) => !!point &&
    Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;

  function parseDecimal(text) {
    const input = text.trim();
    return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(input) ? Number(input) : NaN;
  }

  function formatDecimal(value) {
    const text = String(value);
    const [coefficient, exponent] = text.split('e-');
    if (!exponent) return text;
    const sign = coefficient.startsWith('-') ? '-' : '';
    return `${sign}0.${'0'.repeat(Number(exponent) - 1)}${coefficient.replace(/[-.]/g, '')}`;
  }

  globalThis.FakeLocationSettings = Object.freeze({ key, isPoint, parseDecimal, formatDecimal });
})();
