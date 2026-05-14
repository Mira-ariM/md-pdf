import puppeteer from "@cloudflare/puppeteer";
import { marked } from "marked";

const maxUploadBytes = 5 * 1024 * 1024;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return htmlResponse(appHtml());
    }

    if (request.method === "GET" && url.pathname === "/healthz") {
      return Response.json({ ok: true });
    }

    if (request.method === "POST" && url.pathname === "/api/convert") {
      return convertMarkdown(request, env);
    }

    return new Response("Not found", { status: 404 });
  }
};

async function convertMarkdown(request, env) {
  const filename = sanitizeFilename(decodeURIComponent(request.headers.get("x-filename") || "document.md"));
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > maxUploadBytes) {
    return Response.json({ error: "文件太大，最大支持 5MB。" }, { status: 413 });
  }

  const markdown = await request.text();
  if (!markdown.trim()) {
    return Response.json({ error: "这个 Markdown 文件是空的。" }, { status: 400 });
  }

  const browser = await puppeteer.launch(env.MYBROWSER);
  try {
    const page = await browser.newPage();
    await page.setContent(renderHtml(markdown, filename), { waitUntil: "networkidle0" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: {
        top: "14mm",
        right: "14mm",
        bottom: "14mm",
        left: "14mm"
      }
    });

    return new Response(pdf, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(toPdfName(filename))}`,
        "cache-control": "private, max-age=0, no-store"
      }
    });
  } finally {
    await browser.close();
  }
}

function renderHtml(markdown, title) {
  const renderer = new marked.Renderer();
  renderer.html = (token) => escapeHtml(token.text || "");
  const body = marked.parse(markdown, {
    gfm: true,
    breaks: false,
    mangle: false,
    headerIds: false,
    renderer
  });

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <style>${pdfCss()}</style>
</head>
<body>
  <article class="markdown-body">${body}</article>
</body>
</html>`;
}

function appHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Markdown 转 PDF</title>
  <style>${appCss()}</style>
</head>
<body>
  <main class="app">
    <section class="tool">
      <div class="title-row">
        <div>
          <h1>Markdown 转 PDF</h1>
          <p>选择一个 Markdown 文件，转换完成后会自动下载 PDF。</p>
        </div>
        <span class="badge">Cloudflare</span>
      </div>

      <input id="file-input" type="file" accept=".md,.markdown,text/markdown,text/plain">
      <div class="file-card">
        <div class="file-icon">MD</div>
        <div>
          <strong id="file-name">还没有选择文件</strong>
          <span id="file-meta">支持 .md 和 .markdown，最大 5MB</span>
        </div>
      </div>

      <div class="actions">
        <button id="choose-btn" type="button">选择文件</button>
        <button id="convert-btn" type="button" disabled>转换为 PDF</button>
      </div>

      <div class="status" id="status" aria-live="polite"></div>
    </section>
  </main>

  <script>
    const fileInput = document.querySelector("#file-input");
    const chooseBtn = document.querySelector("#choose-btn");
    const convertBtn = document.querySelector("#convert-btn");
    const fileName = document.querySelector("#file-name");
    const fileMeta = document.querySelector("#file-meta");
    const statusBox = document.querySelector("#status");
    let selectedFile = null;

    chooseBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      selectedFile = fileInput.files?.[0] || null;
      setStatus("");
      if (!selectedFile) {
        fileName.textContent = "还没有选择文件";
        fileMeta.textContent = "支持 .md 和 .markdown，最大 5MB";
        convertBtn.disabled = true;
        return;
      }
      fileName.textContent = selectedFile.name;
      fileMeta.textContent = formatBytes(selectedFile.size);
      convertBtn.disabled = !/\\.(md|markdown)$/i.test(selectedFile.name) || selectedFile.size > 5 * 1024 * 1024;
      if (convertBtn.disabled) setStatus("请选择 5MB 以内的 .md 或 .markdown 文件。", true);
    });

    convertBtn.addEventListener("click", async () => {
      if (!selectedFile) return;
      convertBtn.disabled = true;
      setStatus("正在转换 PDF...");
      try {
        const response = await fetch("/api/convert", {
          method: "POST",
          headers: {
            "content-type": "text/markdown; charset=utf-8",
            "x-filename": encodeURIComponent(selectedFile.name)
          },
          body: await selectedFile.text()
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload.error || "转换失败。");
        }
        const blob = await response.blob();
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = selectedFile.name.replace(/\\.(md|markdown)$/i, "") + ".pdf";
        link.click();
        URL.revokeObjectURL(link.href);
        setStatus("转换完成，PDF 已开始下载。");
      } catch (error) {
        setStatus(error.message || "转换失败，请重试。", true);
      } finally {
        convertBtn.disabled = !selectedFile;
      }
    });

    function setStatus(message, isError = false) {
      statusBox.textContent = message;
      statusBox.classList.toggle("error", isError);
    }

    function formatBytes(bytes) {
      if (bytes < 1024) return bytes + " B";
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
      return (bytes / 1024 / 1024).toFixed(1) + " MB";
    }
  </script>
