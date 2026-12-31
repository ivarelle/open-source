// Confirms quotations into sales orders: the only workflow action exposed.
import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import { assertWritableModel, assertWriteEnabled, reply } from "../guard.js";

export const confirmOrderTool = {
  name: "confirm_order",
  description:
    "Confirm quotations (sale.order in draft or sent state) into sales orders (max 100). Preview only unless confirm=true. Set confirm=true only after the user approved the preview. Confirming sets the order date to now and may create deliveries.",
  inputSchema: {
    ids: z.string().describe("Comma-separated sale.order IDs (e.g. '12,13')"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): preview, nothing is written"),
  },
};

const MAX_BATCH_SIZE = 100;
const FIELDS = ["name", "partner_id", "amount_total", "date_order", "state"];

export async function handleConfirmOrder(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  assertWritableModel("sale.order");

  const ids = [...new Set(String(args.ids).split(",").map(Number))];
  if (ids.some((id) => !Number.isInteger(id) || id <= 0))
    throw new Error("ids must be positive integers.");
  if (ids.length > MAX_BATCH_SIZE)
    throw new Error(`At most ${MAX_BATCH_SIZE} orders (got ${ids.length}).`);

  const orders = (await client.searchRead(
    "sale.order",
    [["id", "in", ids]],
    FIELDS,
  )) as { id: number; name: string; state: string }[];
  const missing = ids.filter((id) => !orders.some((o) => o.id === id));
  if (missing.length)
    throw new Error(`Order(s) not found: ${missing.join(", ")}`);
  const wrong = orders.filter((o) => !["draft", "sent"].includes(o.state));
  if (wrong.length)
    throw new Error(
      `Only quotations can be confirmed: ${wrong.map((o) => `${o.name} is '${o.state}'`).join(", ")}`,
    );

  if (args.confirm !== true) {
    return reply({ preview: true, written: false, orders });
  }
  assertWriteEnabled();
  await client.executeMethod("sale.order", "action_confirm", ids);
  return reply({
    written: true,
    orders: await client.searchRead("sale.order", [["id", "in", ids]], FIELDS),
  });
}
