# odoo19-mcp

MCP server for **Odoo 19**: let an AI assistant read your data, import CSV files and run the sales
cycle (order, delivery, invoice, payment, reconciliation) with guardrails. No Odoo addon required.

Derived from [intellieffect/odoo-mcp](https://github.com/intellieffect/odoo-mcp) (MIT), modified and
maintained by Ivarelle.

## Requirements

- Odoo 19 reachable over HTTP(S), with the applications you want to use (Sales, Inventory,
  Invoicing). Tested on Community with `sale_management`, `stock` and French accounting.
- Node.js 20 or later.

## Install

```bash
git clone https://github.com/ivarelle/open-source.git
cd open-source/odoo19-mcp
npm ci --ignore-scripts
npm run build
```

## Configure

In Odoo, create a **dedicated user**, then an API key (_Preferences > Account Security > New API
Key_). With Claude Code:

```bash
claude mcp add odoo --env ODOO_URL=https://my-odoo.example --env ODOO_DB=my_db --env ODOO_LOGIN=agent@example.com --env ODOO_API_KEY=my_key -- node /path/to/open-source/odoo19-mcp/dist/index.js
```

JSON-based clients (Claude Desktop and others):

```json
{
  "mcpServers": {
    "odoo": {
      "command": "node",
      "args": ["/path/to/open-source/odoo19-mcp/dist/index.js"],
      "env": {
        "ODOO_URL": "https://my-odoo.example",
        "ODOO_DB": "my_db",
        "ODOO_LOGIN": "agent@example.com",
        "ODOO_API_KEY": "my_key"
      }
    }
  }
}
```

| Variable                     | Role                                      | Default                                                                                                                        |
| ---------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `ODOO_URL`, `ODOO_DB`        | instance and database (required)          |                                                                                                                                |
| `ODOO_LOGIN`, `ODOO_API_KEY` | technical user and its API key (required) |                                                                                                                                |
| `ODOO_ALLOW_WRITE`           | `true` to allow writes                    | writes disabled                                                                                                                |
| `ODOO_WRITE_MODELS`          | comma-separated list of writable models   | `res.partner`, `res.partner.category`, `product.template`, `product.product`, `product.category`, `account.move`, `sale.order` |
| `ODOO_TIMEOUT`               | seconds per call                          | 120                                                                                                                            |

## Tools

| Area            | Tools                                                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Read            | `whoami`, `list_models` (administrators only), `get_fields`, `search_records`, `name_search`, `read_record`, `count_records`, `search_grouped` |
| Write           | `import_file` (CSV), `create_record`, `update_record`                                                                                          |
| Sales and stock | `confirm_order`, `validate_delivery`                                                                                                           |
| Accounting      | `invoice_order` (draft), `post_invoices`, `register_payment`, `reconcile_payments`                                                             |

## Safety

- Writes are **off** until `ODOO_ALLOW_WRITE=true`.
- Without `confirm: true`, a write tool only returns a preview (Odoo dry run for imports). This
  relies on the assistant asking you first: keep your MCP client's tool approval on.
- **`post_invoices`, `validate_delivery` and `register_payment` have real, hard-to-undo effects.**
- No delete, no messaging, no free method calls. Bank accounts and user accounts are never written.
- These guardrails live in this server, not in Odoo: whoever holds the API key has all the rights of
  its user. Give that user the minimum, and never use an administrator key.
- Data read by the tools is sent to the AI model you use.

## Rights used in our tests

Internal user with: Sales (all documents), Inventory user, Contact Creation, Product manager,
Invoicing and the accounting **Basic** group (required by `register_payment`). Remove what you do not
need.

## Limitations

- Uses Odoo's XML-RPC and JSON-RPC APIs, which Odoo has announced as deprecated in favour of JSON-2.
- `import_file` takes CSV only (save spreadsheets as CSV UTF-8).
- `validate_delivery` ships only fully reserved deliveries.
- `register_payment` covers customer receipts.

## Tests

`npm test` runs the 17 tools end to end. It **writes and posts entries**: use a disposable database.

```bash
ODOO_TEST=1 ODOO_URL=http://localhost:8069 ODOO_DB=test ODOO_LOGIN=... ODOO_API_KEY=... npm test
```

## License

MIT, see [LICENSE](LICENSE).
