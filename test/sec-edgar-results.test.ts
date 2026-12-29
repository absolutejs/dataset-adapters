import { expect, test } from "bun:test";
import { secEdgarSource } from "../sec-edgar/src/index";

function source() {
  const paths: string[] = [];
  const mock = Object.assign(
    async (input: string | URL | Request) => {
      const url = String(input);
      paths.push(url);
      if (url.endsWith("company_tickers.json"))
        return Response.json([{ cik_str: 1, title: "Example Inc." }]);
      if (url.includes("/submissions/"))
        return Response.json({
          filings: {
            recent: {
              form: ["4", "4", "4"],
              accessionNumber: ["01", "02", "03"],
              primaryDocument: ["one.xml", null, "three.xml"],
            },
          },
        });
      return new Response(
        "<rptOwnerName>" +
          (url.endsWith("one.xml") ? "ALPHA TEST" : "BETA TEST") +
          "</rptOwnerName><isOfficer>1</isOfficer>",
      );
    },
    { preconnect: fetch.preconnect },
  ) as typeof fetch;
  return { paths, lookup: secEdgarSource({ fetch: mock }).findPeople! };
}

test("zero results requires no ticker, submission or filing requests", async () => {
  const { paths, lookup } = source();
  expect(await lookup({ company: "Example", limit: 0 })).toEqual([]);
  expect(paths).toEqual([]);
});

test("a missing document leaves later filings paired with their own accession", async () => {
  const { paths, lookup } = source();
  expect(await lookup({ company: "Example" })).toHaveLength(2);
  expect(paths.slice(2).map((url) => new URL(url).pathname)).toEqual([
    "/Archives/edgar/data/1/01/one.xml",
    "/Archives/edgar/data/1/03/three.xml",
  ]);
});
