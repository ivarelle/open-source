// End-to-end test of the 17 tools through the MCP protocol.
// It WRITES and POSTS entries: run it on a DISPOSABLE Odoo 19 database only (ODOO_TEST=1),
// with sale_management, stock and accounting installed.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { OdooClient } from "../dist/client.js";

if (process.env.ODOO_TEST !== "1") {
  console.log("Skipped: set ODOO_TEST=1 and point to a disposable database.");
  process.exit(0);
}

const used = new Set();
async function connect(extra) {
  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
      env: { ...process.env, ...extra },
    }),
  );
  return client;
}

const writer = await connect({
  ODOO_ALLOW_WRITE: "true",
  ODOO_WRITE_MODELS:
    "res.partner,product.product,sale.order,account.move",
});
const reader = await connect({ ODOO_ALLOW_WRITE: "false" });

async function raw(client, name, args) {
  const r = await client.callTool({ name, arguments: args });
  used.add(name);
  return { error: !!r.isError, text: r.content[0].text };
}
async function call(name, args = {}, client = writer) {
  const r = await raw(client, name, args);
  assert.ok(!r.error, `${name}: ${r.text}`);
  return JSON.parse(r.text);
}
async function refused(name, args, pattern, client = writer) {
  const r = await raw(client, name, args);
  assert.ok(r.error, `${name} should have been refused: ${r.text}`);
  assert.match(r.text, pattern);
}
const rows = async (model, domain, fields) =>
  (
    await call("search_records", {
      model,
      domain: JSON.stringify(domain),
      fields,
      limit: 100,
    })
  ).records;
const count = async (model) => (await call("count_records", { model })).count;
const ids = (created) => created.id ?? created.ids?.[0];
const make = async (model, values) =>
  ids(
    await call("create_record", {
      model,
      values: JSON.stringify(values),
      confirm: true,
    }),
  );

const step = (text) => console.log("ok  " + text);
const stamp = Date.now().toString().slice(-6);
const today = new Date().toISOString().slice(0, 10);

assert.equal((await writer.listTools()).tools.length, 17);
await call("whoami");
// ir.model is reserved to administrators in Odoo: a limited user gets a refusal, which is expected.
const models = await raw(writer, "list_models", { filter: "sale" });
assert.ok(!models.error || /ir\.model/.test(models.text), models.text);
await call("get_fields", { model: "res.partner", filter: "vat" });
step("discovery");

// Guardrails
const partners = await count("res.partner");
await call("create_record", {
  model: "res.partner",
  values: '{"name":"Preview only"}',
});
assert.equal(await count("res.partner"), partners);
await refused(
  "create_record",
  { model: "res.partner", values: '{"name":"X"}', confirm: true },
  /disabled/i,
  reader,
);
await refused(
  "create_record",
  { model: "res.users", values: '{"name":"X"}', confirm: true },
  /not allowed/i,
);
await refused(
  "create_record",
  { model: "account.move", values: '{"state":"posted"}', confirm: true },
  /cannot be written/i,
);
step("preview, write switch, model and field locks");

// CSV import
const csv = join(mkdtempSync(join(tmpdir(), "odoo19-mcp-")), "contacts.csv");
writeFileSync(csv, `name,city\nImport Test ${stamp},Lyon\n`, "utf8");
assert.equal(
  (await call("import_file", { model: "res.partner", path: csv })).written,
  false,
);
assert.equal(await count("res.partner"), partners);
assert.equal(
  (
    await call("import_file", {
      model: "res.partner",
      path: csv,
      confirm: true,
    })
  ).written,
  true,
);
assert.equal(await count("res.partner"), partners + 1);
step("CSV import: dry run then import");

const partner = await make("res.partner", { name: `Customer ${stamp}` });
await call("update_record", {
  model: "res.partner",
  ids: String(partner),
  values: '{"city":"Nantes"}',
  confirm: true,
});
assert.equal(
  (
    await call("read_record", {
      model: "res.partner",
      ids: String(partner),
      fields: "city",
    })
  ).records[0].city,
  "Nantes",
);
await call("name_search", { model: "res.partner", name: `Customer ${stamp}` });
await call("search_grouped", {
  model: "res.partner",
  fields: "city",
  groupby: "city",
});
const product = await make("product.product", {
  name: `Product ${stamp}`,
  type: "consu",
  list_price: 100,
  invoice_policy: "order",
});
step("create, read, update, search");

