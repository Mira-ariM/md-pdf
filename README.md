# Markdown 转 PDF

一个本地版 Markdown 转 PDF 小工具，复刻 PDF24 的核心流程：选择 Markdown 文件、上传到本地服务、服务端转换、下载 PDF，并在约 1 小时后清理临时文件。

## 使用

```bash
npm start
```

然后打开：

```text
http://localhost:4173
```

如果端口被占用：

```bash
PORT=4174 npm start
```

## Docker 发布

构建镜像：

```bash
docker build -t md-pdf .
```

运行：

```bash
docker run --rm -p 4173:4173 md-pdf
```

然后打开：

```text
http://localhost:4173
```

## 服务器部署

这个项目可以部署到支持 Docker 的平台或普通 VPS。生产环境建议设置：

```bash
HOST=0.0.0.0
PORT=4173
CHROME_PATH=/usr/bin/chromium
PYTHON=python3
```

健康检查地址：

```text
/healthz
```

## Cloudflare 免费版部署

可以用 Cloudflare Workers + Browser Rendering 免费版部署。它不是普通 Pages 静态部署，因为 PDF 生成需要远程浏览器。

先安装依赖：

```bash
npm install
```

本地预览：

```bash
npm run cf:dev
```

发布：

```bash
npm run cf:deploy
```

Cloudflare 版本入口：

- Worker 代码：`src/cloudflare-worker.mjs`
- Wrangler 配置：`wrangler.jsonc`

免费版限制：Browser Rendering 免费计划有每日浏览器使用时长限制，适合 MVP、小流量测试；流量上来后需要升级或改成队列/缓存架构。

## 命令行转换

也可以直接把 Markdown 转成 PDF：

```bash
npm run convert -- input.md output.pdf
```

## 当前支持

- 中文内容
- 标题、段落、分隔线
- 加粗、行内代码、链接文本
- 引用块
- 无序列表、有序列表、任务清单
- GFM 表格
- 代码块
- A4 页面、固定页边距
- 临时任务目录和 1 小时清理

## 渲染方式

当前版本会优先使用本机 Google Chrome 的 headless print-to-PDF，把 Markdown 先渲染成 HTML/CSS，再打印成 PDF。这个路线更接近 PDF24 的网页打印效果。

如果 Chrome/Chromium 不可用，会自动回退到内置 PDF 引擎，保证功能可用，但视觉效果会弱一些。

如果你的 Chrome 路径不同：

```bash
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm start
```
