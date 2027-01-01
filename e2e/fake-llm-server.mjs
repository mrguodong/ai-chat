// Stand-in for the internal LLM API, used only by the E2E tests.
// The app is pointed at it through LLM_ENDPOINT / LLM_TOKEN_URL; the app code has no test-specific branches.
//
// Behaviour is chosen by the text of the last user message:
//   [slow]  streams slowly (lets a test press "stop" mid-answer)
//   [cut]   sends two pieces, then drops the connection
//   [md]    answers with Markdown (and hostile content)
//   other   answers "了解しました:<message>(履歴N件)" in small pieces
// Control endpoints: POST /__control {"failNext": n} makes the next n chat calls fail with HTTP 500;
// GET /__state shows what the fake has seen.
import http from "node:http";

const port = Number(process.env.FAKE_LLM_PORT ?? 3103);
const state = { failNext: 0, chatCalls: 0, tokenCalls: 0, leakHits: 0, lastChat: null };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readJson(request) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

function sse(response, delta, finishReason = null) {
  const chunk = {
    id: "chatcmpl-fake",
    object: "chat.completion.chunk",
    created: 0,
    model: "fake",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
  response.write(`data: ${JSON.stringify(chunk)}\n\n`);
}

function pieces(text, size) {
  const chars = Array.from(text);
  const out = [];
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(""));
  return out;
}

const MARKDOWN_ANSWER = [
  "**重要**です。",
  "",
  "- りんご",
  "- みかん",
  "",
  "[公式サイト](https://example.com/docs)",
  "",
  "<script>window.__pwned = 1</script>",
  "",
  `![tracker](http://localhost:${port}/leak.png)`,
].join("\n");

async function chat(request, response) {
  state.chatCalls += 1;
  const body = await readJson(request);
  state.lastChat = { messageCount: body.messages?.length ?? 0, user: body.user, stream: body.stream };

  if (state.failNext > 0) {
    state.failNext -= 1;
    json(response, 500, { error: { message: "fake failure" } });
    return;
  }

  const last = body.messages?.at(-1)?.content ?? "";
  response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  sse(response, { role: "assistant", content: "" });

  if (last.includes("[cut]")) {
    sse(response, { content: "途中まで" });
    await sleep(100);
    sse(response, { content: "の回答" });
    await sleep(100);
    response.destroy();
    return;
  }

  const slow = last.includes("[slow]");
  const text = last.includes("[md]")
    ? MARKDOWN_ANSWER
    : `了解しました:${last}(履歴${body.messages.length}件)`;
  for (const piece of pieces(text, slow ? 6 : 8)) {
    if (response.destroyed) return;
    sse(response, { content: piece });
    await sleep(slow ? 400 : 15);
  }
  sse(response, {}, "stop");
  response.write("data: [DONE]\n\n");
  response.end();
}

const server = http.createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && pathname === "/__health") return json(response, 200, { ok: true });
    if (request.method === "GET" && pathname === "/__state") return json(response, 200, state);
    if (request.method === "GET" && pathname === "/leak.png") {
      state.leakHits += 1;
      response.writeHead(204);
      return response.end();
    }
    if (request.method === "POST" && pathname === "/__control") {
      const body = await readJson(request);
      state.failNext = Number(body.failNext ?? 0);
      return json(response, 200, state);
    }
    if (request.method === "POST" && pathname === "/token") {
      state.tokenCalls += 1;
      await readJson(request).catch(() => ({}));
      return json(response, 200, { access_token: "fake-access-token", expires_in: 3600, token_type: "Bearer" });
    }
    if (request.method === "POST" && /^\/openai\/deployments\/[^/]+\/chat\/completions$/.test(pathname)) {
      return await chat(request, response);
    }
    json(response, 404, { error: "not found" });
  } catch (error) {
    console.error("fake LLM server error:", error);
    if (!response.headersSent) json(response, 500, { error: "fake server error" });
    else response.destroy();
  }
});

server.listen(port, () => console.log(`fake LLM server listening on ${port}`));
