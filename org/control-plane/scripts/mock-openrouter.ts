const expectedKey = process.env.MOCK_KEY ?? "sk-or-smoke-key";
const port = Number.parseInt(process.env.MOCK_PORT ?? "8790", 10);

interface Last {
  authorization: string | null;
  referer: string | null;
  title: string | null;
  body: unknown;
}

let last: Last | null = null;
let chatCount = 0;

const models = [
  "openai/gpt-4o-mini",
  "openai/gpt-4o",
  "anthropic/claude-3.5-sonnet",
  "anthropic/claude-3-haiku",
  "google/gemini-flash",
];

function reply(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function isObject(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function streamBody(includeUsage: boolean): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const chunk = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
  const usage = chunk({
    id: "mock",
    choices: [],
    usage: { prompt_tokens: 20, completion_tokens: 7, total_tokens: 27, cost: 0.0002 },
  });
  const pieces = [
    chunk({ id: "mock", choices: [{ index: 0, delta: { content: "Hel" } }] }),
    chunk({ id: "mock", choices: [{ index: 0, delta: { content: "lo" } }] }),
    ...(includeUsage ? [usage.slice(0, 30), usage.slice(30)] : []),
    "data: [DONE]\n\n",
  ];
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const piece of pieces) {
        controller.enqueue(encoder.encode(piece));
        await Bun.sleep(5);
      }
      controller.close();
    },
  });
}

const server = Bun.serve({
  port,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/_last") return reply({ last, chatCount });
    const authorization = request.headers.get("authorization");
    if (authorization !== `Bearer ${expectedKey}`)
      return reply({ error: { message: "bad upstream key", code: 401 } }, 401);
    if (path === "/models" && request.method === "GET") return reply({ data: models.map((id) => ({ id })) });
    if (path === "/chat/completions" && request.method === "POST") {
      const body = await request.json();
      chatCount += 1;
      last = {
        authorization,
        referer: request.headers.get("http-referer"),
        title: request.headers.get("x-title"),
        body,
      };
      const options = isObject(body) && isObject(body.stream_options) ? body.stream_options : null;
      if (isObject(body) && body.stream === true)
        return new Response(streamBody(options?.include_usage === true), {
          headers: { "content-type": "text/event-stream" },
        });
      return reply({
        id: "mock",
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content: "Hello" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.0001 },
      });
    }
    return reply({ error: { message: "not found" } }, 404);
  },
});

process.stdout.write(`mock openrouter listening on http://127.0.0.1:${server.port}\n`);
