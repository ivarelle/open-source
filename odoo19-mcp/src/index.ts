// odoo19-mcp: MCP server for Odoo 19, maintained by Ivarelle.
// Derived from intellieffect/odoo-mcp (MIT, see LICENSE).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { OdooClient } from "./odoo-client.js";

import { searchRecordsTool, handleSearchRecords } from "./tools/search.js";
import { readRecordTool, handleReadRecord } from "./tools/read.js";
import { createRecordTool, handleCreateRecord } from "./tools/create.js";
import { updateRecordTool, handleUpdateRecord } from "./tools/update.js";
import { importFileTool, handleImportFile } from "./tools/import-file.js";
import { countRecordsTool, handleCountRecords } from "./tools/count.js";
import { listModelsTool, handleListModels } from "./tools/models.js";
import { getFieldsTool, handleGetFields } from "./tools/fields.js";
import { searchGroupedTool, handleSearchGrouped } from "./tools/group.js";
import { nameSearchTool, handleNameSearch } from "./tools/name-search.js";
import { whoamiTool, handleWhoami } from "./tools/whoami.js";
import { confirmOrderTool, handleConfirmOrder } from "./tools/confirm-order.js";
import {
  registerPaymentTool,
  handleRegisterPayment,
} from "./tools/register-payment.js";
import { postInvoicesTool, handlePostInvoices } from "./tools/post-invoices.js";
import { invoiceOrderTool, handleInvoiceOrder } from "./tools/invoice-order.js";
import {
  validateDeliveryTool,
  handleValidateDelivery,
} from "./tools/validate-delivery.js";

import {
  reconcilePaymentsTool,
  handleReconcilePayments,
} from "./tools/reconcile-payments.js";

async function main() {
  const url = process.env.ODOO_URL;
  const db = process.env.ODOO_DB;
  const user = process.env.ODOO_LOGIN || process.env.ODOO_USER;
  const apiKey = process.env.ODOO_API_KEY;

  if (!url || !db || !user || !apiKey) {
    console.error(
      "ODOO_URL, ODOO_DB, ODOO_LOGIN and ODOO_API_KEY are required.",
    );
    process.exit(1);
  }

  const seconds = Number(process.env.ODOO_TIMEOUT || 120);
  const odoo = new OdooClient({ url, db, apiKey, user }, seconds * 1000);

  try {
    await odoo.connect();
  } catch (err) {
    console.error("Failed to connect to Odoo:", (err as Error).message);
    process.exit(1);
  }

  const server = new McpServer({ name: "odoo19-mcp", version: "0.1.0" });

  const tools = [
    { def: whoamiTool, handler: handleWhoami },
    { def: listModelsTool, handler: handleListModels },
    { def: getFieldsTool, handler: handleGetFields },
    { def: searchRecordsTool, handler: handleSearchRecords },
    { def: nameSearchTool, handler: handleNameSearch },
    { def: readRecordTool, handler: handleReadRecord },
    { def: countRecordsTool, handler: handleCountRecords },
    { def: searchGroupedTool, handler: handleSearchGrouped },
    { def: importFileTool, handler: handleImportFile },
    { def: createRecordTool, handler: handleCreateRecord },
    { def: updateRecordTool, handler: handleUpdateRecord },
    { def: confirmOrderTool, handler: handleConfirmOrder },
    { def: registerPaymentTool, handler: handleRegisterPayment },
    { def: postInvoicesTool, handler: handlePostInvoices },
    { def: invoiceOrderTool, handler: handleInvoiceOrder },
    { def: validateDeliveryTool, handler: handleValidateDelivery },
    { def: reconcilePaymentsTool, handler: handleReconcilePayments },
  ];

  for (const { def, handler } of tools) {
    server.tool(
      def.name,
      def.description,
      def.inputSchema,
      async (args: Record<string, unknown>) => {
        try {
          return await handler(odoo, args);
        } catch (err) {
          // Keep the last line of Odoo tracebacks: that is the actual message.
          const message = (err as Error).message.trim();
          const short = message.includes("Traceback")
            ? message.split("\n").pop()
            : message;
          return {
            content: [
              { type: "text" as const, text: JSON.stringify({ error: short }) },
            ],
            isError: true,
          };
        }
      },
    );
  }

  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
