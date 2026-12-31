// Простой релей для трансляции местоположения.
// Без зависимостей: только стандартный Node.js.
// Эндпоинты (совместимы с форматом ntfy, чтобы приложение не менять):
//   POST /<room>              — тело JSON, сохранить и разослать
//   GET  /<room>/sse          — поток SSE
//   GET  /<room>/json?poll=1  — разовый опрос
//   GET  /                    — проверка жизни

const http = require("http");
const url = require("url");

const PORT = process.env.PORT || 8099;
const MAX_KEEP = 200; // сколько последних сообщений держать в памяти на комнату

const rooms = new Map(); // room -> { msgs:[string], clients:Set(res) }

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
}

const server = http.createServer((req, res) => {
  cors(res);
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }

  const u = url.parse(req.url, true);
  const parts = u.pathname.split("/").filter(Boolean);
  const room = parts[0];

  if (!room) {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    return res.end("relay ok");
  }

  let r = rooms.get(room);
  if (!r) { r = { msgs: [], clients: new Set() }; rooms.set(room, r); }

  // публикация
  if (req.method === "POST" || req.method === "PUT") {
    let body = "";
    req.on("data", (d) => {
      body += d;
      if (body.length > 20000) req.destroy(); // защита от мусора
    });
    req.on("end", () => {
      if (!body) { res.writeHead(400); return res.end("empty"); }
      const line = JSON.stringify({ event: "message", message: body });
      r.msgs.push(line);
      if (r.msgs.length > MAX_KEEP) r.msgs.shift();
      for (const c of r.clients) { try { c.write("data: " + line + "\n\n"); } catch (e) {} }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
    });
    return;
  }

  // поток SSE
  if (parts[1] === "sse") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      "connection": "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write(": connected\n\n");
    r.msgs.slice(-10).forEach((m) => res.write("data: " + m + "\n\n"));
    r.clients.add(res);
    const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch (e) {} }, 20000);
    req.on("close", () => { clearInterval(ping); r.clients.delete(res); });
    return;
  }

  // разовый опрос
  if (parts[1] === "json") {
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8" });
    return res.end(r.msgs.slice(-MAX_KEEP).join("\n"));
  }

  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("relay listening on " + PORT);
});
