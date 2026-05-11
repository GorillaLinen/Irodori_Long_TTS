const state = {
  chunks: [],
  running: false,
  completed: 0,
};

const els = {
  endpoint: document.querySelector("#endpointInput"),
  refAudio: document.querySelector("#refAudioInput"),
  chunkSize: document.querySelector("#chunkSizeInput"),
  mergeShort: document.querySelector("#mergeShortInput"),
  text: document.querySelector("#textInput"),
  charCount: document.querySelector("#charCount"),
  chunkCount: document.querySelector("#chunkCount"),
  doneCount: document.querySelector("#doneCount"),
  progressText: document.querySelector("#progressText"),
  progressPercent: document.querySelector("#progressPercent"),
  progressBar: document.querySelector("#progressBar"),
  chunkList: document.querySelector("#chunkList"),
  template: document.querySelector("#chunkTemplate"),
  connectionStatus: document.querySelector("#connectionStatus"),
  checkpoint: document.querySelector("#checkpointInput"),
  device: document.querySelector("#deviceSelect"),
  seed: document.querySelector("#seedInput"),
  numSteps: document.querySelector("#numStepsInput"),
  sampleButton: document.querySelector("#sampleButton"),
  clearButton: document.querySelector("#clearButton"),
  splitButton: document.querySelector("#splitButton"),
  runButton: document.querySelector("#runButton"),
  retryButton: document.querySelector("#retryButton"),
  downloadManifestButton: document.querySelector("#downloadManifestButton"),
  combineMp3Button: document.querySelector("#combineMp3Button"),
};

const sampleText = `朝の駅前は、いつもより少しだけ静かでした。😊
改札を抜けると、雨上がりの匂いがして、遠くで電車のベルが短く鳴りました。

「今日は長い一日になりそうだね」と彼女は笑いました。けれど、その声には少しだけ緊張が混ざっていました。🤔
私はうなずいて、ポケットの中のメモを確かめました。そこには、これから読むべき文章の順番が、丁寧な字で書かれていました。`;

function createId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `chunk-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function splitIntoSentences(text) {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!normalized) return [];

  const parts = normalized
    .split(/(?<=[。！？!?])(?=[\s\n「『（(【［\wぁ-んァ-ン一-龠])/g)
    .flatMap((part) => part.split(/\n{2,}/g))
    .map((part) => part.trim())
    .filter(Boolean);

  return parts.length ? parts : [normalized];
}

function splitText(text, maxChars, mergeShort) {
  const sentences = splitIntoSentences(text);
  const chunks = [];
  let current = "";

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = "";
      }
      for (let i = 0; i < sentence.length; i += maxChars) {
        chunks.push(sentence.slice(i, i + maxChars).trim());
      }
      continue;
    }

    const next = current ? `${current}\n${sentence}` : sentence;
    if (next.length <= maxChars || (mergeShort && current.length < maxChars * 0.35)) {
      current = next;
    } else {
      chunks.push(current.trim());
      current = sentence;
    }
  }

  if (current) chunks.push(current.trim());
  return chunks.map((textValue, index) => ({
    id: createId(),
    index: index + 1,
    text: textValue,
    state: "idle",
    audioUrl: "",
    audioFile: null,
    error: "",
  }));
}

function renderChunks() {
  els.chunkList.innerHTML = "";
  for (const chunk of state.chunks) {
    const node = els.template.content.firstElementChild.cloneNode(true);
    node.dataset.id = chunk.id;
    node.dataset.state = chunk.state;
    node.querySelector(".chunk-index").textContent = `#${chunk.index}`;
    node.querySelector(".chunk-length").textContent = `${chunk.text.length}文字`;
    node.querySelector(".chunk-state").textContent = getStateLabel(chunk);
    const textarea = node.querySelector(".chunk-text");
    textarea.value = chunk.text;
    textarea.addEventListener("input", () => {
      chunk.text = textarea.value;
      node.querySelector(".chunk-length").textContent = `${chunk.text.length}文字`;
      updateStats();
    });
    const audio = node.querySelector("audio");
    audio.hidden = !chunk.audioUrl;
    if (chunk.audioUrl) audio.src = chunk.audioUrl;
    node.querySelector(".single-run").addEventListener("click", () => runChunk(chunk.id));
    els.chunkList.append(node);
  }
  updateStats();
}

function getStateLabel(chunk) {
  if (chunk.state === "running") return "変換中";
  if (chunk.state === "done") return "完了";
  if (chunk.state === "error") return chunk.error || "失敗";
  return "待機中";
}

