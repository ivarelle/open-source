import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import {
  assertWritableModel,
  assertSafeValues,
  assertWriteEnabled,
  reply,
} from "../guard.js";

export const createRecordTool = {
  name: "create_record",
  description:
    "Create one or more records (max 100). Preview only unless confirm=true. Set confirm=true only after the user approved the preview. Invoices are created as drafts. For files, use import_file.",
  inputSchema: {
    model: z.string().describe("Odoo model name (e.g., 'res.partner')"),
    values: z
      .string()
      .describe("JSON object, or JSON array of objects for a batch"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): preview, nothing is written"),
  },
};

const MAX_BATCH_SIZE = 100;

export async function handleCreateRecord(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  const model = args.model as string;
  assertWritableModel(model);

  const parsed = JSON.parse(args.values as string);
  const list = (Array.isArray(parsed) ? parsed : [parsed]) as Record<
    string,
    unknown
  >[];
  if (list.length === 0 || list.length > MAX_BATCH_SIZE) {
    throw new Error(
      `Provide between 1 and ${MAX_BATCH_SIZE} records (got ${list.length}).`,
    );
  }

  const fields = (await client.getFields(model, ["type"])) as Record<
    string,
    unknown
  >;
  for (const values of list) {
    assertSafeValues(model, values, false);
    const unknown = Object.keys(values).filter((f) => !(f in fields));
    if (unknown.length)
      throw new Error(`Unknown field(s) on ${model}: ${unknown.join(", ")}`);
  }

  if (args.confirm !== true) {
    return reply({
      preview: true,
      written: false,
      model,
      count: list.length,
      records: list,
    });
  }
  assertWriteEnabled();
  const ids = await client.createBatch(model, list);
  return reply({ written: true, model, count: ids.length, ids });
}
