// A stand-in for Google's agy, speaking the agent client protocol over
// standard input and output. FAKE_AGY_SIGNIN=1 makes it ask for sign-in once.
// The test runner also loads this file; it only acts when started as agy.
if (process.argv[2] !== "acp") return;
const { createInterface } = require("node:readline");
let signedIn = process.env.FAKE_AGY_SIGNIN !== "1";
const send = (m) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize")
    return send({
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { image: true } },
        authMethods: [{ id: "google", name: "Sign in with Google" }],
      },
    });
  if (method === "authenticate") {
    signedIn = params.methodId === "google";
    return send({ id, result: {} });
  }
  if (method === "session/new") {
    if (!signedIn)
      return send({
        id,
        error: { code: -32000, message: "Authentication required" },
      });
    return send({ id, result: { sessionId: "s1", seen: params } });
  }
  if (method === "session/prompt") {
    send({
      method: "session/update",
      params: {
        sessionId: "s1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Hi" },
        },
      },
    });
    return send({ id, result: { stopReason: "end_turn" } });
  }
  if (id !== undefined)
    send({ id, error: { code: -32601, message: "Method not found" } });
});
