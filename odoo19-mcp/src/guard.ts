// Write guardrails. Every write goes through these checks.
const DEFAULT_WRITE_MODELS =
  "res.partner,res.partner.category,product.template,product.product,product.category,account.move,sale.order";

// account.move: posting stays a human action.
// bank_ids / user_ids: bank details and user accounts are never written by the agent.
const FORBIDDEN_FIELDS: Record<string, string[]> = {
  "account.move": ["state", "auto_post", "id", ".id"],
  "res.partner": ["bank_ids", "user_ids"],
  // Confirming goes through confirm_order.
  "sale.order": ["state"],
};

export function assertWritableModel(model: string): void {
  const allowed = (process.env.ODOO_WRITE_MODELS || DEFAULT_WRITE_MODELS)
    .split(",")
    .map((m) => m.trim());
  if (!allowed.includes(model)) {
    throw new Error(
      `Writing to '${model}' is not allowed. Allowed: ${allowed.join(", ")}`,
    );
  }
}

export function assertAllowedFields(model: string, fields: string[]): void {
  const forbidden = FORBIDDEN_FIELDS[model] ?? [];
  // "bank_ids/acc_number" and "state" are both checked on their first segment.
  const hit = fields.find((f) =>
    forbidden.includes(f.split("/")[0].split(":")[0]),
  );
  if (hit) throw new Error(`Field '${hit}' cannot be written on '${model}'.`);
}

// x2many commands: only "create" (0), "link" (4) and, on creation, "set" (6).
export function assertSafeValues(
  model: string,
  values: Record<string, unknown>,
  isUpdate: boolean,
): void {
  assertAllowedFields(model, Object.keys(values));
  const allowed = isUpdate ? [0, 4] : [0, 4, 6];
  for (const [field, value] of Object.entries(values)) {
    if (!Array.isArray(value)) continue;
    for (const command of value) {
      if (!Array.isArray(command) || !allowed.includes(command[0] as number)) {
        throw new Error(
          `Field '${field}': this relational command is not allowed.`,
        );
      }
    }
  }
}

export function writeEnabled(): boolean {
  return process.env.ODOO_ALLOW_WRITE === "true";
}

export function assertWriteEnabled(): void {
  if (!writeEnabled()) {
    throw new Error(
      "Writing is disabled. Set ODOO_ALLOW_WRITE=true to allow it.",
    );
  }
}

export function reply(payload: unknown, isError = false) {
  return {
    content: [
      { type: "text" as const, text: JSON.stringify(payload, null, 2) },
    ],
    ...(isError ? { isError: true } : {}),
  };
}