async function order(quantity) {
  const id = await make("sale.order", {
    partner_id: partner,
    order_line: [[0, 0, { product_id: product, product_uom_qty: quantity }]],
  });
  return (await rows("sale.order", [["id", "=", id]], "name,state"))[0];
}
async function invoice(so) {
  assert.equal(
    (await call("confirm_order", { ids: String(so.id) })).written,
    false,
  );
  assert.equal(
    (await call("confirm_order", { ids: String(so.id), confirm: true }))
      .orders[0].state,
    "sale",
  );
  assert.equal(
    (await call("invoice_order", { order: so.name })).written,
    false,
  );
  const draft = (await call("invoice_order", { order: so.name, confirm: true }))
    .invoices[0];
  assert.equal(draft.state, "draft");
  assert.equal(
    (await call("post_invoices", { ids: String(draft.id) })).written,
    false,
  );
  assert.equal(
    (await rows("account.move", [["id", "=", draft.id]], "state"))[0].state,
    "draft",
  );
  const posted = await call("post_invoices", {
    ids: String(draft.id),
    confirm: true,
  });
  await refused(
    "post_invoices",
    { ids: String(draft.id), confirm: true },
    /only draft/i,
  );
  return posted.invoices[0];
}

const first = await order(2);
const firstInvoice = await invoice(first);
assert.equal(firstInvoice.state, "posted");
step("confirm order, draft invoice, post");

assert.equal(
  (await call("validate_delivery", { delivery: first.name })).written,
  false,
);
assert.equal(
  (await call("validate_delivery", { delivery: first.name, confirm: true }))
    .delivery.state,
  "done",
);
step("delivery: preview then validate");

const [bank] = await rows("account.journal", [["type", "=", "bank"]], "code");
const receipt = { invoice: firstInvoice.name, journal: bank.code, date: today };
assert.equal((await call("register_payment", receipt)).written, false);
await refused(
  "register_payment",
  { ...receipt, amount: firstInvoice.amount_total + 1, confirm: true },
  /is due/i,
);
const paid = await call("register_payment", { ...receipt, confirm: true });
assert.equal(paid.invoice.amount_residual, 0);
step(`payment registered (${paid.invoice.payment_state})`);

const secondInvoice = await invoice(await order(3));
// A bank line booked on the customer account but not yet matched to its invoice.
const [account] = await rows("account.account", [["account_type", "=", "asset_receivable"], ["code", "=like", "411%"]], "code");
const [receivable] = account ? [account] : await rows("account.account", [["account_type", "=", "asset_receivable"]], "code");
// Seeded directly: counterpart_account_id is a create-only value the create_record tool does not expose.
const odoo = new OdooClient({ url: process.env.ODOO_URL, db: process.env.ODOO_DB, user: process.env.ODOO_LOGIN, apiKey: process.env.ODOO_API_KEY });
await odoo.connect();
await odoo.create("account.bank.statement.line", {
  journal_id: bank.id, date: today, payment_ref: "transfer", partner_id: partner,
  amount: secondInvoice.amount_total, counterpart_account_id: receivable.id,
});
const preview = await call("reconcile_payments", { side: "customer", partner_id: partner });
assert.equal(preview.written, false);
assert.equal(preview.matched, 1);
assert.equal((await call("reconcile_payments", { side: "customer", partner_id: partner, confirm: true })).reconciled, 1);
assert.equal((await rows("account.move", [["id", "=", secondInvoice.id]], "amount_residual"))[0].amount_residual, 0);
await call("reconcile_payments", { side: "supplier" });
step("reconciliation");

assert.equal(used.size, 17, "tools not exercised");
console.log("All 17 tools passed.");
await writer.close();
await reader.close();