</body>
</html>`;
}

function pdfCss() {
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
    a { color: #0969da; text-decoration: none; }
    hr { border: 0; height: 1px; background: #e5e7eb; margin: 24px 0; }
    blockquote { margin: 16px 0; padding: 9px 14px; color: #4b5563; background: #f6f8fa; border-left: 4px solid #d0d7de; }
    ul, ol { margin: 0 0 14px; padding-left: 21px; }
    li { margin: 5px 0; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0 20px; font-size: 13.2px; break-inside: auto; }
    tr { break-inside: avoid; }
    th, td { border: 1px solid #d8dee4; padding: 9px 11px; vertical-align: top; overflow-wrap: anywhere; }
    th { background: #f6f8fa; font-weight: 700; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.92em; background: #f6f8fa; border-radius: 4px; padding: 0.12em 0.32em; }
    pre { margin: 14px 0; padding: 12px 14px; background: #f6f8fa; border: 1px solid #d8dee4; border-radius: 6px; white-space: pre-wrap; }
    pre code { background: transparent; padding: 0; }
  `;
}

function appCss() {
  return `
    :root { --bg:#f4f7fb; --panel:#fff; --text:#172033; --muted:#617085; --line:#dce3ec; --primary:#2457d6; --accent:#0f766e; --danger:#b42318; }
    * { box-sizing: border-box; }
    body { margin:0; min-height:100vh; background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
    .app { min-height:100vh; display:grid; place-items:center; padding:32px 16px; }
    .tool { width:min(720px,100%); background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:28px; box-shadow:0 18px 48px rgba(23,32,51,.08); }
    .title-row { display:flex; justify-content:space-between; gap:18px; align-items:flex-start; margin-bottom:24px; }
    h1 { margin:0 0 8px; font-size:30px; line-height:1.18; letter-spacing:0; }
    p { margin:0; color:var(--muted); line-height:1.6; }
    .badge { flex:0 0 auto; border:1px solid #b7d7d3; color:var(--accent); background:#eef9f7; border-radius:999px; padding:6px 10px; font-size:13px; font-weight:650; }
    input { display:none; }
    .file-card { min-height:108px; border:1px dashed #9bacbf; border-radius:8px; padding:18px; display:flex; align-items:center; gap:16px; background:#fbfcfe; }
    .file-icon { width:54px; height:54px; display:grid; place-items:center; border-radius:6px; background:#e9eefc; color:var(--primary); font-weight:800; }
    .file-card strong,.file-card span { display:block; }
    .file-card strong { font-size:16px; margin-bottom:6px; overflow-wrap:anywhere; }
    .file-card span { color:var(--muted); font-size:14px; }
    .actions { display:flex; gap:12px; margin-top:18px; flex-wrap:wrap; }
    button { min-height:42px; border:0; border-radius:6px; padding:0 16px; font:inherit; font-weight:700; cursor:pointer; }
    #choose-btn { color:var(--text); background:#eef2f7; }
    #convert-btn { color:white; background:var(--primary); }
    button:disabled { cursor:not-allowed; opacity:.55; }
    .status { min-height:24px; margin-top:18px; color:var(--muted); line-height:1.5; }
    .status.error { color:var(--danger); }
    @media (max-width:560px) { .tool{padding:22px;} .title-row{display:block;} .badge{display:inline-block;margin-top:14px;} h1{font-size:25px;} .actions button{width:100%;} }
  `;
}

function htmlResponse(html) {
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache"
    }
  });
}

function sanitizeFilename(name) {
  return name.split(/[\\/]/).pop().replace(/[\\/:*?"<>|]/g, "_").trim() || "document.md";
}

function toPdfName(filename) {
  return filename.replace(/\.(md|markdown)$/i, "") + ".pdf";
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
