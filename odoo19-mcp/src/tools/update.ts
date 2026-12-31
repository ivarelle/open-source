import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import {
  assertWritableModel,
  assertSafeValues,
  assertWriteEnabled,
  reply,
} from "../guard.js";

export const updateRecordTool = {
  name: "update_record",
  description:
    "Update existing records (max 100). Preview with before/after unless confirm=true. Set confirm=true only after the user approved the preview. Only draft invoices can be updated.",
  inputSchema: {
    model: z.string().describe("Odoo model name (e.g., 'res.partner')"),
    ids: z.string().describe('Comma-separated record IDs (e.g., "1,2,3")'),
    values: z.string().describe("JSON object with the new field values"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): preview, nothing is written"),
  },
};

export async function handleUpdateRecord(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  const model = args.model as string;
  assertWritableModel(model);

  const ids = (args.ids as string).split(",").map((id) => Number(id.trim()));
  if (ids.length > 100 || ids.some((n) => !Number.isInteger(n) || n <= 0)) {
    throw new Error("Provide 1 to 100 positive integer IDs.");
  }
  const values = JSON.parse(args.values as string) as Record<string, unknown>;
  assertSafeValues(model, values, true);

  const isMove = model === "account.move";
  const before = (await client.read(model, ids, [
    ...Object.keys(values),
    ...(isMove ? ["state"] : []),
  ])) as Record<string, unknown>[];
  if (before.length !== ids.length)
    throw new Error("Some records do not exist.");
  if (isMove && before.some((r) => r.state !== "draft")) {
    throw new Error("Only draft entries can be updated.");
  }

  if (args.confirm !== true) {
    return reply({
      preview: true,
      written: false,
      model,
      before,
      new_values: values,
    });
  }
  assertWriteEnabled();
  await client.update(model, ids, values);
  return reply({ written: true, model, ids });
}
