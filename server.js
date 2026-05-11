const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = __dirname;
const frontendPort = Number(process.env.PORT || 8787);
const gradioOrigin = process.env.GRADIO_ORIGIN || "http://localhost:7860";
const outputDir = path.join(root, "outputs");

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === "/combine-mp3" && req.method === "POST") {
      await combineMp3(req, res);
      return;
    }
    if (req.url.startsWith("/outputs/")) {
      serveStatic(req, res);
      return;
    }
    if (req.url.startsWith("/gradio_api/")) {
      await proxyToGradio(req, res);
      return;
    }
    serveStatic(req, res);
  } catch (error) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(error.stack || String(error));
  }
});

function serveStatic(req, res) {
  const url = new URL(req.url, `http://localhost:${frontendPort}`);
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.resolve(root, `.${decodeURIComponent(requested)}`);

  if (!filePath.startsWith(root)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
}

async function combineMp3(req, res) {
  const rawBody = await readRequestBody(req);
  const body = JSON.parse(rawBody.toString("utf-8") || "{}");
  const files = Array.isArray(body.files) ? body.files.map(resolveAudioPath).filter(Boolean) : [];

  if (!files.length) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("No audio files were provided.");
    return;
  }

  await fsp.mkdir(outputDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const listPath = path.join(outputDir, `concat-${stamp}.txt`);
  const outputName = `irodori-long-tts-${stamp}.mp3`;
  const outputPath = path.join(outputDir, outputName);
  const concatList = files.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join("\n");

  await fsp.writeFile(listPath, concatList, "utf-8");
  try {
    await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-vn", "-acodec", "libmp3lame", "-b:a", "192k", outputPath]);
  } catch (error) {
    const wavName = `irodori-long-tts-${stamp}.wav`;
    const wavPath = path.join(outputDir, wavName);
    await combineWavFiles(files, wavPath);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ url: `/outputs/${wavName}`, name: wavName, warning: `MP3 conversion failed; saved WAV instead. ${error.message}` }));
    return;
  }

  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ url: `/outputs/${outputName}`, name: outputName }));
}

function resolveAudioPath(file) {
  const candidate = typeof file === "string" ? { path: file } : file;
  if (!candidate) return null;

  if (candidate.path && fs.existsSync(candidate.path)) return candidate.path;

  if (candidate.url) {
    const url = new URL(candidate.url);
    const fileParam = url.pathname.includes("/gradio_api/file=")
      ? decodeURIComponent(url.pathname.split("/gradio_api/file=")[1])
      : url.searchParams.get("file");
    if (fileParam && fs.existsSync(fileParam)) return fileParam;
  }

  return null;
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr || `ffmpeg exited with code ${code}`));
    });
  });
}

async function combineWavFiles(files, outputPath) {
  const buffers = await Promise.all(files.map((file) => fsp.readFile(file)));
  const parsed = buffers.map(parseWav);
  const first = parsed[0];
  const sameFormat = parsed.every((wav) =>
    wav.audioFormat === first.audioFormat &&
    wav.numChannels === first.numChannels &&
    wav.sampleRate === first.sampleRate &&
    wav.bitsPerSample === first.bitsPerSample
  );

  if (!sameFormat) {
    throw new Error("WAV fallback requires all chunks to have the same format.");
  }

  const dataSize = parsed.reduce((sum, wav) => sum + wav.data.length, 0);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(first.audioFormat, 20);
  header.writeUInt16LE(first.numChannels, 22);
  header.writeUInt32LE(first.sampleRate, 24);
  header.writeUInt32LE(first.byteRate, 28);
  header.writeUInt16LE(first.blockAlign, 32);
  header.writeUInt16LE(first.bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);

  await fsp.writeFile(outputPath, Buffer.concat([header, ...parsed.map((wav) => wav.data)]));
}

function parseWav(buffer) {
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Only WAV chunks can be concatenated without ffmpeg.");
  }

  let offset = 12;
  let fmt = null;
  let data = null;

  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;

    if (id === "fmt ") fmt = buffer.subarray(start, end);
    if (id === "data") data = buffer.subarray(start, end);

    offset = end + (size % 2);
  }

  if (!fmt || !data) throw new Error("Invalid WAV file.");

  return {
    audioFormat: fmt.readUInt16LE(0),
    numChannels: fmt.readUInt16LE(2),
    sampleRate: fmt.readUInt32LE(4),
    byteRate: fmt.readUInt32LE(8),
    blockAlign: fmt.readUInt16LE(12),
    bitsPerSample: fmt.readUInt16LE(14),
    data,
  };
}

async function proxyToGradio(req, res) {
  const target = new URL(req.url, gradioOrigin);
  const headers = {};
  if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"];
  if (req.headers["accept"]) headers["accept"] = req.headers["accept"];

  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readRequestBody(req);

  const upstream = await fetch(target, {
    method: req.method,
    headers,
    body,
  });

  const responseHeaders = Object.fromEntries(upstream.headers);
  responseHeaders["access-control-allow-origin"] = "*";
  res.writeHead(upstream.status, responseHeaders);

  if (upstream.body) {
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
  }
  res.end();
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

server.listen(frontendPort, () => {
  console.log(`Irodori Long TTS: http://localhost:${frontendPort}`);
  console.log(`Proxying Gradio: ${gradioOrigin}`);
});
