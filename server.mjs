import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");
const jobsDir = path.join(__dirname, "storage", "jobs");
const converterPath = path.join(__dirname, "scripts", "markdown_to_pdf.py");
const pythonPath = process.env.PYTHON || (process.platform === "darwin" ? "/Users/mimi/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3" : "python3");
const chromePath = process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium");
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
const maxUploadBytes = 5 * 1024 * 1024;
const ttlMs = 60 * 60 * 1000;

await fs.mkdir(jobsDir, { recursive: true });
const { marked } = await importMarked();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname === "/") {
      return serveFile(res, path.join(publicDir, "index.html"), "text/html; charset=utf-8");
    }

    if (req.method === "GET" && url.pathname === "/healthz") {
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && url.pathname.startsWith("/assets/")) {
      const filePath = path.join(publicDir, url.pathname.replace(/^\/assets\//, ""));
      if (!filePath.startsWith(publicDir)) return sendText(res, 403, "Forbidden");
      return serveFile(res, filePath, contentType(filePath));
    }

    if (req.method === "POST" && url.pathname === "/api/convert") {
      return convertMarkdown(req, res);
    }

    if (req.method === "GET" && url.pathname.startsWith("/download/")) {
      return downloadPdf(url, res);
    }

    sendText(res, 404, "Not found");
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: "转换失败，请稍后重试。" });
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`端口 ${port} 已被占用，请换一个端口：PORT=4174 npm start`);
  } else if (error.code === "EPERM") {
    console.error(`当前环境不允许监听 http://localhost:${port}，请在普通本机终端运行 npm start。`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  const shownHost = host === "0.0.0.0" ? "localhost" : host;
  console.log(`Markdown to PDF server running at http://${shownHost}:${port}`);
});

setInterval(cleanExpiredJobs, 10 * 60 * 1000).unref();
cleanExpiredJobs().catch(console.error);

async function convertMarkdown(req, res) {
  const originalName = sanitizeFilename(decodeURIComponent(String(req.headers["x-filename"] || "document.md")));
  const markdown = await readRequestBody(req, maxUploadBytes);

  if (!markdown.trim()) {
    return sendJson(res, 400, { error: "这个 Markdown 文件是空的。" });
  }

  const jobId = crypto.randomUUID();
  const jobDir = path.join(jobsDir, jobId);
  await fs.mkdir(jobDir, { recursive: true });

  const sourcePath = path.join(jobDir, originalName.endsWith(".md") ? originalName : `${originalName}.md`);
  const pdfName = originalName.replace(/\.(md|markdown)$/i, "") + ".pdf";
  const pdfPath = path.join(jobDir, pdfName);

  await fs.writeFile(sourcePath, markdown, "utf8");
  await fs.writeFile(path.join(jobDir, "meta.json"), JSON.stringify({
    originalName,
    pdfName,
    createdAt: Date.now()
  }, null, 2));

  await renderPdf(sourcePath, pdfPath, originalName);

  sendJson(res, 200, {
    jobId,
    fileName: pdfName,
    downloadUrl: `/download/${jobId}/${encodeURIComponent(pdfName)}`,
    expiresInSeconds: Math.round(ttlMs / 1000)
  });
}

