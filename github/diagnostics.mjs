// Never call GitHub or report query values or credentials.
const targets = [
  {
    from: "@absolutejs/dataset-github",
    name: "githubSource",
    methods: ["findCompany", "findPeople"],
  },
];
const text = (v) => typeof v === "string" && v.trim().length > 0;
function inspectDatasetGithub(r, { absent, unknown }) {
  const { call, get, errors, pending, warnings, prod } = r;
  if (call.method) {
    if (!r.object("$self")) return;
    const people = call.method === "findPeople";
    const key = people ? "company" : "name";
    if (get(key) === absent && get("domain") === absent)
      errors.add("Supply " + key + " or domain for GitHub organization lookup");
    r.optionalText(key);
    r.optionalText("domain");
    if (get(people ? "name" : "company") !== absent)
      warnings.add("Use " + key + " for this lookup");
    if (text(get("domain"))) {
      const host = get("domain")
        .trim()
        .replace(/^https?:\/\//i, "")
        .split("/")[0];
      if (!host || /[\s@?#]/.test(host))
        errors.add(
          "Supply a hostname or site URL without credentials for domain",
        );
      else if (/\.(co|com|org|net)\.[a-z]{2}$/i.test(host))
        warnings.add(
          "Verify the organization manually for a multipart domain suffix",
        );
    }
    if (people) {
      r.limit("limit", 0);
      if (get("roleIntent") !== absent)
        warnings.add(
          "This source uses its own role filter and ignores roleIntent",
        );
      const cap = call.receiverLiteral("maxMembers");
      if (
        typeof get("limit") === "number" &&
        (cap === absent || typeof cap === "number") &&
        get("limit") > (cap === absent ? 15 : cap)
      )
        warnings.add(
          "The requested limit exceeds the single public member page requested by maxMembers",
        );
    }
    return;
  }
  if (get("$self") !== absent && !r.object("$self")) return;
  for (const k of ["token", "userAgent"]) {
    const v = get(k);
    if (v === absent) continue;
    if (r.structured(k) || (v !== unknown && (!text(v) || /[\r\n]/.test(v))))
      errors.add("Use a nonblank single line for " + k);
    else if (v === unknown) pending.add(k);
  }
  if (prod && text(get("token")))
    warnings.add("Load the GitHub token from server configuration");
  r.callback("fetch", true);
  r.limit("timeoutMs");
  r.limit("maxMembers");
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "dataset-github diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectDatasetGithub);
  },
};
