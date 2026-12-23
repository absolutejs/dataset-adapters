import { describe, expect, test } from "bun:test";
import { githubSource } from "../github/src/index";
import { gleifSource } from "../gleif/src/index";
import { secEdgarSource } from "../sec-edgar/src/index";

type Answer = () => Promise<Response>;
const answering = (answer: Answer) =>
  Object.assign(async () => answer(), {
    preconnect: fetch.preconnect,
  }) as unknown as typeof fetch;
const status = (code: number, headers: Record<string, string> = {}) =>
  answering(async () => new Response("PRIVATE body", { status: code, headers }));
const timedOut = answering(async () => {
  throw Object.assign(new Error("The operation timed out."), {
    name: "TimeoutError",
  });
});
const unreachable = answering(async () => {
  throw new TypeError("fetch failed https://private.example/?q=Acme");
});
const notJson = answering(
  async () =>
    new Response("<html>PRIVATE</html>", {
      headers: { "content-type": "text/html" },
    }),
);

const sources = {
  github: (fetch: typeof globalThis.fetch) =>
    githubSource({ fetch }).findCompany!({ name: "Acme", domain: "acme.com" }),
  gleif: (fetch: typeof globalThis.fetch) =>
    gleifSource({ fetch }).findCompany!({ name: "Acme" }),
  "sec-edgar": (fetch: typeof globalThis.fetch) =>
    secEdgarSource({ fetch }).findCompany!({ name: "Acme" }),
};

for (const [name, find] of Object.entries(sources))
  describe(name, () => {
    test("nothing there is still an empty answer", async () => {
      expect(await find(status(404))).toBeNull();
    });

    test("a failure throws, saying why, never the body or query", async () => {
      const cases: [typeof fetch, string][] = [
        [status(503), "down"],
        [timedOut, "timeout"],
        [unreachable, "unreachable"],
        [notJson, "invalid_response"],
        [status(429), "rate_limited"],
      ];
      for (const [fetch, reason] of cases) {
        const error = await find(fetch).then(
          () => undefined,
          (thrown: unknown) => thrown,
        );
        expect(error).toMatchObject({ name: "DatasetSourceError", reason });
        expect(String(error)).not.toContain("PRIVATE");
        expect(String(error)).not.toContain("Acme");
      }
    });
  });

test("GitHub: a refused token and its rate limit are named", async () => {
  await expect(sources.github(status(401))).rejects.toMatchObject({
    reason: "credentials",
    message: "GitHub refused the token (401)",
  });
  await expect(
    sources.github(status(403, { "x-ratelimit-remaining": "0" })),
  ).rejects.toMatchObject({ reason: "rate_limited" });
});

test("SEC: a refusal says what SEC requires", async () => {
  await expect(sources["sec-edgar"](status(403))).rejects.toThrow(
    "SEC requires a userAgent with contact details",
  );
});
