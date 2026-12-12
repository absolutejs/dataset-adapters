import { describe, expect, test } from "bun:test";
import { secEdgarSource } from "../src/index";

// A slice of SEC's company_tickers.json. "APi Group Corp" normalizes to "api",
// which a character-level prefix check wrongly matched for "Apify".
const TICKERS = {
  "0": { cik_str: 1796209, ticker: "APG", title: "APi Group Corp" },
  "1": { cik_str: 1679788, ticker: "COIN", title: "Coinbase Global, Inc." },
  "2": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." },
};

const fakeFetch = Object.assign(
  async () => new Response(JSON.stringify(TICKERS)),
  { preconnect: fetch.preconnect },
);

const source = secEdgarSource({ fetch: fakeFetch });

const findCompany = (name: string) => {
  if (!source.findCompany) throw new Error("sec-edgar has no findCompany");

  return source.findCompany({ name });
};

describe("findCompany name matching", () => {
  test("does not match Apify to APi Group (no partial-word prefix)", async () => {
    expect(await findCompany("Apify")).toBeNull();
  });

  test("still matches APi Group by its own name", async () => {
    expect((await findCompany("APi Group"))?.name).toBe("APi Group Corp");
  });

  test("matches a whole-word prefix of the registered name", async () => {
    expect((await findCompany("Coinbase"))?.registryId).toBe("CIK0001679788");
  });

  test("matches when the registered name is a whole-word prefix of the query", async () => {
    expect((await findCompany("Apple Computer"))?.name).toBe("Apple Inc.");
  });

  test("does not match a partial word in the other direction", async () => {
    expect(await findCompany("Coin")).toBeNull();
  });
});
