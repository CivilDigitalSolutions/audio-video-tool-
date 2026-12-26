import { describe, expect, test } from 'vitest';
import { defaultModel, hasWebGpu, isIos, isMobile, limitsFor } from '../../src/lib/capabilities';
import { keepLine } from '../../src/engines/ocr-filter';
import { hasChanged } from '../../src/engines/frames';
import { languageName } from '../../src/lib/languages';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';

describe('device checks', () => {
  test('tells phones, tablets and computers apart', () => {
    expect(isMobile({ userAgent: IPHONE })).toBe(true);
    expect(isMobile({ userAgent: MAC, maxTouchPoints: 0 })).toBe(false);
    expect(isMobile({ userAgent: MAC, maxTouchPoints: 5 })).toBe(true);
    expect(isMobile({ userAgent: 'X11 Linux', userAgentData: { mobile: true } })).toBe(true);
    expect(isIos({ userAgent: MAC, maxTouchPoints: 5 })).toBe(true);
    expect(isIos({ userAgent: 'Android' })).toBe(false);
  });

  test('sets limits to suit the device', () => {
    expect(limitsFor({ mobile: true, memoryGb: 8 }).seconds).toBe(1800);
    expect(limitsFor({ mobile: false, memoryGb: null }).seconds).toBe(7200);
    expect(limitsFor({ mobile: false, memoryGb: 4 }).seconds).toBe(3600);
  });

  test('chooses tiny only when memory is low', () => {
    expect(defaultModel({ mobile: false, memoryGb: 8, webgpu: false })).toBe('base');
    expect(defaultModel({ mobile: false, memoryGb: 4, webgpu: true })).toBe('tiny');
    expect(defaultModel({ mobile: true, memoryGb: null, webgpu: true })).toBe('base');
  });

  test('only trusts WebGPU with a real adapter', async () => {
    expect(await hasWebGpu(undefined)).toBe(false);
    expect(await hasWebGpu({ requestAdapter: async () => null })).toBe(false);
    expect(await hasWebGpu({ requestAdapter: async () => ({ info: { isFallbackAdapter: true } }) })).toBe(false);
    expect(await hasWebGpu({ requestAdapter: () => Promise.reject(new Error('no')) })).toBe(false);
    expect(await hasWebGpu({ requestAdapter: async () => ({}) })).toBe(true);
  });
});

test('ignores noise in on-screen text', () => {
  expect(keepLine('Site meeting', 91)).toBe(true);
  expect(keepLine('Site meeting', 30)).toBe(false);
  expect(keepLine('| — ~ a', 95)).toBe(false);
});

test('notices when a frame has changed', () => {
  const a = new Uint8Array(100);
  const b = new Uint8Array(100).fill(200, 0, 10);
  expect(hasChanged(null, a)).toBe(true);
  expect(hasChanged(a, new Uint8Array(100).fill(5))).toBe(false);
  expect(hasChanged(a, b)).toBe(true);
});

test('names languages in English', () => {
  expect([languageName('en'), languageName('jw'), languageName('cy')]).toEqual(['English', 'Javanese', 'Welsh']);
});
