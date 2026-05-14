import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const [input, output, title = path.basename(input || "document.md")] = process.argv.slice(2);

if (!input || !output) {
  console.error("usage: npm run convert -- input.md output.pdf [title]");
  process.exit(1);
}

const cwd = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const chromePath = process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium");
const pythonPath = process.env.PYTHON || (process.platform === "darwin" ? "/Users/mimi/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3" : "python3");

try {
  await renderWithChrome(input, output, title);
  console.log(`created ${output} with Chrome renderer`);
} catch (error) {
  console.warn(`Chrome renderer failed, using fallback renderer: ${error.message}`);
  await run(pythonPath, ["scripts/markdown_to_pdf.py", input, output, title], { cwd });
  console.log(`created ${output} with fallback renderer`);
}

async function renderWithChrome(inputPath, outputPath, docTitle) {
  await fs.access(chromePath);
  const markdown = await fs.readFile(inputPath, "utf8");
  await fs.rm(outputPath, { force: true });
  const tmpDir = path.join(path.dirname(path.resolve(outputPath)), `.mdpdf-${Date.now()}`);
  await fs.mkdir(tmpDir, { recursive: true });
  const htmlPath = path.join(tmpDir, "document.html");
  const profilePath = path.join(tmpDir, "chrome-profile");
  await fs.mkdir(profilePath, { recursive: true });

  try {
    await fs.writeFile(htmlPath, await renderHtml(markdown, docTitle), "utf8");
    await runChrome(chromePath, [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      "--print-to-pdf-no-header",
      `--user-data-dir=${profilePath}`,
      `--print-to-pdf=${path.resolve(outputPath)}`,
      pathToFileURL(htmlPath)
    ], path.resolve(outputPath), { cwd });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
  }
}

async function renderHtml(markdown, docTitle) {
  const { marked } = await importMarked();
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
  <title>${escapeHtml(docTitle)}</title>
  <style>${htmlCss()}</style>
</head>
<body>
  <article class="markdown-body">${body}</article>
</body>
</html>`;
}

async function run(command, args, options) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`${path.basename(command)} timed out`));
    }, 30000);

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(stderr || `${path.basename(command)} exited with code ${code}`));
    });
  });
}

async function runChrome(command, args, outputPath, options) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let settled = false;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };

    const hasPdf = async () => {
      try {
        const stat = await fs.stat(outputPath);
        return stat.size > 1024;
      } catch {
        return false;
      }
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
        finish(new Error(stderr || `${path.basename(command)} timed out before creating a PDF`));
      }
    }, 45000);

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", finish);
    child.on("close", async (code, signal) => {
      if (settled) return;
      if (await hasPdf()) {
        finish();
      } else {
        finish(new Error(stderr || `${path.basename(command)} exited with code ${code} signal ${signal}`));
      }
    });
  });
}

async function importMarked() {
  try {
    return await import("marked");
  } catch {
    return await import("/Users/mimi/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/marked/lib/marked.esm.js");
  }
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

function pathToFileURL(filePath) {
  return `file://${encodeURI(path.resolve(filePath).replaceAll(path.sep, "/"))}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
