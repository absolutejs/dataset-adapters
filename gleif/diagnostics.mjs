// Do not open a caller's snapshot or send company names to the registry.
const from = "@absolutejs/dataset-gleif";
const targets = [
  { from, name: "gleifSource", methods: ["findCompany", "findPeople"] },
  { from, name: "normalizeCompanyName" },
];
function inspectDatasetGleif(r, { absent, unknown }) {
  const { call, get, prod, warnings, errors, pending } = r;
  if (call.method === "findPeople") {
    errors.add(
      "GLEIF only implements findCompany. Select a people source for findPeople",
    );
    return;
  }
  if (call.name === "normalizeCompanyName" || call.method === "findCompany") {
    const input = call.method ? get("name") : call.argumentLiteral(0);
    if (input === unknown) pending.add("company name");
    else if (typeof input !== "string" || !input.trim())
      errors.add(
        "Supply the legal company name. A domain alone cannot resolve a GLEIF record",
      );
    else if (
      !input
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^\p{L}\p{N} ]/gu, " ")
        .replace(
          /\b(inc|incorporated|corp|corporation|llc|llp|lp|ltd|limited|co|company|gmbh|ag|sa|bv|nv|plc|holding|holdings|group|the)\b/g,
          " ",
        )
        .trim()
    )
      warnings.add("This name normalizes to an empty snapshot key");
    return;
  }
  if (get("$self") !== absent && !r.object("$self")) return;
  r.callback("fetch", true);
  r.limit("timeoutMs");
  const active = get("activeOnly");
  if (r.structured("activeOnly")) errors.add("Supply a boolean for activeOnly");
  else if (active === unknown) pending.add("activeOnly");
  else if (active !== absent && typeof active !== "boolean")
    errors.add("Supply a boolean for activeOnly");
  else if (prod && active === false)
    warnings.add("Confirm that inactive legal entities are acceptable");
  const path = get("snapshotPath");
  r.optionalText("snapshotPath");
  if (typeof path === "string") {
    if (/^https?:\/\//i.test(path) || path.includes("\0"))
      errors.add("Set snapshotPath to a local SQLite file");
    else if (prod && get("fetch") === absent)
      warnings.add(
        "A missing or unreadable snapshot can send a live registry query. Provide a fetch policy if offline use is required",
      );
  }
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "dataset-gleif diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectDatasetGleif);
  },
};
