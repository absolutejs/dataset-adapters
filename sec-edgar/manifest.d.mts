export declare const manifest: {
  contract: 2;
  identity: {
    name: "@absolutejs/dataset-sec-edgar";
    category: string;
    tagline: string;
    description: string;
    docsUrl: string;
  };
  discovery: { intents: string[]; keywords: string[] };
  integration: { mode: "adapter" };
  settings: { type: "object"; properties: Record<string, never> };
  wiring: [];
  requires: { peers: { name: string; range: string }[] };
  implements: {
    title: string;
    contract: "discover/dataset-source";
    factory: string;
    from: string;
    wiring: { code: string; imports: { from: string; names: string[] }[] };
  }[];
};
