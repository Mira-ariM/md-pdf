const fileInput = document.querySelector("#file-input");
const chooseBtn = document.querySelector("#choose-btn");
const convertBtn = document.querySelector("#convert-btn");
const fileName = document.querySelector("#file-name");
const fileMeta = document.querySelector("#file-meta");
const statusBox = document.querySelector("#status");
const downloadLink = document.querySelector("#download-link");

let selectedFile = null;

chooseBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", () => {
  selectedFile = fileInput.files?.[0] || null;
  downloadLink.hidden = true;
  downloadLink.removeAttribute("href");
  setStatus("");

  if (!selectedFile) {
    fileName.textContent = "还没有选择文件";
    fileMeta.textContent = "支持 .md 和 .markdown，最大 5MB";
    convertBtn.disabled = true;
    return;
  }

  fileName.textContent = selectedFile.name;
  fileMeta.textContent = `${formatBytes(selectedFile.size)} · ${selectedFile.type || "Markdown"}`;
  convertBtn.disabled = !isMarkdownFile(selectedFile);
  if (convertBtn.disabled) {
    setStatus("请选择 .md 或 .markdown 文件。", true);
  }
});

convertBtn.addEventListener("click", async () => {
  if (!selectedFile) return;

  convertBtn.disabled = true;
  downloadLink.hidden = true;
  setStatus("正在上传并转换 PDF...");

  try {
    const markdown = await selectedFile.text();
    const response = await fetch("/api/convert", {
      method: "POST",
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "x-filename": encodeURIComponent(selectedFile.name)
      },
      body: markdown
    });

    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "转换失败。");

    downloadLink.href = payload.downloadUrl;
    downloadLink.download = payload.fileName;
    downloadLink.textContent = `下载 ${payload.fileName}`;
    downloadLink.hidden = false;
    setStatus("转换完成。文件会在约 1 小时后自动清理。");
  } catch (error) {
    setStatus(error.message || "转换失败，请重试。", true);
  } finally {
    convertBtn.disabled = !selectedFile || !isMarkdownFile(selectedFile);
  }
});

function isMarkdownFile(file) {
  return /\.(md|markdown)$/i.test(file.name) && file.size <= 5 * 1024 * 1024;
}

function setStatus(message, isError = false) {
  statusBox.textContent = message;
  statusBox.classList.toggle("error", isError);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
