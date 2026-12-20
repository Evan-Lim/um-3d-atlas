/**
 * Optional native bridge injected by the Kotlin Android app via @JavascriptInterface
 * (`window.UmAtlasAndroid`). All helpers safely no-op when running in a standard web browser.
 */

export interface UmAtlasAndroidBridge {
  readonly platform?: string;
  setTheme?: (isDark: boolean) => void;
  savePng?: (filename: string, base64Png: string) => boolean;
  saveTextFile?: (filename: string, content: string) => boolean;
  shareText?: (title: string, text: string) => boolean;
  copyToClipboard?: (label: string, text: string) => boolean;
  openExternalUrl?: (url: string) => boolean;
  notifyReady?: () => void;
}

declare global {
  interface Window {
    UmAtlasAndroid?: UmAtlasAndroidBridge;
    __umAtlasHandleBack?: () => boolean;
  }
}

export function getAndroidBridge(): UmAtlasAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  return window.UmAtlasAndroid ?? null;
}

export function isRunningInAndroidApp(): boolean {
  return getAndroidBridge() !== null;
}

export function syncAndroidSystemTheme(isDark: boolean): void {
  try {
    getAndroidBridge()?.setTheme?.(isDark);
  } catch {
    // Ignore bridge errors on web
  }
}

export function notifyAndroidAppReady(): void {
  try {
    getAndroidBridge()?.notifyReady?.();
  } catch {
    // Ignore bridge errors on web
  }
}

export async function savePngViaAndroidBridge(
  blob: Blob,
  filename: string,
): Promise<boolean> {
  const bridge = getAndroidBridge();
  if (!bridge?.savePng) return false;
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to encode PNG for Android export'));
    reader.readAsDataURL(blob);
  });
  return Boolean(bridge.savePng(filename, base64));
}

export function saveTextViaAndroidBridge(text: string, filename: string): boolean {
  const bridge = getAndroidBridge();
  if (!bridge?.saveTextFile) return false;
  try {
    return Boolean(bridge.saveTextFile(filename, text));
  } catch {
    return false;
  }
}

export function shareTextViaAndroidBridge(title: string, text: string): boolean {
  const bridge = getAndroidBridge();
  if (!bridge?.shareText) return false;
  try {
    return Boolean(bridge.shareText(title, text));
  } catch {
    return false;
  }
}

export function copyTextViaAndroidBridge(label: string, text: string): boolean {
  const bridge = getAndroidBridge();
  if (!bridge?.copyToClipboard) return false;
  try {
    return Boolean(bridge.copyToClipboard(label, text));
  } catch {
    return false;
  }
}
