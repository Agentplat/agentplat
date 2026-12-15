import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createReviewApp } from "./review.mjs";
import { ReviewError } from "./store.mjs";

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/client.mjs", ["client.mjs", "text/javascript; charset=utf-8"]],
  ["/view.mjs", ["view.mjs", "text/javascript; charset=utf-8"]],
]);

async function readCommand(request) {
  let body = "";
  request.setEncoding("utf8");
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > 4096) throw new ReviewError(413, "Request is too large.");
  }
  try {
    const data = JSON.parse(body);
    if (!data || !Number.isSafeInteger(data.revision) || typeof data.command !== "string") throw new Error();
    return data;
  } catch {
    throw new ReviewError(400, "A command and its snapshot revision are required.");
  }
}

export function createReviewServer(filename, options) {
  const app = createReviewApp(filename, options);
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy",
      "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
    function json(status, data) {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(data, null, 2));
    }
    try {
      const origin = `http://${request.headers.host}`;
      if (request.headers.host !== `127.0.0.1:${server.address().port}`) {
        throw new ReviewError(403, "Open the printed loopback address.");
      }
      const path = new URL(request.url, origin).pathname;
      const match = /^\/api\/cases\/([a-z-]+)(\/receipt)?$/.exec(path);
      if (request.method === "GET" && path === "/favicon.ico") {
        response.writeHead(204);
        response.end();
      } else if (request.method === "GET" && assets.has(path)) {
        const [name, type] = assets.get(path);
        const body = await readFile(new URL(`./public/${name}`, import.meta.url));
        response.writeHead(200, { "Content-Type": type });
        response.end(body);
      } else if (request.method === "GET" && match) {
        const [, id, receipt] = match;
        if (receipt) {
          const data = await app.receipt(id);
          response.setHeader("Content-Disposition", `attachment; filename="${id}-review-receipt.json"`);
          json(200, data);
        } else {
          json(200, await app.get(id));
        }
      } else if (request.method === "POST" && match && !match[2]) {
        if (request.headers.origin !== origin || request.headers["content-type"] !== "application/json") {
          throw new ReviewError(403, "Send commands from the demo page.");
        }
        const input = await readCommand(request);
        json(200, await app.command(match[1], input.revision, input));
      } else {
        throw new ReviewError(404, "Page not found.");
      }
    } catch (error) {
      const status = error.statusCode || (error.code === "CONFLICT" ? 409 : 500);
      if (status >= 500) console.error(error);
      json(status, { error: status >= 500 ? "The demo could not load this request." : error.message });
    }
  });
  server.once("close", () => app.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = resolve(process.env.ROOM_REVIEW_DB ?? fileURLToPath(new URL("./data/review.sqlite", import.meta.url)));
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const server = createReviewServer(file);
  server.listen(Number(process.env.PORT ?? 4173), "127.0.0.1", () => {
    console.log(`Agent Rooms review demo: http://127.0.0.1:${server.address().port}/`);
  });
  process.once("SIGINT", () => server.close());
  process.once("SIGTERM", () => server.close());
}
