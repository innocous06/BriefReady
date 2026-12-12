export const CLIPBOARD_FALLBACK_EVENT = "briefready-clipboard-fallback";

export interface ClipboardFallbackDetail {
  title: string;
  text: string;
}

export function openClipboardFallbackModal(title: string, text: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ClipboardFallbackDetail>(CLIPBOARD_FALLBACK_EVENT, {
      detail: { title, text },
    })
  );
}

export async function copyTextWithFallback(
  text: string,
  fallbackTitle: string
): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    openClipboardFallbackModal(fallbackTitle, text);
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    openClipboardFallbackModal(fallbackTitle, text);
    return false;
  }
}
