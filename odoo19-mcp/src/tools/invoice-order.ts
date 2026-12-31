// Creates the draft invoice of a delivered sales order. Posting stays a human action.
import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import { assertWritableModel, assertWriteEnabled, reply } from "../guard.js";

export const invoiceOrderTool = {
  name: "invoice_order",
  description:
    "Create the DRAFT invoice of one confirmed sales order, for what is left to invoice. Never posts it. Preview only unless confirm=true. Set confirm=true only after the user approved the preview.",
  inputSchema: {
    order: z.string().describe("Sales order number (e.g. 'S00012')"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): preview, nothing is written"),
  },
};

type Order = {
  id: number;
  name: string;
  state: string;
  invoice_status: string;
  invoice_ids: number[];
};

export async function handleInvoiceOrder(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  assertWritableModel("account.move");

  const name = String(args.order).trim();
  const fields = [
    "name",
    "partner_id",
    "amount_total",
    "state",
    "invoice_status",
    "invoice_ids",
  ];
  const read = async () =>
    (await client.searchRead(
      "sale.order",
      [["name", "=", name]],
      fields,
    )) as Order[];
  const found = await read();
  if (found.length !== 1) throw new Error(`Sales order ${name} not found.`);
  const order = found[0];
  if (order.state !== "sale" || order.invoice_status !== "to invoice") {
    throw new Error(
      `${name} has nothing to invoice (state '${order.state}', invoice status '${order.invoice_status}').`,
    );
  }
  const lines = await client.searchRead(
    "sale.order.line",
    [
      ["order_id", "=", order.id],
      ["qty_to_invoice", "!=", 0],
    ],
    ["product_id", "qty_to_invoice", "price_unit", "tax_ids"],
  );

  if (args.confirm !== true) {
    return reply({ preview: true, written: false, order, lines });
  }
  assertWriteEnabled();
  // Odoo's own "Create invoice" wizard: the underlying method is private.
  const wizard = await client.create("sale.advance.payment.inv", {
    advance_payment_method: "delivered",
    sale_order_ids: [[6, 0, [order.id]]],
  });
  await client.jsonExecute(
    "sale.advance.payment.inv",
    "create_invoices",
    [[wizard]],
    { context: { active_model: "sale.order", active_ids: [order.id] } },
  );
  const [after] = await read();
  const created = after.invoice_ids.filter(
    (id) => !order.invoice_ids.includes(id),
  );
  if (!created.length) throw new Error("Odoo created no invoice.");
  return reply({
    written: true,
    order: name,
    invoices: await client.read("account.move", created, [
      "state",
      "partner_id",
      "amount_untaxed",
      "amount_total",
      "invoice_origin",
    ]),
  });
}
