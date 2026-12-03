/**
 * Tauri API adapter for the TradeOS desktop client.
 *
 * Components and screens MUST NOT import `@tauri-apps/api` directly. They go
 * through this adapter, which gracefully degrades to browser no-ops when the
 * app is running in plain Vite dev mode (no Tauri runtime). This keeps the same
 * code path working for `vite dev`, `vite build`, and the eventual `tauri dev`
 * / `tauri build` native bundle.
 *
 * `@tauri-apps/api` is loaded lazily (dynamic import) and ONLY when a Tauri
 * runtime is actually present, so the browser bundle never pulls it in.
 */

import {verifiedPaymentUrl} from "./desktop-electronic-payment.js";
import type { ClientPlatform } from "@tradeos/client-core";
import { renderReceiptPrintHtml, type ReceiptPayload } from "./receipt-print-html.js";
export type { ReceiptPayload } from "./receipt-print-html.js";

/** True when running inside a Tauri native window. */
export function isTauri(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "__TAURI_INTERNALS__" in window ||
    "__TAURI__" in window ||
    // The official isTauri() helper checks this flag set by the bootstrap.
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !==
      undefined
  );
}

/** Detect the host platform for the titlebar + platform indicator. */
export function detectPlatform(): ClientPlatform {
  if (typeof navigator === "undefined") return "WINDOWS";
  const ua = navigator.userAgent || "";
  if (/Mac|iPhone|iPad|iPod/.test(ua)) return "MACOS";
  if (/Windows/.test(ua)) return "WINDOWS";
  if (/Linux/.test(ua)) return "WINDOWS"; // desktop Linux maps to the Windows shell layout
  return "WINDOWS";
}

export interface WindowControls {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
}

const noop = async (): Promise<void> => {
  /* browser no-op */
};

const noopBool = async (): Promise<boolean> => false;

/** Window control primitives. No-ops in the browser. */
export const windowControls: WindowControls = {
  minimize: noop,
  toggleMaximize: noop,
  close: noop,
  isMaximized: noopBool,
};

/**
 * Lazily wire the real Tauri window controls once we know we're in a native
 * window. Safe to call multiple times.
 */
let wired = false;
export async function ensureTauriWindow(): Promise<void> {
  if (wired || !isTauri()) return;
  wired = true;
  try {
    const mod = await import("@tauri-apps/api/window");
    const win = mod.getCurrentWindow();
    windowControls.minimize = async () => {
      await win.minimize();
    };
    windowControls.toggleMaximize = async () => {
      await win.toggleMaximize();
    };
    windowControls.close = async () => {
      await win.close();
    };
    windowControls.isMaximized = async () => win.isMaximized();
  } catch {
    // @tauri-apps/api not resolvable — keep no-op stubs (browser dev mode).
    wired = false;
  }
}

/** Print a receipt. Falls back to the browser print dialog. */
export async function printReceipt(payload: ReceiptPayload): Promise<void> {
  if (isTauri()) {
    try {
      // Future: a real Tauri receipt-printer plugin command.
      // For now we open the browser-style receipt window even in Tauri, since
      // the printer bridge is not yet wired (capability is declared but the
      // adapter is pending).
      openReceiptPrintWindow(payload);
      return;
    } catch {
      /* fall through */
    }
  }
  openReceiptPrintWindow(payload);
}

function openReceiptPrintWindow(payload: ReceiptPayload): void {
  const html = renderReceiptPrintHtml(payload);
  const win = window.open("", "_blank", "width=380,height=640");
  if (!win) return;
  win.document.write(html);
  win.document.close();
}

/** Trigger the cash drawer. No-op in the browser. */
export async function openCashDrawer(): Promise<void> {
  if (!isTauri()) return;
  // Future: invoke("plugin:cashdrawer|open") once the plugin is wired.
  return;
}

/**
 * Listen for barcode-scanner input. In Tauri this would subscribe to a
 * scanner plugin event; in the browser it returns a no-op unsubscribe.
 */
export function onBarcodeScan(_handler: (code: string) => void): () => void {
  // Browser fallback: barcode scanners present as HID keyboards, so the search
  // input already captures their output. The Tauri path will be wired when the
  // scanner plugin lands.
  return () => {
    /* no-op unsubscribe */
  };
}

/** Called only from a deliberate payment-link action, never a redirect. */
export async function openVerifiedPaymentPage(raw:string):Promise<void>{
 const url=verifiedPaymentUrl(raw);
 if(!isTauri())throw Error("Use the payment link in your browser.");
 const {invoke}=await import("@tauri-apps/api/core");
 await invoke("open_verified_payment_page",{url});
}