function updateStats() {
  const chars = els.text.value.length || state.chunks.reduce((sum, chunk) => sum + chunk.text.length, 0);
  const done = state.chunks.filter((chunk) => chunk.state === "done").length;
  const total = state.chunks.length;
  const percent = total ? Math.round((done / total) * 100) : 0;

  els.charCount.textContent = chars.toLocaleString("ja-JP");
  els.chunkCount.textContent = total.toLocaleString("ja-JP");
  els.doneCount.textContent = done.toLocaleString("ja-JP");
  els.progressPercent.textContent = `${percent}%`;
  els.progressBar.style.width = `${percent}%`;
  els.progressText.textContent = state.running ? "変換中" : total ? "準備完了" : "待機中";
}

function makeChunks() {
  state.chunks = splitText(els.text.value, Number(els.chunkSize.value), els.mergeShort.checked);
  renderChunks();
}

async function runAll() {
  if (!state.chunks.length) makeChunks();
  state.running = true;
  setConnection("online", "送信中");
  updateStats();
  els.runButton.disabled = true;

  for (const chunk of state.chunks) {
    if (chunk.state === "done") continue;
    await runChunk(chunk.id, false);
  }

  state.running = false;
  els.runButton.disabled = false;
  setConnection("online", "完了");
  updateStats();
}

async function runChunk(id, rerenderFirst = true) {
  const chunk = state.chunks.find((item) => item.id === id);
  if (!chunk || !chunk.text.trim()) return;

  chunk.state = "running";
  chunk.error = "";
  if (rerenderFirst) renderChunks();
  else updateRow(chunk);

  try {
    const { blob: audioBlob, file: audioFile } = await postChunk(chunk);
    if (chunk.audioUrl) URL.revokeObjectURL(chunk.audioUrl);
    chunk.audioUrl = URL.createObjectURL(audioBlob);
    chunk.audioFile = audioFile;
    chunk.state = "done";
  } catch (error) {
    chunk.state = "error";
    chunk.error = error.message || "変換失敗";
    setConnection("error", "エラー");
  }

  renderChunks();
}

async function postChunk(chunk) {
  const refFile = els.refAudio.files[0] ? await uploadReferenceAudio(els.refAudio.files[0]) : null;
  const payload = {
    data: [
      els.checkpoint.value || "Aratako/Irodori-TTS-500M-v2",
      els.device.value,
      "fp32",
      els.device.value,
      "fp32",
      null,
      chunk.text,
      refFile,
      Number(els.numSteps.value) || 40,
      1,
      els.seed.value,
      "independent",
      3,
      5,
      "",
      0.5,
      1,
      true,
      "",
      "",
      "",
      "",
      "0.9",
      "",
    ],
  };

  const response = await fetch(els.endpoint.value, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail || `HTTP ${response.status}`);
  }

  const queued = await response.json();
  const eventId = queued.event_id;
  if (!eventId) throw new Error("Gradioのevent_idを取得できませんでした");

  const result = await waitForGradioResult(`${els.endpoint.value}/${eventId}`);
  const audioFile = findAudioFile(result?.data);
  if (!audioFile) {
    const log = Array.isArray(result?.data) ? result.data.filter((item) => typeof item === "string").join("\n") : "";
    throw new Error(log || "音声出力が見つかりませんでした");
  }

  const audioUrl = normalizeAudioUrl(audioFile);
  const audioResponse = await fetch(audioUrl);
  if (!audioResponse.ok) throw new Error(`音声ファイル取得失敗: HTTP ${audioResponse.status}`);
  return { blob: await audioResponse.blob(), file: audioFile };
}

function findAudioFile(items) {
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    if (item?.url || item?.path) return item;
    if (item?.value?.url || item?.value?.path) return item.value;
  }
  return null;
}

function normalizeAudioUrl(file) {
  const rawUrl = file.url || `/gradio_api/file=${encodeURIComponent(file.path)}`;
  const url = new URL(rawUrl, apiUrl("/"));
  const endpointUrl = new URL(els.endpoint.value, window.location.href);
  if (url.hostname === "localhost" && url.port === "7860") {
    return new URL(`${url.pathname}${url.search}`, endpointUrl.origin).href;
  }
  return url.href;
}

