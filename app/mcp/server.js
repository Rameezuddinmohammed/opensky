#!/usr/bin/env node
// The tool server that the person's own Claude Code starts, over stdin and
// stdout (MCP). It holds no Claude sign-in and reaches no network: it passes
// each request to the running Opensky app over a local pipe, and Opensky
// decides, shows and checks everything as it does for any other AI.
//
//   claude mcp add opensky -- node /path/to/opensky/app/mcp/server.js
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { createInterface } = require("node:readline");
const {
  bridgePaths,
  defaultUserData,
  agentTools,
  linkNames,
} = require("../bridge");
const { modelTool } = require("../commands");

const versions = ["2025-06-18", "2025-03-26", "2024-11-05"];
const unavailable =
  "Opensky isn't running, or “Let Claude Code use this computer” is off in its Settings. Ask the person to open Opensky and turn it on.";

const local = (address) =>
  typeof address === "string" &&
  (address.startsWith("\\\\.\\pipe\\opensky-") ||
    (path.isAbsolute(address) &&
      linkNames.some((name) => path.basename(address) === name + ".sock")));
// Antigravity starts this server with OPENSKY_LINK=antigravity for its own
// requests; Claude Code starts it without.
const linkName = (env = process.env) =>
  env.OPENSKY_LINK === "antigravity" ? "antigravity" : "bridge";

// One connection to the app, opened when the first request needs it.
function appLink({
  userData = defaultUserData(),
  connect = net.connect,
  name = linkName(),
} = {}) {
  let socket, token, opening;
  let next = 1;
  const waiting = new Map();
  const fail = (message) => {
    for (const { reject } of waiting.values()) reject(Error(message));
    waiting.clear();
    socket = null;
  };
  function open() {
    if (socket) return Promise.resolve();
    opening ??= new Promise((resolve, reject) => {
      let saved;
      try {
        saved = JSON.parse(
          fs.readFileSync(bridgePaths(userData, undefined, name).file, "utf8"),
        );
      } catch {
        return reject(Error(unavailable));
      }
      // Only Opensky's own pipe or socket file, never a network address.
      if (!local(saved?.address)) return reject(Error(unavailable));
      token = saved.token;
      const s = connect(saved.address);
      let buffer = "";
      s.setEncoding("utf8");
      s.on("connect", () => {
        socket = s;
        resolve();
      });
      s.on("error", () => reject(Error(unavailable)));
      s.on("close", () => {
        if (socket === s) fail(unavailable);
      });
      s.on("data", (chunk) => {
        buffer += chunk;
        let at;
        while ((at = buffer.indexOf("\n")) !== -1) {
          const reply = JSON.parse(buffer.slice(0, at));
          buffer = buffer.slice(at + 1);
          const w = waiting.get(reply.id);
          if (!w) continue;
          waiting.delete(reply.id);
          if (reply.error) w.reject(Error(reply.error));
          else w.resolve(reply.result);
        }
      });
    }).finally(() => {
      opening = null;
    });
    return opening;
  }
  return {
    async send(method, params) {
      await open();
      const id = next++;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        socket.write(JSON.stringify({ id, token, method, params }) + "\n");
      });
    },
    close() {
      socket?.destroy();
    },
  };
}

function picture({ image, hint, result }) {
  const content = [];
  const text = [result, hint].filter(Boolean).join("\n");
  if (text) content.push({ type: "text", text });
  const match = /^data:(image\/(?:jpeg|png));base64,(.*)$/s.exec(image || "");
  if (match)
    content.push({ type: "image", mimeType: match[1], data: match[2] });
  return content;
}

// Answers one MCP message. Returns the reply, or nothing for a notification.
async function answer(message, link) {
  const { id, method, params } = message ?? {};
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  if (id === undefined || id === null) return;
  if (method === "initialize") {
    const asked = params?.protocolVersion;
    return reply({
      protocolVersion: versions.includes(asked) ? asked : versions[0],
      capabilities: { tools: {} },
      serverInfo: {
        name: "opensky",
        version: require("../../package.json").version,
      },
      instructions:
        "Opensky lets you see and use the person's screen. Call look first, then act with steps from the latest picture.",
    });
  }
  if (method === "ping") return reply({});
  if (method === "tools/list") {
    let tools;
    try {
      ({ tools } = await link.send("tools"));
    } catch {
      tools = agentTools(modelTool({}, ""));
    }
    return reply({ tools });
  }
  if (method === "tools/call") {
    const name = params?.name;
    if (name !== "look" && name !== "act")
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Unknown tool" },
      };
    try {
      const result = await link.send(name, params?.arguments ?? {});
      return reply({ content: picture(result) });
    } catch (error) {
      return reply({
        content: [{ type: "text", text: error.message }],
        isError: true,
      });
    }
  }
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: "Method not found" },
  };
}

function serve({
  input = process.stdin,
  output = process.stdout,
  link = appLink(),
} = {}) {
  const lines = createInterface({ input });
  const write = (message) => output.write(JSON.stringify(message) + "\n");
  lines.on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return write({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
    }
    const reply = await answer(message, link);
    if (reply) write(reply);
  });
  lines.on("close", () => link.close());
  return lines;
}

if (require.main === module) serve();
module.exports = { serve, answer, appLink, picture, local, linkName };
