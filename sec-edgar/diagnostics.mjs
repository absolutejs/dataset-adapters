// Check visible queries without downloading tickers or filing documents.
const targets = [
  {
    from: "@absolutejs/dataset-sec-edgar",
    name: "secEdgarSource",
    methods: ["findCompany", "findPeople"],
  },
];
function inspectDatasetSecEdgar(r, { absent, unknown }) {
  const { call, get, errors, pending, warnings, prod } = r;
  if (call.method) {
    if (!r.object("$self")) return;
    const people = call.method === "findPeople";
    const key = people ? "company" : "name";
    r.text(key);
    const name = get(key);
    if (
      typeof name === "string" &&
      !name
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, " ")
        .replace(
          /\b(inc|corp|corporation|llc|ltd|co|company|holdings|group|plc|the)\b/g,
          " ",
        )
        .trim()
    )
      errors.add("Use a company name with a searchable ticker index term");
    if (get("domain") !== absent)
      warnings.add("EDGAR resolves ticker names only and ignores domain");
    if (people) {
      r.limit("limit", 0);
      if (get("roleIntent") !== absent)
        warnings.add("Ownership filings do not filter by roleIntent");
      const max = call.receiverLiteral("maxFilings");
      if (
        typeof get("limit") === "number" &&
        (max === absent || typeof max === "number") &&
        get("limit") > (max === absent ? 8 : max)
      )
        warnings.add(
          "Each filing yields at most one person. Review limit and maxFilings",
        );
    }
    return;
  }
  if (get("$self") !== absent && !r.object("$self")) return;
  r.callback("fetch", true);
  r.limit("timeoutMs");
  r.limit("maxFilings");
  const agent = get("userAgent");
  if (agent === unknown) pending.add("userAgent");
  else if (
    agent !== absent &&
    (typeof agent !== "string" || !agent.trim() || /[\r\n]/.test(agent))
  )
    errors.add("Use a nonblank single line for userAgent");
  if (r.structured("userAgent")) errors.add("Use text for userAgent");
  if (prod && agent === absent)
    warnings.add("Identify your application and contact in userAgent");
  if (prod && typeof get("maxFilings") === "number" && get("maxFilings") > 8)
    warnings.add(
      "Filing downloads run concurrently. Review the request budget before raising maxFilings",
    );
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "dataset-sec-edgar diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectDatasetSecEdgar);
  },
};
