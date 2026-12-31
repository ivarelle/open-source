// Records a customer receipt as a bank statement line. The invoice number is the line label,
// which Odoo's bank reconciliation (OCA account_reconcile_oca) uses to match it.
import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import { assertWritableModel, assertWriteEnabled, reply } from "../guard.js";

export const registerPaymentTool = {
  name: "register_payment",
  description:
    "Record a customer bank receipt for one posted invoice (bank statement line) and let Odoo reconcile it. It never moves real money. Preview only unless confirm=true. Set confirm=true only after the user approved the preview.",
  inputSchema: {
    invoice: z.string().describe("Posted invoice number"),
    journal: z.string().describe("Bank journal code (e.g. 'BNK1')"),
    date: z.string().describe("Value date, YYYY-MM-DD"),
    amount: z
      .number()
      .positive()
      .optional()
      .describe("Default: the amount still due"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): preview, nothing is written"),
  },
};

type Invoice = {
  id: number;
  name: string;
  partner_id: [number, string];
  amount_residual: number;
  payment_state: string;
};

export async function handleRegisterPayment(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  assertWritableModel("account.move");

  const name = String(args.invoice).trim();
  const fields = ["name", "partner_id", "amount_residual", "payment_state"];
  const read = async () =>
    (await client.searchRead(
      "account.move",
      [
        ["name", "=", name],
        ["move_type", "=", "out_invoice"],
        ["state", "=", "posted"],
      ],
      fields,
    )) as Invoice[];
  const [invoice] = await read();
  if (!invoice) throw new Error(`Posted customer invoice ${name} not found.`);
  const amount = (args.amount as number) ?? invoice.amount_residual;
  if (invoice.amount_residual <= 0 || amount > invoice.amount_residual) {
    throw new Error(`${name}: only ${invoice.amount_residual} is due.`);
  }
  const [journal] = (await client.searchRead(
    "account.journal",
    [
      ["code", "=", String(args.journal)],
      ["type", "=", "bank"],
    ],
    ["name"],
  )) as { id: number; name: string }[];
  if (!journal) throw new Error(`Bank journal ${args.journal} not found.`);

  const values = {
    journal_id: journal.id,
    date: String(args.date),
    payment_ref: name,
    partner_id: invoice.partner_id[0],
    amount,
  };
  if (args.confirm !== true) {
    return reply({
      preview: true,
      written: false,
      invoice,
      statement_line: values,
    });
  }
  assertWriteEnabled();
  const receivable = (moveId: number) =>
    client.searchRead(
      "account.move.line",
      [
        ["move_id", "=", moveId],
        ["account_type", "=", "asset_receivable"],
        ["reconciled", "=", false],
      ],
      ["account_id"],
    ) as Promise<{ id: number; account_id: [number, string] }[]>;
  const [due] = await receivable(invoice.id);
  if (!due) throw new Error(`${name}: no open receivable line.`);
  // Booked straight on the customer account: a hashed bank journal refuses a suspense line.
  const id = await client.create("account.bank.statement.line", {
    ...values,
    counterpart_account_id: due.account_id[0],
  });
  const [line] = (await client.read("account.bank.statement.line", [id], [
    "date",
    "amount",
    "move_id",
    "is_reconciled",
  ])) as { move_id: [number, string] }[];
  const [credit] = await receivable(line.move_id[0]);
  if (credit) {
    // JSON-RPC: reconcile may return None.
    await client.jsonExecute("account.move.line", "reconcile", [
      [due.id, credit.id],
    ]);
  }
  const [after] = await read();
  return reply({ written: true, statement_line: line, invoice: after });
}
