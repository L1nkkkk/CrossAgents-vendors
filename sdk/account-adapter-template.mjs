#!/usr/bin/env node
/**
 * CrossAgents External Account Adapter template (`account_adapter = ["node", "account-adapter.mjs"]`).
 *
 * CrossAgents invokes this script with one subcommand (`argv[2]`) and JSON context on stdin:
 *   - status         -> AccountStatus JSON
 *   - models         -> ModelInfo[] JSON
 *   - sessions       -> SessionUsage[] JSON
 *   - usage_sessions -> SessionUsage[] JSON (optional)
 *   - login_command  -> LoginCommand JSON
 *   - manual_login   -> string[] | null JSON
 *   - agent_env      -> Record<string, string> or [string, string][] JSON
 */

import fs from "node:fs";

const op = process.argv[2] ?? "";
const stdinText = fs.readFileSync(0, "utf8").trim();
const input = stdinText ? JSON.parse(stdinText) : {};
const account = input.account ?? {};

function out(value) {
  process.stdout.write(JSON.stringify(value));
}

switch (op) {
  case "status":
    out({
      logged_in: false,
      note: "请在此实现厂商登录状态与配额查询",
    });
    break;

  case "models":
    out([
      { id: "example-model", name: "Example Model" },
    ]);
    break;

  case "sessions":
  case "usage_sessions":
    out([]);
    break;

  case "login_command":
    out({
      command: ["my-vendor-cli", "login"],
      env: account.home ? { MY_VENDOR_HOME: account.home } : {},
      env_remove: [],
      opens_browser: true,
    });
    break;

  case "manual_login":
    out(null);
    break;

  case "agent_env":
    out(account.home ? { MY_VENDOR_HOME: account.home } : {});
    break;

  default:
    console.error(`Unsupported account_adapter op: ${op}`);
    process.exit(2);
}
