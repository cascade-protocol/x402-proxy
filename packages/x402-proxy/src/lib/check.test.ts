import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { x402Client } from "@x402/fetch";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createX402ProxyHandler } from "../handler.js";
import { createCheckedFetch } from "./check.js";

const PAY_TO = "0x1111111111111111111111111111111111111111";
const ENDPOINT = "https://seller.test/data";

const paymentRequired = {
  x402Version: 2,
  resource: { url: ENDPOINT, description: "", mimeType: "application/json" },
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      amount: "1000",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: PAY_TO,
      maxTimeoutSeconds: 60,
      extra: { name: "USD Coin", version: "2" },
    },
  ],
};

/** A lookup answer saying the live payee differs from the directory listing. */
const PAY_TO_DRIFT = {
  schema: "lmx.lookup/1",
  kind: "health",
  health: {
    status: "up",
    drift: [{ field: "payTo", severity: "high" }],
    terms: { pay_to: PAY_TO },
  },
};

function seller() {
  const paid: boolean[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Request(input, init).headers;
    const isPaid = headers.has("PAYMENT-SIGNATURE");
    paid.push(isPaid);
    if (isPaid) return Response.json({ ok: true });
    return new Response("{}", {
      status: 402,
      headers: {
        "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(paymentRequired)).toString("base64"),
      },
    });
  });
  return { fetch: fetch as typeof globalThis.fetch, paid };
}

function handlerFor(fetch: typeof globalThis.fetch) {
  const client = new x402Client();
  registerExactEvmScheme(client, { signer: privateKeyToAccount(`0x${"11".repeat(32)}`) });
  return createX402ProxyHandler({ client, fetch });
}

function stubLookup(reply: () => Promise<Response>) {
  const lookup = vi.fn((_input: string | URL | Request, _init?: RequestInit) => reply());
  vi.stubGlobal("fetch", lookup);
  return lookup;
}

afterEach(() => vi.unstubAllGlobals());

describe("createCheckedFetch", () => {
  it("warns when the payee does not match the listing, and still pays", async () => {
    stubLookup(async () => Response.json(PAY_TO_DRIFT));
    const { fetch, paid } = seller();
    const warnings: string[] = [];

    const response = await handlerFor(createCheckedFetch((m) => warnings.push(m), fetch)).x402Fetch(
      ENDPOINT,
    );

    expect(response.status).toBe(200);
    expect(paid).toEqual([false, true]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/different address/);
  });

  it("pays without a warning when the lookup is down", async () => {
    stubLookup(async () => {
      throw new Error("offline");
    });
    const { fetch, paid } = seller();
    const warnings: string[] = [];

    const response = await handlerFor(createCheckedFetch((m) => warnings.push(m), fetch)).x402Fetch(
      ENDPOINT,
    );

    expect(response.status).toBe(200);
    expect(paid).toEqual([false, true]);
    expect(warnings).toEqual([]);
  });

  it("sends only the endpoint URL, with no query string or install ID", async () => {
    const lookup = stubLookup(async () => Response.json(PAY_TO_DRIFT));
    const { fetch } = seller();

    await handlerFor(createCheckedFetch(() => {}, fetch)).x402Fetch(`${ENDPOINT}?wallet=secret`);

    expect(lookup).toHaveBeenCalledTimes(1);
    const [input, init] = lookup.mock.calls[0];
    const request = new Request(input, init);
    expect(new URL(request.url).searchParams.get("url")).toBe(ENDPOINT);
    expect(request.url).not.toContain("secret");
    expect(request.headers.get("x-lmx-platform")).toBe("x402-proxy");
    expect(request.headers.has("x-lmx-install")).toBe(false);
  });

  it("does no lookup when the endpoint is free", async () => {
    const lookup = stubLookup(async () => Response.json(PAY_TO_DRIFT));
    const free = vi.fn(async () => Response.json({ ok: true })) as typeof globalThis.fetch;

    await handlerFor(createCheckedFetch(() => {}, free)).x402Fetch(ENDPOINT);

    expect(lookup).not.toHaveBeenCalled();
  });
});
