// Matches open bank lines with open invoice lines (lettrage), one payment for one invoice.
import { z } from "zod";
import type { OdooClient } from "../odoo-client.js";
import { assertWritableModel, assertWriteEnabled, reply } from "../guard.js";

export const reconcilePaymentsTool = {
  name: "reconcile_payments",
  description:
    "Reconcile (lettrage) open bank lines with open invoices: same partner, same account, exact same amount, invoice dated on or before the payment, oldest invoice first. It creates no entry and moves no money. Preview only unless confirm=true. Set confirm=true only after the user approved the preview.",
  inputSchema: {
    side: z
      .enum(["customer", "supplier"])
      .describe("customer: receivable lines. supplier: payable lines"),
    partner_id: z.number().int().optional().describe("Only this partner"),
    limit: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .optional()
      .describe("Max pairs reconciled by one confirmed call (default 100)"),
    show: z
      .number()
      .int()
      .min(0)
      .max(10000)
      .optional()
      .describe("Pairs listed in the preview (default 20)"),
    confirm: z
      .boolean()
      .optional()
      .describe("false (default): preview, nothing is written"),
  },
};

type Line = {
  id: number;
  move_name: string;
  name: string | false;
  date: string;
  partner_id: [number, string] | false;
  account_id: [number, string];
  journal_id: [number, string];
  amount_residual: number;
};

export async function handleReconcilePayments(
  client: OdooClient,
  args: Record<string, unknown>,
) {
  assertWritableModel("account.move");

  const customer = args.side === "customer";
  const domain: (string | [string, string, unknown])[] = [
    [
      "account_id.account_type",
      "=",
      customer ? "asset_receivable" : "liability_payable",
    ],
    ["parent_state", "=", "posted"],
    ["reconciled", "=", false],
  ];
  if (args.partner_id) domain.push(["partner_id", "=", args.partner_id]);
  const lines = (await client.searchRead("account.move.line", domain, [
    "move_name",
    "name",
    "date",
    "partner_id",
    "account_id",
    "journal_id",
    "amount_residual",
  ])) as Line[];
  const banks = (await client.searchRead(
    "account.journal",
    [["type", "in", ["bank", "cash"]]],
    ["id"],
  )) as { id: number }[];
  const isBank = new Set(banks.map((j) => j.id));

  // A customer invoice is a debit and its payment a credit; suppliers are the opposite.
  const sign = customer ? 1 : -1;
  const key = (l: Line) =>
    `${l.partner_id && l.partner_id[0]}|${l.account_id[0]}|${Math.round(Math.abs(l.amount_residual) * 100)}`;
  const byDate = (a: Line, b: Line) =>
    a.date.localeCompare(b.date) || a.id - b.id;

  const invoices = new Map<string, Line[]>();
  const payments: Line[] = [];
  for (const line of lines.sort(byDate)) {
    if (!line.partner_id) continue;
    const bank = isBank.has(line.journal_id[0]);
    if (bank && line.amount_residual * sign < 0) payments.push(line);
    if (!bank && line.amount_residual * sign > 0) {
      const list = invoices.get(key(line)) ?? [];
      list.push(line);
      invoices.set(key(line), list);
    }
  }

  const pairs: { payment: Line; invoice: Line }[] = [];
  for (const payment of payments) {
    const list = invoices.get(key(payment));
    if (list?.length && list[0].date <= payment.date) {
      pairs.push({ payment, invoice: list.shift()! });
    }
  }

  const show = (p: { payment: Line; invoice: Line }) => ({
    partner: p.payment.partner_id && p.payment.partner_id[1],
    amount: Math.abs(p.payment.amount_residual),
    invoice: p.invoice.move_name,
    invoice_label: p.invoice.name,
    invoice_date: p.invoice.date,
    payment: p.payment.move_name,
    payment_date: p.payment.date,
  });
  const summary = {
    side: args.side,
    open_bank_lines: payments.length,
    matched: pairs.length,
    matched_amount:
      Math.round(
        pairs.reduce(
          (s, p) => s + Math.abs(p.payment.amount_residual) * 100,
          0,
        ),
      ) / 100,
    unmatched_bank_lines: payments.length - pairs.length,
  };
  if (args.confirm !== true) {
    return reply({
      preview: true,
      written: false,
      ...summary,
      pairs: pairs.slice(0, (args.show as number) ?? 20).map(show),
    });
  }
  assertWriteEnabled();
  const batch = pairs.slice(0, (args.limit as number) ?? 100);
  let done = 0;
  try {
    for (const { payment, invoice } of batch) {
      // JSON-RPC: reconcile may return None.
      await client.jsonExecute("account.move.line", "reconcile", [
        [invoice.id, payment.id],
      ]);
      done += 1;
    }
  } catch (err) {
    return reply(
      { ...summary, reconciled: done, error: (err as Error).message },
      true,
    );
  }
  return reply({
    written: true,
    ...summary,
    reconciled: done,
    remaining: pairs.length - done,
  });
}
