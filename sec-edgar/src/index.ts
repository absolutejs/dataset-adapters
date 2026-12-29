import type { DatasetSource, NormalizedPerson } from "@absolutejs/discover";

const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const SUBMISSIONS_BASE = "https://data.sec.gov/submissions";
const ARCHIVES_BASE = "https://www.sec.gov/Archives/edgar/data";
const DEFAULT_UA = "AbsoluteJS dataset-sec-edgar (https://absolutejs.com)";
const DEFAULT_TIMEOUT_MS = 12_000;

export type DatasetSourceFailure =
  | "credentials"
  | "rate_limited"
  | "refused"
  | "down"
  | "timeout"
  | "unreachable"
  | "invalid_response";

/** The source failing, as opposed to finding nothing. `@absolutejs/discover`
 *  reports it ("Dataset sec-edgar unavailable") instead of an empty answer. The
 *  message names the reason and status, never a URL, query or response body. */
export class DatasetSourceError extends Error {
  readonly source = "sec-edgar";
  constructor(
    readonly reason: DatasetSourceFailure,
    message: string,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(`SEC EDGAR ${message}`, options);
    this.name = "DatasetSourceError";
  }
}

/* One request: the response, null when the answer is "there's nothing here"
 * (404, 422), or a DatasetSourceError for anything else. */
const request = async (
  doFetch: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response | null> => {
  let response: Response;
  try {
    response = await doFetch(url, init);
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    throw new DatasetSourceError(
      timedOut ? "timeout" : "unreachable",
      timedOut ? "didn't answer in time" : "can't be reached",
      undefined,
      { cause: error },
    );
  }
  if (response.ok) return response;
  void response.body?.cancel().catch(() => {});
  if (response.status === 404 || response.status === 422) return null;
  if (response.status === 429)
    throw new DatasetSourceError("rate_limited", "is rate limiting (429)", 429);
  if (response.status === 403)
    throw new DatasetSourceError(
      "refused",
      "refused the request (403): SEC requires a userAgent with contact details and at most 10 requests a second",
      403,
    );
  throw new DatasetSourceError(
    response.status >= 500 ? "down" : "refused",
    `answered HTTP ${response.status}`,
    response.status,
  );
};

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch (error) {
    throw new DatasetSourceError(
      "invalid_response",
      "answered something that isn't JSON",
      response.status,
      { cause: error },
    );
  }
};
const DEFAULT_MAX_FILINGS = 8;
const INSIDER_CONFIDENCE = 70;
const CIK_PAD = 10;
const OWNERSHIP_FORMS = new Set(["3", "4", "5"]);

type TickerRow = { cik: number; title: string };

export type SecEdgarOptions = {
  /** SEC fair-access requires a descriptive User-Agent identifying you + a
   *  contact. Set this to your own app + email per SEC policy. */
  userAgent?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Max ownership filings (Form 3/4/5) read per person lookup (default 8). */
  maxFilings?: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const asString = (value: unknown) =>
  typeof value === "string" ? value : undefined;

const asNumber = (value: unknown) =>
  typeof value === "number" ? value : undefined;

// EDGAR supplies parallel arrays. Keep holes at their original index so a
// missing field cannot move a later document to a different accession.
const filingColumn = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

const titleCase = (value: string) =>
  value.toLowerCase().replace(/\b[a-z]/g, (char) => char.toUpperCase());

// SEC reports owner names as "LAST FIRST [MIDDLE/SUFFIX]" in uppercase. Move the
// surname to the end → "First Middle Last". Heuristic (multi-word surnames /
// suffixes aren't perfectly handled) but good for display + matching.
const reformatOwnerName = (raw: string) => {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return titleCase(raw.trim());
  const [surname, ...rest] = parts;

  return titleCase([...rest, surname].join(" "));
};

const normalizeCompany = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(
      /\b(inc|corp|corporation|llc|ltd|co|company|holdings|group|plc|the)\b/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();

const tokensOf = (value: string) => value.split(" ").filter(Boolean);

// A whole-TOKEN prefix match. Char-level prefix was the bug: "apify".startsWith(
// "api") matched "Apify" to "APi Group Corp" (which normalizes to "api"). Tokens
// fix it — "apify" ≠ "api" — while still letting "Coinbase" match "Coinbase
// Global" (["coinbase"] is a token-prefix of ["coinbase","global"]).
const isTokenPrefix = (short: string[], long: string[]) =>
  short.length > 0 &&
  short.length <= long.length &&
  short.every((token, index) => token === long[index]);

const tagValue = (xml: string, tag: string) => {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, "i"));

  return match?.[1]?.trim() || undefined;
};

const isTrue = (value: string | undefined) =>
  value === "1" || value?.toLowerCase() === "true";

