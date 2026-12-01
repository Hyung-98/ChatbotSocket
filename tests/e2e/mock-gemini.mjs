// Minimal stand-in for the Gemini API used by end-to-end tests (no network, no cost).
// The app reaches it through GEMINI_BASE_URL. Behaviour is chosen by a marker in the
// latest user message:
//   [e2e:503]   -> HTTP 503 UNAVAILABLE (the app retries, then shows the "busy" banner)
//   [e2e:slow]  -> a long reply streamed slowly (for the stop button)
//   otherwise   -> "Echo: <message>" streamed in a few chunks
import http from "node:http";

const PORT = Number(process.env.MOCK_GEMINI_PORT ?? 3299);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lastUserText(body) {
  const contents = Array.isArray(body?.contents) ? body.contents : [];
  const last = [...contents].reverse().find((c) => c.role === "user") ?? contents.at(-1);
  return (last?.parts ?? []).map((p) => p.text ?? "").join("").trim();
}

function chunk(text, final = false) {
  return {
    candidates: [{ content: { role: "model", parts: [{ text }] }, ...(final ? { finishReason: "STOP" } : {}) }],
    ...(final ? { usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34, totalTokenCount: 46 } } : {}),
  };
}

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", async () => {
    let body = {};
    try { body = JSON.parse(raw || "{}"); } catch { /* ignore */ }
    const text = lastUserText(body);

    // Title generation uses the non-streaming endpoint.
    if (req.url.includes(":generateContent")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(chunk("테스트 대화", true)));
      return;
    }

    if (!req.url.includes(":streamGenerateContent")) {
      res.writeHead(404).end();
      return;
    }

    if (text.includes("[e2e:503]")) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } }));
      return;
    }

    res.writeHead(200, { "Content-Type": "text/event-stream" });
    let closed = false;
    res.on("close", () => (closed = true));
    const send = (obj) => !closed && res.write(`data: ${JSON.stringify(obj)}\r\n\r\n`);

    if (text.includes("[e2e:slow]")) {
      for (let i = 1; i <= 60 && !closed; i++) {
        send(chunk(`문장 ${i}. `, i === 60));
        await sleep(100);
      }
    } else {
      const reply = `Echo: ${text}`;
      const third = Math.ceil(reply.length / 3);
      for (let i = 0; i < 3; i++) {
        send(chunk(reply.slice(i * third, (i + 1) * third), i === 2));
        await sleep(30);
      }
    }
    res.end();
  });
});

server.listen(PORT, "127.0.0.1", () => console.log(`mock gemini listening on ${PORT}`));
