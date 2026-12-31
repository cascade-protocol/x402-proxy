import { withLabs } from "@lmx.labs/sdk";

/**
 * Wrap fetch so each x402 challenge is looked up with LMX Labs before it is paid.
 * Warn-only: payment always goes ahead, including when the lookup is slow or down.
 * The lookup sends the endpoint URL without its query string, and no install ID.
 */
export function createCheckedFetch(
  onWarning: (message: string) => void,
  baseFetch: typeof globalThis.fetch = globalThis.fetch,
): typeof globalThis.fetch {
  return withLabs(baseFetch, {
    precheck: "warn",
    priceChange: "off",
    repeatPauseMs: 0,
    platform: "x402-proxy",
    installId: false,
    onWarning: (message) => onWarning(message),
  });
}
