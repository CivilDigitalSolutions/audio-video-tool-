export interface DeviceInfo {
  mobile: boolean;
  /** Approximate memory in GB. Only Chromium reports it. */
  memoryGb: number | null;
  webgpu: boolean;
}

interface NavigatorLike {
  userAgent: string;
  maxTouchPoints?: number;
  deviceMemory?: number;
  userAgentData?: { mobile?: boolean };
}

export function isMobile(nav: NavigatorLike): boolean {
  if (nav.userAgentData?.mobile !== undefined) return nav.userAgentData.mobile;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent)) return true;
  // iPadOS reports itself as a Mac, but Macs have no touch screen.
  return /Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1;
}

export const isIos = (nav: NavigatorLike) =>
  /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1);

export interface Limits {
  seconds: number;
  bytes: number;
}

const MB = 1024 * 1024;

export function limitsFor(device: Pick<DeviceInfo, 'mobile' | 'memoryGb'>): Limits {
  const lowMemory = device.memoryGb !== null && device.memoryGb <= 4;
  if (device.mobile) return { seconds: 30 * 60, bytes: 500 * MB };
  return { seconds: (lowMemory ? 1 : 2) * 3600, bytes: (lowMemory ? 1024 : 2048) * MB };
}

export type ModelId = 'tiny' | 'base' | 'small';

export function defaultModel(device: DeviceInfo): ModelId {
  // Tiny makes far more mistakes when there is background noise, so it is only for low memory.
  return device.memoryGb !== null && device.memoryGb <= 4 ? 'tiny' : 'base';
}

interface GpuLike {
  requestAdapter(): Promise<{ info?: { isFallbackAdapter?: boolean } } | null>;
}

/** WebGPU can be present but unusable, so ask for an adapter. Software adapters are slower than WASM. */
export async function hasWebGpu(gpu: GpuLike | undefined): Promise<boolean> {
  try {
    const adapter = await gpu?.requestAdapter();
    return !!adapter && adapter.info?.isFallbackAdapter !== true;
  } catch {
    return false;
  }
}

export async function detectDevice(): Promise<DeviceInfo> {
  const nav = navigator as Navigator & NavigatorLike & { gpu?: GpuLike };
  return { mobile: isMobile(nav), memoryGb: nav.deviceMemory ?? null, webgpu: await hasWebGpu(nav.gpu) };
}
