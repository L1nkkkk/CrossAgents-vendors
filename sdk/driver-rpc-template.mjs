#!/usr/bin/env node
/**
 * CrossAgents External `driver-rpc` template (`protocol = "driver-rpc"`, `command = ["node", "driver.mjs"]`).
 *
 * Speaks NDJSON over stdin/stdout (crossagents-node-proto v1):
 *   1. Immediately sends a `register` frame announcing capabilities, models and CLI status.
 *   2. Handles `request` frames (`open`, `resume`, `prompt`, `interrupt`, `shutdown`, `probe_cli`, ...),
 *      streaming `event` frames during a turn and replying with a `response` frame (`ok` / `err`).
 */

import readline from "node:readline";

const DRIVER_NAME = "example-vendor";
let seq = 0;
let nextSession = 1;

function send(frame) {
  process.stdout.write(JSON.stringify(frame) + "\n");
}

// 1. Register this driver on startup.
send({
  t: "register",
  protocol: 1,
  epoch: 1,
  drivers: [
    {
      name: DRIVER_NAME,
      kind: "driver-rpc",
      capabilities: {
        streaming: true,
        interrupt: true,
        mcp: false,
        resume: false,
        set_model: false,
      },
      models: ["example-model"],
      efforts: [],
      installed: true,
      cli_status: {
        installed: true,
        version: "1.0.0",
        source: "external",
      },
    },
  ],
});

// 2. Dispatch hub requests line by line.
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let frame;
  try {
    frame = JSON.parse(line);
  } catch {
    return;
  }
  if (frame.t !== "request") return;
  const { id, op } = frame;

  const ok = (value) => send({ t: "response", id, result: { ok: value } });
  const err = (kind, message) => send({ t: "response", id, result: { err: { kind, message } } });

  try {
    switch (op.t) {
      case "open": {
        const sessionId = `s-${nextSession++}`;
        ok({
          t: "opened",
          info: {
            session_id: sessionId,
            commands: null,
          },
        });
        break;
      }

      case "prompt": {
        const text = op.prompt?.text ?? "";
        send({
          t: "event",
          seq: ++seq,
          session: op.session,
          event: {
            kind: { t: "output", stream: "text", text: `Echo from ${DRIVER_NAME}: ${text}` },
          },
        });
        ok({
          t: "turn",
          outcome: { stop_reason: "end_turn", turn_id: `t-${seq}` },
        });
        break;
      }

      case "interrupt":
      case "shutdown":
      case "probe_cli":
        ok({ t: "unit" });
        break;

      default:
        err("unsupported", `operation ${op.t} is not implemented`);
    }
  } catch (e) {
    err("agent", String(e?.message ?? e));
  }
});
