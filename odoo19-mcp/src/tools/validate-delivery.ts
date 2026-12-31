// Validates one outgoing delivery, only when everything ordered is reserved.
import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import { assertWriteEnabled, reply } from "../guard.js";

export const validateDeliveryTool = {
  name: "validate_delivery",
  description:
    "Validate (ship) one outgoing delivery whose quantities are all reserved. Partial deliveries are refused. Preview only unless confirm=true. Set confirm=true only after the user approved the preview. Validation moves stock and cannot be undone.",
  inputSchema: {
    delivery: z
      .string()
      .describe("Delivery number (e.g. 'WH/OUT/00054') or sales order number"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): preview, nothing is written"),
  },
};

type Picking = { id: number; name: string; state: string; move_ids: number[] };
type Move = { product_uom_qty: number; quantity: number };

export async function handleValidateDelivery(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  const ref = String(args.delivery).trim();
  const fields = [
    "name",
    "origin",
    "partner_id",
    "scheduled_date",
    "state",
    "move_ids",
  ];
  const found = (await client.searchRead(
    "stock.picking",
    [
      ["picking_type_code", "=", "outgoing"],
      ["state", "not in", ["done", "cancel"]],
      "|",
      ["name", "=", ref],
      ["origin", "=", ref],
    ],
    fields,
  )) as Picking[];
  if (found.length !== 1) {
    throw new Error(
      found.length
        ? `Several open deliveries for ${ref}: ${found.map((p) => p.name).join(", ")}`
        : `No open delivery found for ${ref}.`,
    );
  }
  const picking = found[0];

  const moves = (await client.read("stock.move", picking.move_ids, [
    "product_id",
    "product_uom_qty",
    "quantity",
  ])) as Move[];
  if (
    picking.state !== "assigned" ||
    moves.some((m) => m.quantity !== m.product_uom_qty)
  ) {
    throw new Error(
      `${picking.name} is not fully reserved (state '${picking.state}'): check stock in Odoo.`,
    );
  }
  const lines = await client.searchRead(
    "stock.move.line",
    [["picking_id", "=", picking.id]],
    ["product_id", "lot_id", "quantity"],
  );

  if (args.confirm !== true) {
    return reply({ preview: true, written: false, delivery: picking, lines });
  }
  assertWriteEnabled();
  // JSON-RPC: button_validate may return None, which XML-RPC cannot encode.
  const result = await client.jsonExecute("stock.picking", "button_validate", [
    [picking.id],
  ]);
  const [after] = (await client.read(
    "stock.picking",
    [picking.id],
    ["name", "state", "date_done"],
  )) as Picking[];
  const done = after.state === "done";
  return reply(
    {
      written: done,
      delivery: after,
      ...(done
        ? {}
        : { error: "Odoo asked for a manual step.", action: result }),
    },
    !done,
  );
}
