// CSV import through Odoo's own import wizard (base_import), dry run included.
import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import {
  assertWritableModel,
  assertAllowedFields,
  assertWriteEnabled,
  writeEnabled,
  reply,
} from "../guard.js";

export const importFileTool = {
  name: "import_file",
  description:
    "Import a CSV file into an Odoo model using Odoo's native import. Dry run unless confirm=true: Odoo validates every row and writes nothing. Set confirm=true only after the user approved the dry run. An 'id' column (external ID) updates existing records instead of duplicating them.",
  inputSchema: {
    model: z.string().describe("Odoo model name (e.g., 'res.partner')"),
    path: z
      .string()
      .describe("Absolute path of the .csv file. First row = headers"),
    fields: z
      .string()
      .optional()
      .describe(
        "Comma-separated Odoo field for each column, in order (e.g. 'id,name,city,country_id'). Default: the headers",
      ),
    separator: z
      .string()
      .optional()
      .describe("CSV separator. Default: ';' if the header has one, else ','"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): dry run, nothing is written"),
  },
};

const MAX_SIZE = 10 * 1024 * 1024;

export async function handleImportFile(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  const model = args.model as string;
  assertWritableModel(model);

  const path = args.path as string;
  if (extname(path).toLowerCase() !== ".csv") {
    throw new Error(
      "Only .csv files are accepted (save Excel sheets as CSV UTF-8).",
    );
  }
  if ((await stat(path)).size > MAX_SIZE)
    throw new Error("File larger than 10 MB.");

  const text = (await readFile(path, "utf8")).replace(/^\uFEFF/, "");
  const header = text.split(/\r?\n/, 1)[0];
  const id = await client.create("base_import.import", {
    res_model: model,
    file: text,
    file_name: basename(path),
    file_type: "text/csv",
  });

  const options: Record<string, unknown> = {
    has_headers: true,
    separator: (args.separator as string) || (header.includes(";") ? ";" : ","),
    quoting: '"',
    encoding: "utf-8",
    float_thousand_separator: " ",
    float_decimal_separator: ".",
    date_format: "%Y-%m-%d",
    datetime_format: "%Y-%m-%d %H:%M:%S",
  };

  const preview = (await client.jsonExecute(
    "base_import.import",
    "parse_preview",
    [[id], options],
  )) as { headers?: string[]; error?: string };
  if (preview.error) throw new Error(preview.error);

  const fields = args.fields
    ? (args.fields as string).split(",").map((f) => f.trim())
    : (preview.headers ?? []);
  if (!fields.length || fields.length !== preview.headers?.length) {
    throw new Error(
      `Expected one field per column: ${preview.headers?.join(", ")}`,
    );
  }
  assertAllowedFields(model, fields);

  const dryRun = args.confirm !== true;
  if (!dryRun) assertWriteEnabled();

  const result = (await client.jsonExecute(
    "base_import.import",
    "execute_import",
    [[id], fields, preview.headers, options],
    { dryrun: dryRun },
  )) as { ids?: number[] | false; messages?: unknown[] };

  const messages = result.messages ?? [];
  return reply(
    {
      dry_run: dryRun,
      written: !dryRun && !!result.ids,
      write_enabled: writeEnabled(),
      model,
      file: basename(path),
      columns: fields,
      rows_accepted: result.ids ? result.ids.length : 0,
      messages: messages.slice(0, 50),
    },
    messages.some((m) => (m as { type?: string }).type === "error"),
  );
}
