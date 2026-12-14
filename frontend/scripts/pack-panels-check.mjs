#!/usr/bin/env node
/** Regression checks for src/lib/packPanels.ts: what a country pack's settings
 *  page sends on save (only changes, passwords apart, never an empty one), the
 *  required values and the CSV of a report. */
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const filename = new URL("../src/lib/packPanels.ts", import.meta.url);
const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const lib = {};
new Function("exports", code)(lib);
const {
  emptyDraft,
  changedKeys,
  buildSave,
  missingRequired,
  blankRow,
  resultTable,
  isConfigured,
  normalize,
} = lib;

const field = (key, type, value, extra = {}) => ({
  key,
  label: key.toUpperCase(),
  type,
  value,
  hint: "",
  options: [],
  required: false,
  read_only: false,
  unit: "",
  ...extra,
});
const columns = [
  { key: "codice", label: "Code", type: "text", options: [], required: true },
  {
    key: "importo",
    label: "Amount",
    type: "number",
    options: [],
    required: false,
  },
];
const panel = {
  id: "p",
  title: "P",
  description: "",
  status: { level: "ok", messages: [] },
  sections: [
    {
      title: "S",
      description: "",
      fields: [
        field("comune", "text", "409099999", { required: true }),
        field("max_notti", "number", 6),
        field("ha_abb", "check", 0),
        field("fonte", "text", "Unicom", { read_only: true }),
        field(
          "hotel_password",
          "password",
          { configured: true },
          { required: true }
        ),
        field(
          "channel_password",
          "password",
          { configured: false },
          { required: true }
        ),
      ],
    },
  ],
  tables: [
    {
      key: "tariffe",
      label: "Tariffs",
      hint: "",
      columns,
      rows: [{ codice: "A", importo: 2 }],
    },
  ],
  actions: [],
  result: null,
};

// nothing typed: nothing to save
let d = emptyDraft();
assert.deepEqual(changedKeys(panel, d), []);
assert.deepEqual(buildSave(panel, d), {
  payload: { fields: {}, tables: {} },
  secret: {},
});

// a number typed as text that equals the stored one is no change; a real change is sent as a number
d.fields.max_notti = "6";
assert.deepEqual(changedKeys(panel, d), []);
d.fields.max_notti = "7";
d.fields.ha_abb = true;
assert.deepEqual(buildSave(panel, d).payload.fields, {
  max_notti: 7,
  ha_abb: 1,
});
d.fields.max_notti = "";
assert.equal(
  buildSave(panel, d).payload.fields.max_notti,
  null,
  "a blank number is null"
);

// a read-only field is never sent, even if a draft holds it
d = emptyDraft();
d.fields.fonte = "Manuale";
assert.deepEqual(changedKeys(panel, d), []);

// passwords: only a typed one, and only in `secret`
d = emptyDraft();
d.secrets.hotel_password = "";
assert.deepEqual(buildSave(panel, d), {
  payload: { fields: {}, tables: {} },
  secret: {},
});
d.secrets.hotel_password = "n3w";
const save = buildSave(panel, d);
assert.deepEqual(save.secret, { hotel_password: "n3w" });
assert.ok(
  !JSON.stringify(save.payload).includes("n3w"),
  "a password never travels in the payload"
);

// tables: unchanged rows are not sent; edited rows are normalised to their columns
d = emptyDraft();
d.tables.tariffe = [{ codice: "A", importo: "2" }];
assert.deepEqual(changedKeys(panel, d), []);
d.tables.tariffe = [
  { codice: "A", importo: "2.5", junk: "x" },
  blankRow(columns),
];
assert.deepEqual(buildSave(panel, d).payload.tables.tariffe, [
  { codice: "A", importo: 2.5 },
  { codice: "", importo: null },
]);

// required: an empty field, a password never set, a table cell left blank
d = emptyDraft();
d.fields.comune = " ";
assert.deepEqual(missingRequired(panel, d), ["COMUNE", "CHANNEL_PASSWORD"]);
d.secrets.channel_password = "x";
d.tables.tariffe = [{ codice: "", importo: 1 }];
assert.deepEqual(missingRequired(panel, d), ["COMUNE", "Tariffs: Code"]);

assert.equal(isConfigured({ configured: true }), true);
assert.equal(isConfigured({ configured: false }), false);
assert.equal(
  isConfigured("secret"),
  false,
  "a raw value is never read as configured"
);
assert.equal(normalize("check", "1"), 1);
assert.equal(normalize("text", null), "");

// a report's CSV: the shown rows and the totals row last
const result = {
  columns: [
    { key: "data", label: "Date", type: "text", options: [], required: false },
    {
      key: "importo",
      label: "Amount",
      type: "text",
      options: [],
      required: false,
    },
  ],
  rows: [
    { data: "2026-12-01", importo: "4.00" },
    { data: "2026-12-02", importo: null },
  ],
  totals: { data: "Total", importo: "4.00" },
  filename: "x",
};
assert.deepEqual(resultTable(result), {
  header: ["Date", "Amount"],
  rows: [
    ["2026-12-01", "4.00"],
    ["2026-12-02", ""],
    ["Total", "4.00"],
  ],
});

console.log("pack panels check passed");