// SEC EDGAR — a `@absolutejs/discover` DatasetSource over public-domain U.S.
// government filings. `findCompany` resolves a name to its CIK; `findPeople`
// returns the company's INSIDERS (officers/directors) parsed from recent Form
// 3/4/5 ownership filings. SCOPE: U.S. PUBLIC companies only, and insiders are
// C-suite/board — not necessarily the partnership contact. Authoritative for
// what it covers; pair with discover's LLM/web path for private companies + the
// long tail. Requires a fair-access User-Agent (set `userAgent`).
export const secEdgarSource = (options: SecEdgarOptions = {}): DatasetSource => {
  const doFetch = options.fetch ?? fetch;
  const userAgent = options.userAgent ?? DEFAULT_UA;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxFilings = options.maxFilings ?? DEFAULT_MAX_FILINGS;

  let tickersCache: TickerRow[] | null = null;

  // null only when SEC says there's nothing there; a failure throws.
  const getJson = async (url: string): Promise<unknown> => {
    const response = await request(doFetch, url, {
      headers: { Accept: "application/json", "User-Agent": userAgent },
      signal: AbortSignal.timeout(timeoutMs),
    });

    return response ? readJson(response) : null;
  };

  const getText = async (url: string) => {
    const response = await request(doFetch, url, {
      headers: { "User-Agent": userAgent },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response) return null;
    try {
      return await response.text();
    } catch (error) {
      throw new DatasetSourceError(
        "unreachable",
        "stopped answering mid-response",
        response.status,
        { cause: error },
      );
    }
  };

  const loadTickers = async () => {
    if (tickersCache) return tickersCache;
    const data = await getJson(TICKERS_URL);
    if (!isRecord(data)) return null;
    tickersCache = Object.values(data).flatMap((row) => {
      if (!isRecord(row)) return [];
      const cik = asNumber(row["cik_str"]);
      const title = asString(row["title"]);

      return cik !== undefined && title ? [{ cik, title }] : [];
    });

    return tickersCache;
  };

  const resolveCompany = async (name: string | undefined) => {
    const target = normalizeCompany(name?.trim() ?? "");
    if (!target) return null;
    const rows = await loadTickers();
    if (!rows) return null;
    const targetTokens = tokensOf(target);
    let partial: TickerRow | null = null;
    for (const row of rows) {
      const normTitle = normalizeCompany(row.title);
      if (normTitle === target) return row;
      if (partial) continue;
      const titleTokens = tokensOf(normTitle);
      if (
        isTokenPrefix(targetTokens, titleTokens) ||
        isTokenPrefix(titleTokens, targetTokens)
      ) {
        partial = row;
      }
    }

    return partial;
  };

  const parseFiling = async (
    cik: number,
    accession: string,
    primaryDocument: string,
    company: string,
  ): Promise<NormalizedPerson | null> => {
    const accNoDash = accession.replace(/-/g, "");
    const rawDoc = primaryDocument.split("/").pop() ?? primaryDocument;
    const xml = await getText(`${ARCHIVES_BASE}/${cik}/${accNoDash}/${rawDoc}`);
    if (!xml) return null;
    const ownerName = tagValue(xml, "rptOwnerName");
    if (!ownerName) return null;
    const title =
      tagValue(xml, "officerTitle") ??
      (isTrue(tagValue(xml, "isOfficer")) ? "Officer" : undefined) ??
      (isTrue(tagValue(xml, "isDirector")) ? "Director" : undefined);

    return {
      company,
      confidence: INSIDER_CONFIDENCE,
      fullName: reformatOwnerName(ownerName),
      source: "sec-edgar",
      title,
    };
  };

  const findCompany: NonNullable<DatasetSource["findCompany"]> = async ({
    name,
  }) => {
    const row = await resolveCompany(name);
    if (!row) return null;

    // No country: the ticker index carries none, and a US-SEC registrant can be
    // foreign (e.g. Shopify is Canadian). The CIK is the real value.
    return {
      name: row.title,
      registryId: `CIK${String(row.cik).padStart(CIK_PAD, "0")}`,
      source: "sec-edgar",
    };
  };

  const findPeople: NonNullable<DatasetSource["findPeople"]> = async (query) => {
    if (query.limit !== undefined && query.limit <= 0) return [];
    const row = await resolveCompany(query.company);
    if (!row) return [];
    const cikPadded = String(row.cik).padStart(CIK_PAD, "0");
    const submissions = await getJson(`${SUBMISSIONS_BASE}/CIK${cikPadded}.json`);
    const filings = isRecord(submissions) ? submissions["filings"] : null;
    const recent = isRecord(filings) ? filings["recent"] : null;
    if (!isRecord(recent)) return [];
    const forms = filingColumn(recent["form"]);
    const accessions = filingColumn(recent["accessionNumber"]);
    const docs = filingColumn(recent["primaryDocument"]);

    const targets: { accession: string; doc: string }[] = [];
    for (let index = 0; index < forms.length; index += 1) {
      if (targets.length >= maxFilings) break;
      const accession = asString(accessions[index]);
      const doc = asString(docs[index]);
      if (OWNERSHIP_FORMS.has(asString(forms[index]) ?? "") && accession && doc) {
        targets.push({ accession, doc });
      }
    }

    const parsed = await Promise.all(
      targets.map((target) =>
        parseFiling(row.cik, target.accession, target.doc, row.title),
      ),
    );

    const seen = new Set<string>();
    const deduped = parsed.filter((person): person is NormalizedPerson => {
      if (!person) return false;
      const key = person.fullName.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);

      return true;
    });

    return deduped.slice(0, query.limit);
  };

  return { findCompany, findPeople, name: "sec-edgar" };
};
