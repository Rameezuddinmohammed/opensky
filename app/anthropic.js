const { WhisperGateway } = require("./vercel");
const { validModel } = require("./providers");
const { desktopTool } = require("./zoom");

// Anthropic's own Messages API. Opensky keeps its conversation in the Chat
// Completions shape, so each request is translated here and back.
const base = "https://api.anthropic.com/v1";
const version = "2023-06-01";
const headers = (key) => ({ "x-api-key": key, "anthropic-version": version });

async function anthropicModels(key, request = fetch) {
  if (!key) return [];
  const response = await request(base + "/models?limit=100", {
    headers: headers(key),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw Error("Anthropic model list unavailable.");
  const { data } = await response.json();
  if (!Array.isArray(data)) throw Error("Anthropic model list unavailable.");
  // Every Claude model in the list sees pictures and calls tools.
  return data
    .filter((m) => validModel("anthropic", m?.id) && m.id.startsWith("claude"))
    .map(({ id }) => ({ id }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function picture(url) {
  const found = /^data:(image\/[a-z+.-]+);base64,(.*)$/s.exec(url);
  return found
    ? {
        type: "image",
        source: { type: "base64", media_type: found[1], data: found[2] },
      }
    : { type: "image", source: { type: "url", url } };
}
function blocks(content) {
  if (typeof content === "string")
    return content.trim() ? [{ type: "text", text: content }] : [];
  return content.flatMap((part) => {
    if (part.type === "text")
      return part.text?.trim() ? [{ type: "text", text: part.text }] : [];
    if (part.type === "image_url") return [picture(part.image_url.url)];
    // Speech becomes text on this computer before it gets here.
    return [];
  });
}
// Anthropic wants the system prompt apart, a tool's result inside the next
// message from the person, and never two messages in a row from one side.
function translate(messages) {
  const system = [];
  const turns = [];
  const add = (role, content) => {
    if (!content.length) return;
    const last = turns.at(-1);
    if (last?.role === role) last.content.push(...content);
    else turns.push({ role, content: [...content] });
  };
  for (const message of messages) {
    if (message.role === "system") system.push(...blocks(message.content));
    else if (message.role === "tool")
      add("user", [
        {
          type: "tool_result",
          tool_use_id: message.tool_call_id,
          content: message.content || "Executed",
        },
      ]);
    else if (message.role === "assistant")
      add("assistant", [
        ...blocks(message.content ?? ""),
        ...(message.tool_calls || []).map((call) => ({
          type: "tool_use",
          id: call.id,
          name: call.function.name,
          input: JSON.parse(call.function.arguments || "{}"),
        })),
      ]);
    else add("user", blocks(message.content));
  }
  // The tools and the instructions are the same on every request, so the
  // service can reuse them instead of reading them again.
  if (system.length) system.at(-1).cache_control = { type: "ephemeral" };
  return { system, messages: turns };
}
// The reply, in the shape the rest of Opensky reads.
function reply(data) {
  if (!Array.isArray(data?.content)) return null;
  const text = data.content
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
  const calls = data.content
    .filter((b) => b.type === "tool_use")
    .map((b) => ({
      id: b.id,
      type: "function",
      function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
    }));
  return {
    role: "assistant",
    content: text,
    ...(calls.length ? { tool_calls: calls } : {}),
  };
}

class Anthropic extends WhisperGateway {
  static label = "Anthropic";
  static endpoint = base + "/messages";
  static correctBatchSize = true;
  authorization() {
    return this.key ? headers(this.key) : {};
  }
  payload(messages, dialogue) {
    const { system, messages: turns } = translate(messages);
    const { name, description, parameters } = desktopTool(this);
    return {
      model: this.model,
      max_tokens: 4096,
      ...(system.length ? { system } : {}),
      messages: turns,
      ...(dialogue
        ? {}
        : {
            tools: [{ name, description, input_schema: parameters }],
            // Opensky runs one batch of steps per screenshot.
            tool_choice: { type: "auto", disable_parallel_tool_use: true },
          }),
    };
  }
  async read(response) {
    let data;
    try {
      data = await response.json();
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError")
        throw error;
      throw Error("Invalid response from Anthropic.");
    }
    // A reply cut off at the length limit may hold half a list of steps.
    if (data?.stop_reason === "max_tokens")
      throw Error("The model sent an invalid response.");
    return reply(data);
  }
}

module.exports = { Anthropic, anthropicModels, translate, reply };
