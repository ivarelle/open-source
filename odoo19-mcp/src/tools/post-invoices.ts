// Posts draft customer invoices. Irreversible on hashed journals.
import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import { assertWritableModel, assertWriteEnabled, reply } from "../guard.js";

export const postInvoicesTool = {
  name: "post_invoices",
  description:
    "Confirm (post) draft customer invoices (max 50). IRREVERSIBLE: a posted invoice can only be reversed by a credit note. Preview only unless confirm=true. Set confirm=true only when the user explicitly asked to post these invoices.",
  inputSchema: {
    ids: z.string().describe("Comma-separated account.move IDs (e.g. '12,13')"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): preview, nothing is written"),
  },
};

const MAX_BATCH_SIZE = 50;
const FIELDS = [
  "name",
  "partner_id",
  "invoice_date",
  "amount_untaxed",
  "amount_tax",
  "amount_total",
  "move_type",
  "state",
];

export async function handlePostInvoices(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  assertWritableModel("account.move");

  const ids = [...new Set(String(args.ids).split(",").map(Number))];
  if (ids.some((id) => !Number.isInteger(id) || id <= 0))
    throw new Error("ids must be positive integers.");
  if (ids.length > MAX_BATCH_SIZE)
    throw new Error(`At most ${MAX_BATCH_SIZE} invoices (got ${ids.length}).`);

  const read = async () =>
    (await client.searchRead("account.move", [["id", "in", ids]], FIELDS)) as {
      id: number;
      state: string;
      move_type: string;
    }[];
  const invoices = await read();
  const missing = ids.filter((id) => !invoices.some((m) => m.id === id));
  if (missing.length)
    throw new Error(`Invoice(s) not found: ${missing.join(", ")}`);
  const wrong = invoices.filter(
    (m) => m.state !== "draft" || m.move_type !== "out_invoice",
  );
  if (wrong.length)
    throw new Error(
      `Only draft customer invoices can be posted (refused: ${wrong.map((m) => m.id).join(", ")}).`,
    );

  if (args.confirm !== true) {
    return reply({ preview: true, written: false, invoices });
  }
  assertWriteEnabled();
  await client.jsonExecute("account.move", "action_post", [ids]);
  const after = await read();
  const done = after.every((m) => m.state === "posted");
  return reply({ written: done, invoices: after }, !done);
}
