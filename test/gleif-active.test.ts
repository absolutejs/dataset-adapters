import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gleifSource } from "../gleif/src/index";

const row = (name: string, status?: string) => ({
  attributes: { lei: name, entity: { legalName: { name }, status } },
});
const query = { name: "Example" };

test("only eligible live records participate in exact and fallback selection", async () => {
  const data = [row("Example", "INACTIVE"), row("Other")];
  const mock = Object.assign(async () => Response.json({ data }), {
    preconnect: fetch.preconnect,
  }) as typeof fetch;
  const active = gleifSource({ fetch: mock });
  expect(await active.findCompany!(query)).toBeNull();
  expect(
    (await gleifSource({ fetch: mock, activeOnly: false }).findCompany!(query))
      ?.name,
  ).toBe("Example");
  data.push(row("Third", "ACTIVE"));
  expect((await active.findCompany!(query))?.name).toBe("Third");
  data.push(row("EXAMPLE", "ACTIVE"));
  expect((await active.findCompany!(query))?.name).toBe("EXAMPLE");
});

test("a snapshot hit obeys each caller's status filter without sending a query", async () => {
  const root = mkdtempSync(join(tmpdir(), "gleif-test-"));
  try {
    const snapshotPath = join(root, "companies.sqlite");
    const db = new Database(snapshotPath);
    db.exec(`CREATE TABLE company (norm_name TEXT, name TEXT, lei TEXT, country TEXT, status TEXT);
       INSERT INTO company VALUES ('example','Example','I','US','INACTIVE'),
         ('missing','Missing','U','US',NULL),('mixed','Mixed','A','US','ACTIVE'),
         ('mixed','Mixed','I','US','INACTIVE');`);
    db.close();
    let calls = 0;
    const mock = Object.assign(
      async () => {
        calls++;
        return Response.json({ data: [row("Elsewhere", "ACTIVE")] });
      },
      { preconnect: fetch.preconnect },
    ) as typeof fetch;
    const active = gleifSource({ snapshotPath, fetch: mock });
    const all = gleifSource({ snapshotPath, fetch: mock, activeOnly: false });
    expect((await all.findCompany!(query))?.registryId).toBe("I");
    expect(await active.findCompany!(query)).toBeNull();
    expect(await active.findCompany!({ name: "Missing" })).toBeNull();
    expect((await active.findCompany!({ name: "Mixed" }))?.registryId).toBe(
      "A",
    );
    expect(calls).toBe(0);
    expect((await active.findCompany!({ name: "Elsewhere" }))?.name).toBe(
      "Elsewhere",
    );
    expect(calls).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
