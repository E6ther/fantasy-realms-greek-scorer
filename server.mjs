import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tags } from "./scorer.mjs";

const files = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/style.css", ["style.css", "text/css"]],
  ["/resource/olympus.svg", ["resource/olympus.svg", "image/svg+xml"]],
  ["/cards.json", ["cards.json", "application/json"]],
  ["/Fantasy-Realms-Greek_Legend---Rulebook-WEB.pdf", ["Fantasy-Realms-Greek_Legend---Rulebook-WEB.pdf", "application/pdf"]],
  ...["app", "scorer", "points", "score-worker"].map((module) => [`/${module}.mjs`, [`${module}.mjs`, "text/javascript"]]),
  ...["gods", "heroes", "items", "locations", "monsters", "quests"].map((name) => {
    const path = `resource/icons/${name}.png`;
    return [`/${path}`, [path, "image/png"]];
  }),
  ...tags.map((tag) => {
    const path = `resource/icons/tags/${tag}.png`;
    return [`/${path}`, [path, "image/png"]];
  }),
]);

const host = "127.0.0.1";
const port = Number(process.argv[2] ?? 4173);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error("端口必须是 0–65535 之间的整数。");
  process.exit(1);
}

const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  let path;
  try {
    path = decodeURIComponent(new URL(request.url, `http://${host}`).pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const file = files.get(path);
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  const [name, contentType] = file;
  try {
    const data = await readFile(new URL(name, import.meta.url));
    const isText = contentType.startsWith("text/") || contentType === "application/json";
    response.writeHead(200, {
      "Content-Type": isText ? `${contentType}; charset=utf-8` : contentType,
      "Content-Length": data.length,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : data);
  } catch (error) {
    console.error(`读取 ${name} 失败。`, error.message);
    response.writeHead(500).end("读取文件失败。");
  }
});

server.on("error", (error) => {
  console.error(`无法启动计分器。${error.message}`);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(`幻想国度计分器 · http://${host}:${server.address().port}`);
});