async function waitForGradioResult(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Gradioイベント取得失敗: HTTP ${response.status}`);
  const text = await response.text();
  const parsed = parseGradioEventText(text);
  if (parsed) return parsed;
  const tail = text.trim().split("\n").slice(-8).join(" / ");
  throw new Error(`Gradioの結果を読み取れませんでした: ${tail || "empty response"}`);
}

function apiUrl(path) {
  const endpointUrl = new URL(els.endpoint.value, window.location.href);
  return new URL(path, endpointUrl.origin).href;
}

async function uploadReferenceAudio(file) {
  const formData = new FormData();
  formData.append("files", file);
  const response = await fetch(apiUrl("/gradio_api/upload"), {
    method: "POST",
    body: formData,
  });
  if (!response.ok) throw new Error(`参照音声アップロード失敗: HTTP ${response.status}`);
  const uploaded = await response.json();
  const path = Array.isArray(uploaded) ? uploaded[0] : uploaded?.[0]?.path;
  if (!path) throw new Error("参照音声のアップロード結果を読み取れませんでした");
  return {
    path,
    orig_name: file.name,
    mime_type: file.type || "audio/wav",
    meta: { _type: "gradio.FileData" },
  };
}

function parseGradioEventText(text) {
  const candidates = [];

  for (const block of text.split(/\n\n+/)) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.replace(/^data:\s?/, ""))
      .join("\n")
      .trim();
    if (data && data !== "null") candidates.push(data);
  }

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) candidates.push(trimmed);
  }

  for (const candidate of candidates.reverse()) {
    try {
      const value = JSON.parse(candidate);
      if (value?.output) return value.output;
      if (value?.data) return value;
      if (Array.isArray(value)) return { data: value };
    } catch {
      // Keep scanning; Gradio may send status events before the final payload.
    }
  }

  return null;
}

function updateRow(chunk) {
  const node = els.chunkList.querySelector(`[data-id="${chunk.id}"]`);
  if (!node) return;
  node.dataset.state = chunk.state;
  node.querySelector(".chunk-state").textContent = getStateLabel(chunk);
  updateStats();
}

function setConnection(stateName, label) {
  els.connectionStatus.className = `status-pill ${stateName}`;
  els.connectionStatus.textContent = label;
}

function insertEmoji(emoji) {
  const start = els.text.selectionStart;
  const end = els.text.selectionEnd;
  els.text.value = `${els.text.value.slice(0, start)}${emoji}${els.text.value.slice(end)}`;
  els.text.focus();
  els.text.selectionStart = els.text.selectionEnd = start + emoji.length;
  updateStats();
}

function retryFailed() {
  const failed = state.chunks.filter((chunk) => chunk.state === "error");
  if (!failed.length) return;
  state.running = true;
  Promise.resolve()
    .then(async () => {
      for (const chunk of failed) await runChunk(chunk.id, false);
    })
    .finally(() => {
      state.running = false;
      updateStats();
    });
}

function downloadManifest() {
  const manifest = {
    endpoint: els.endpoint.value,
    checkpoint: els.checkpoint.value,
    device: els.device.value,
    numSteps: Number(els.numSteps.value),
    seed: els.seed.value,
    chunkSize: Number(els.chunkSize.value),
    mergeShort: els.mergeShort.checked,
    chunks: state.chunks.map(({ index, text, state: chunkState }) => ({ index, text, state: chunkState })),
  };
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "irodori-long-tts-manifest.json";
  a.click();
  URL.revokeObjectURL(url);
}

async function combineMp3() {
  const files = state.chunks
    .filter((chunk) => chunk.state === "done" && chunk.audioFile)
    .sort((a, b) => a.index - b.index)
    .map((chunk) => chunk.audioFile);

  if (!files.length) {
    setConnection("error", "結合対象なし");
    return;
  }

  setConnection("online", "MP3結合中");
  els.combineMp3Button.disabled = true;

  try {
    const response = await fetch(apiUrl("/combine-mp3"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files }),
    });
    if (!response.ok) throw new Error(await response.text());
    const result = await response.json();
    const a = document.createElement("a");
    a.href = apiUrl(result.url);
    a.download = result.name || "irodori-long-tts.mp3";
    a.click();
    setConnection("online", result.warning ? "WAV完成" : "MP3完成");
    if (result.warning) alert(result.warning);
  } catch (error) {
    setConnection("error", "結合失敗");
    alert(error.message || "MP3結合に失敗しました");
  } finally {
    els.combineMp3Button.disabled = false;
  }
}

els.text.addEventListener("input", updateStats);
els.chunkSize.addEventListener("change", makeChunks);
els.mergeShort.addEventListener("change", makeChunks);
els.sampleButton.addEventListener("click", () => {
  els.text.value = sampleText;
  makeChunks();
});
els.clearButton.addEventListener("click", () => {
  els.text.value = "";
  state.chunks = [];
  renderChunks();
});
els.splitButton.addEventListener("click", makeChunks);
els.runButton.addEventListener("click", runAll);
els.retryButton.addEventListener("click", retryFailed);
els.combineMp3Button.addEventListener("click", combineMp3);
els.downloadManifestButton.addEventListener("click", downloadManifest);

document.querySelectorAll("[data-emoji]").forEach((button) => {
  button.addEventListener("click", () => insertEmoji(button.dataset.emoji));
});

makeChunks();