async function downloadPdf(url, res) {
  const parts = url.pathname.split("/").filter(Boolean);
  const jobId = parts[1];
  if (!/^[0-9a-f-]{36}$/i.test(jobId || "")) return sendText(res, 404, "Not found");

  const metaPath = path.join(jobsDir, jobId, "meta.json");
  const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  if (Date.now() - meta.createdAt > ttlMs) {
    await fs.rm(path.join(jobsDir, jobId), { recursive: true, force: true });
    return sendText(res, 410, "File expired");
  }

  const pdfPath = path.join(jobsDir, jobId, meta.pdfName);
  const pdf = await fs.readFile(pdfPath);
  res.writeHead(200, {
    "content-type": "application/pdf",
    "content-length": pdf.length,
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(meta.pdfName)}`,
    "cache-control": "private, max-age=0, no-store"
  });
  res.end(pdf);
}

async function renderPdf(sourcePath, outputPath, title) {
  try {
    await renderPdfWithChrome(sourcePath, outputPath, title);
    return;
  } catch (error) {
    console.warn(`Chrome PDF rendering failed, falling back to built-in renderer: ${error.message}`);
  }

  await new Promise((resolve, reject) => {
    const child = spawn(pythonPath, [converterPath, sourcePath, outputPath, title], {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr || `PDF converter exited with code ${code}`));
    });
  });
}

async function renderPdfWithChrome(sourcePath, outputPath, title) {
  await fs.access(chromePath);
  const markdown = await fs.readFile(sourcePath, "utf8");
  await fs.rm(outputPath, { force: true });
  const htmlPath = path.join(path.dirname(outputPath), "document.html");
  await fs.writeFile(htmlPath, renderHtml(markdown, title), "utf8");

  const profilePath = path.join(path.dirname(outputPath), "chrome-profile");
  await fs.mkdir(profilePath, { recursive: true });

  await new Promise((resolve, reject) => {
    const child = spawn(chromePath, [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      "--print-to-pdf-no-header",
      `--user-data-dir=${profilePath}`,
      `--print-to-pdf=${outputPath}`,
      pathToFileURL(htmlPath)
    ], {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stderr = "";
    let settled = false;
    const hasPdf = async () => {
      try {
        const stat = await fs.stat(outputPath);
        return stat.size > 1024;
      } catch {
        return false;
      }
    };

    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(poll);
      if (error) reject(error);
      else resolve();
    };

    const poll = setInterval(async () => {
      if (await hasPdf()) {
        child.kill("SIGTERM");
        finish();
      }
    }, 500);

    const timer = setTimeout(async () => {
      if (await hasPdf()) {
        child.kill("SIGTERM");
        finish();
      } else {
        child.kill("SIGTERM");
        finish(new Error("Chrome PDF rendering timed out"));
      }
    }, 45000);

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", finish);
    child.on("close", async (code) => {
      if (settled) return;
      if (await hasPdf()) {
        finish();
        return;
      }
      if (code !== 0) {
        finish(new Error(stderr || `Chrome exited with code ${code}`));
        return;
      }
      try {
        const stat = await fs.stat(outputPath);
        if (stat.size <= 0) finish(new Error("Chrome created an empty PDF"));
        else finish();
      } catch (error) {
        finish(error);
      }
    });
  });

  await fs.rm(profilePath, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}

function renderHtml(markdown, title) {
  const body = renderMarkdown(markdown);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <style>${htmlCss()}</style>
</head>
<body>
  <article class="markdown-body">${body}</article>
</body>
</html>`;
}

function renderMarkdown(markdown) {
  const renderer = new marked.Renderer();
  renderer.html = (token) => escapeHtml(token.text || "");
  return marked.parse(markdown, {
    gfm: true,
    breaks: false,
    mangle: false,
    headerIds: false,
    renderer
  });
}

function htmlCss() {
  return `
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    html { color: #111827; font-family: "Arial Unicode MS", "PingFang SC", "Microsoft YaHei", sans-serif; }
    body { margin: 0; font-size: 14.7px; line-height: 1.5; background: #fff; }
    .markdown-body { width: 100%; }
    h1, h2, h3, h4 { color: #111827; font-weight: 700; line-height: 1.32; break-after: avoid; }
    h1 { margin: 0 0 22px; font-size: 29.3px; }
    h2 { margin: 34px 0 14px; font-size: 22px; }
    h3 { margin: 24px 0 10px; font-size: 17px; }
    p { margin: 0 0 14px; }
    strong { font-weight: 700; }
    em { font-style: italic; }
    a { color: #0969da; text-decoration: none; }
    hr { border: 0; height: 1px; background: #e5e7eb; margin: 24px 0; }
    blockquote { margin: 16px 0; padding: 9px 14px; color: #4b5563; background: #f6f8fa; border-left: 4px solid #d0d7de; }
    ul, ol { margin: 0 0 14px; padding-left: 21px; }
    li { margin: 5px 0; }
    input[type="checkbox"] { margin-right: 6px; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0 20px; font-size: 13.2px; break-inside: auto; }
    tr { break-inside: avoid; }
    th, td { border: 1px solid #d8dee4; padding: 9px 11px; vertical-align: top; overflow-wrap: anywhere; }
    th { background: #f6f8fa; font-weight: 700; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.92em; background: #f6f8fa; border-radius: 4px; padding: 0.12em 0.32em; }
    pre { margin: 14px 0; padding: 12px 14px; background: #f6f8fa; border: 1px solid #d8dee4; border-radius: 6px; white-space: pre-wrap; }
    pre code { background: transparent; padding: 0; }
  `;
}

function pathToFileURL(filePath) {
  const resolved = path.resolve(filePath).replaceAll(path.sep, "/");
  return `file://${encodeURI(resolved)}`;
}

async function readRequestBody(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const error = new Error("Upload too large");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function serveFile(res, filePath, type) {
  try {
    const file = await fs.readFile(filePath);
    res.writeHead(200, { "content-type": type, "cache-control": "no-cache" });
    res.end(file);
  } catch {
    sendText(res, 404, "Not found");
  }
}

async function cleanExpiredJobs() {
  const entries = await fs.readdir(jobsDir, { withFileTypes: true });
  await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
    const jobDir = path.join(jobsDir, entry.name);
    try {
      const meta = JSON.parse(await fs.readFile(path.join(jobDir, "meta.json"), "utf8"));
      if (Date.now() - meta.createdAt > ttlMs) {
        await fs.rm(jobDir, { recursive: true, force: true });
      }
    } catch {
      await fs.rm(jobDir, { recursive: true, force: true });
    }
  }));
}

function sanitizeFilename(name) {
  return path.basename(name).replace(/[\\/:*?"<>|]/g, "_").trim() || "document.md";
}

function contentType(filePath) {
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sendText(res, status, text) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function importMarked() {
  try {
    return await import("marked");
  } catch {
    return await import("/Users/mimi/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/marked/lib/marked.esm.js");
  }
}
