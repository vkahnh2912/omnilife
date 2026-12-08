const http = require("http");
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");
const { createHash } = require("node:crypto");

const ROOT = __dirname;
const PROJECT_TAG = createHash("sha256").update(fs.realpathSync(ROOT)).digest("hex").slice(0, 16);
const ENV_FILE = path.join(ROOT, ".env");
const START_PORT = 8000;
const MAX_PORT = 8010;
const NO_OPEN = process.argv.includes("--no-open");
const PUBLIC_FILES = new Set([
  "index.html", "styles.css", "main.js", "game.js", "ai3dEngine.js", "audioManager.js",
  "glslArtEngine.js", "jarvisParticles.js", "postProcessing.js",
  "SpeechManager.js", "studyWorkspace.js", "studySignals.js", "studyVoice.js", "driverWorkspace.js", "driverSignals.js",
  "telegramPairing.js", "cameraFrames.js", "studyVision.js", "driverVision.js", "cameraVisionClient.js", "cameraVisionWorker.js",
]);

function loadEnvFile() {
  try {
    if (!fs.existsSync(ENV_FILE)) return;
    const raw = fs.readFileSync(ENV_FILE, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key] && val) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn("Không thể đọc file .env:", err.message);
  }
}

function writeEnvEntries(entries) {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/) : [];
  const filtered = lines.filter((line) => {
    const equals = line.indexOf("=");
    return line.trim() && (equals < 0 || !Object.hasOwn(entries, line.slice(0, equals).trim()));
  });
  for (const [name, value] of Object.entries(entries)) {
    if (value) filtered.push(name + "=" + value);
  }
  const tempFile = ENV_FILE + ".tmp";
  fs.writeFileSync(tempFile, filtered.length ? filtered.join("\n") + "\n" : "", { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tempFile, ENV_FILE);
  for (const [name, value] of Object.entries(entries)) {
    if (value) process.env[name] = value;
    else delete process.env[name];
  }
}

function writeEnvGeminiKey(apiKey) {
  writeEnvEntries({ GEMINI_API_KEY: (apiKey || "").trim(), GOOGLE_API_KEY: "" });
  aiCache.clear();
}

function getActiveServerKey() {
  loadEnvFile();
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
}

function maskApiKey(key) {
  if (!key) return "";
  if (key.length <= 10) return "****";
  return `${key.slice(0, 4)}...${key.slice(-4)}`;
}

loadEnvFile();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".gltf": "model/gltf+json",
  ".glb": "model/gltf-binary",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".bin": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".task": "application/octet-stream",
  ".tflite": "application/octet-stream",
  ".ico": "image/x-icon",
};

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache",
  });
  res.end(JSON.stringify(payload));
}

const aiCache = new Map();

async function callGeminiFlash(apiKey, payload, timeoutMs = 8000) {
  const models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
  let lastError = null;
  const deadline = Date.now() + timeoutMs;
  for (const model of models) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const apiRes = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(Math.min(6500, remaining)),
      });
      const data = await apiRes.json().catch(() => ({}));
      if (apiRes.ok) {
        const candidateParts = data?.candidates?.[0]?.content?.parts || [];
        const rawText = candidateParts.map((p) => p?.text || "").join("").trim();
        return { ok: true, data, rawText, model: model };
      }
      lastError = { ok: false, status: apiRes.status, message: "Gemini HTTP " + apiRes.status };
      if (apiRes.status !== 400 && apiRes.status !== 404 && apiRes.status !== 503 && apiRes.status !== 429) {
        return lastError;
      }
    } catch (err) {
      lastError = { ok: false, status: 502, message: "Lỗi kết nối Gemini" };
    }
  }
  return lastError || { ok: false, status: 500, message: "Không thể kết nối đến mô hình Gemini" };
}

function parseJsonSafe(rawText) {
  const stripped = String(rawText || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(stripped);
}

function handleAiStatus(req, res) {
  const serverKey = getActiveServerKey();
  sendJson(res, 200, {
    ok: true,
    hasKey: Boolean(serverKey),
    maskedKey: maskApiKey(serverKey),
    source: serverKey ? (fs.existsSync(ENV_FILE) ? ".env" : "env") : "none",
    model: "gemini-3.5-flash-lite",
  });
}

async function handleAiSaveKey(req, res) {
  try {
    const body = await readJsonBody(req);
    const apiKey = String(body.apiKey || "").trim();
    if (!apiKey) {
      writeEnvGeminiKey("");
      sendJson(res, 200, {
        ok: true,
        cleared: true,
        hasKey: false,
        maskedKey: "",
        model: "gemini-3.5-flash-lite",
        message: "Đã gỡ Gemini API Key khỏi .env trên máy chủ.",
      });
      return;
    }

    if (!/^[A-Za-z0-9_-]{20,120}$/.test(apiKey)) {
      sendJson(res, 400, { ok: false, message: "Định dạng khóa chưa đúng." });
      return;
    }

    const ping = await callGeminiFlash(
      apiKey,
      {
        contents: [{ parts: [{ text: "Reply with OK" }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 },
      },
      12000
    );

    if (!ping.ok) {
      sendJson(res, 200, {
        ok: false,
        message: `Key chưa hợp lệ hoặc lỗi API: ${ping.message}`,
      });
      return;
    }

    writeEnvGeminiKey(apiKey);
    sendJson(res, 200, {
      ok: true,
      hasKey: true,
      maskedKey: maskApiKey(apiKey),
      source: ".env",
      model: ping.model || "gemini-3.5-flash-lite",
      message: `Kết nối Gemini (${ping.model || "gemini-3.5-flash-lite"}) thành công & đã lưu vào file .env!`,
    });
  } catch (err) {
    sendJson(res, 200, {
      ok: false,
      message: err?.message || "Lỗi kiểm tra API Key",
    });
  }
}

async function handleAiGenerate(req, res) {
  try {
    const body = await readJsonBody(req);
    const apiKey = getActiveServerKey();
    const prompt = String(body.prompt || "").trim().slice(0, 2000);
    const mode = String(body.mode || "art");
    if ((mode !== "art" && mode !== "jarvis") || body.sketchBase64) {
      sendJson(res, 400, { ok: false, message: "Yêu cầu tạo mô hình chỉ nhận mô tả văn bản." });
      return;
    }

    if (!apiKey) {
      sendJson(res, 200, {
        ok: false,
        reason: "no_api_key",
        message: "Chưa có Gemini API Key — đang dùng AI tổng hợp cục bộ.",
      });
      return;
    }

    const cacheKey = prompt ? `${mode}::${prompt.toLowerCase()}` : "";
    if (cacheKey && aiCache.has(cacheKey)) {
      const cached = aiCache.get(cacheKey);
      sendJson(res, 200, { ok: true, source: "gemini", cached: true, model: cached.model, blueprint: cached.blueprint });
      return;
    }

    const systemInstruction = `Kỹ sư 3D Hologram AI: Tạo mô hình 3D nghệ thuật JSON thuần (KHÔNG markdown, ngắn gọn).
Schema: {"title":"Tên tác phẩm","category":"robot|lotus|phoenix|dragon|rocket|sword|crystal|galaxy|sculpture","analysis":"1 câu ngắn","primaryColor":"#00f5ff","secondaryColor":"#ff2bd6","accentColor":"#ffd166","animationStyle":"idle|walk|wave|dance|attack|orbit|bloom","parts":[{"name":"Tên","role":"Mô tả ngắn","shape":"sphere|box|cylinder|cone|torus|torusKnot|octahedron|icosahedron|capsule|ring","rigSlot":"head|torso|leftArm|rightArm|leftLeg|rightLeg|leftWing|rightWing|halo|core|ornament","pos":[0,0,0],"rot":[0,0,0],"scale":[1,1,1],"color":"#00f5ff","emissiveIntensity":0.6,"metalness":0.45,"roughness":0.25,"wireframe":false}]}
Tạo 8-14 bộ phận hài hòa trong [-2.2, 2.2] (Y hướng lên).`;

    const parts = [{ text: `${systemInstruction}\n\nMode: ${mode}\nYêu cầu: "${prompt || "Sáng tác vật thể 3D nghệ thuật"}"` }];
    const result = await callGeminiFlash(
      apiKey,
      {
        contents: [{ parts }],
        generationConfig: {
          temperature: 0.75,
          maxOutputTokens: 1400,
          responseMimeType: "application/json",
          thinkingConfig: { thinkingLevel: "MINIMAL" },
        },
      },
      10100
    );

    if (!result.ok) {
      sendJson(res, 200, {
        ok: false,
        reason: "api_error",
        message: result.message,
      });
      return;
    }

    const parsed = parseJsonSafe(result.rawText);
    if (cacheKey) {
      if (aiCache.size > 50) aiCache.delete(aiCache.keys().next().value);
      aiCache.set(cacheKey, { model: result.model || "gemini-3.1-flash-lite", blueprint: parsed });
    }
    sendJson(res, 200, { ok: true, source: "gemini", model: result.model || "gemini-3.1-flash-lite", blueprint: parsed });
  } catch (err) {
    sendJson(res, 200, {
      ok: false,
      reason: "error",
      message: err?.message || "Lỗi xử lý AI",
    });
  }
}

const STUDY_NOTICES = Object.freeze({
  phone: "Camera ghi nhận điện thoại xuất hiện trong vùng học.",
  away: "Camera chưa thấy người trong vùng học khoảng 30 giây.",
});
const STUDY_PERMISSION_NOTICES = Object.freeze({
  permission_phone: (event) => "Con đang trong lượt dùng điện thoại để tra bài (" + studyPermissionDuration(event.seconds) + ").",
  permission_away: (event) => "Con xin phép ra ngoài (" + studyPermissionDuration(event.seconds) + ").",
  permission_left: () => "Camera thấy chỗ ngồi đã trống sau khi con xin phép ra ngoài.",
  permission_return: (event) => event.via === "camera"
    ? "Camera thấy có người quay lại vùng học."
    : "Con báo đã quay lại vùng học.",
});
const STUDY_TELEGRAM_TEST = "Tin nhắn thử từ Góc học. Bot Telegram đã kết nối.";
const MAX_PERMISSION_SECONDS = 15 * 60;
const TELEGRAM_TOKEN = /^\d{5,16}:[A-Za-z0-9_-]{20,128}$/;
const NOTICE_PHOTO_MAX_BASE64 = 400000;
const studySendIds = new Map();
const studyLastSend = new Map();
const studyTimeFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", second: "2-digit",
  day: "2-digit", month: "2-digit", year: "numeric", hourCycle: "h23",
});

function studyPermissionDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (!minutes) return rest + " giây";
  return minutes + " phút" + (rest ? " " + rest + " giây" : "");
}

function studyZaloConfig() {
  const accessToken = (process.env.STUDY_ZALO_ACCESS_TOKEN || "").trim();
  const templateId = (process.env.STUDY_ZALO_TEMPLATE_ID || "").trim();
  const phone = (process.env.STUDY_ZALO_PHONE || "").replace(/[+ ()-]/g, "").replace(/^0/, "84");
  if (!accessToken || !/^\d+$/.test(templateId) || !/^84\d{9}$/.test(phone)) return null;
  return { accessToken, templateId, phone };
}

function telegramConfig(workspace) {
  const prefix = workspace.toUpperCase() + "_TELEGRAM_";
  const token = (process.env[prefix + "BOT_TOKEN"] || "").trim();
  const chatId = (process.env[prefix + "CHAT_ID"] || "").trim();
  if (!TELEGRAM_TOKEN.test(token) || !/^-?[1-9]\d{0,15}$/.test(chatId)) return null;
  return { token, chatId };
}

async function callStudyTelegram(token, method, payload) {
  // Telegram includes the bot token in the URL. Keep it on the server and refuse redirects.
  const multipart = payload instanceof FormData;
  const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST",
    headers: multipart ? undefined : { "Content-Type": "application/json" },
    body: multipart ? payload : JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  return { ok: response.ok && data?.ok === true, status: response.status, result: data?.result };
}

function sharesTelegramBot(workspace, token) {
  const other = workspace === "study" ? "driver" : "study";
  return token.split(":")[0] === telegramConfig(other)?.token.split(":")[0];
}

async function identifyTelegram(req, res, workspace) {
  let data;
  try { data = await readJsonBody(req, 1024); } catch {
    sendJson(res, 400, { reason: "invalid" });
    return;
  }
  if (typeof data?.token !== "string" || !TELEGRAM_TOKEN.test(data.token)) {
    sendJson(res, 400, { reason: "invalid_token_format" });
    return;
  }
  if (sharesTelegramBot(workspace, data.token)) {
    sendJson(res, 409, { reason: "shared_bot" });
    return;
  }
  try {
    const bot = await callStudyTelegram(data.token, "getMe", {});
    if (bot.ok && bot.result?.is_bot === true && /^[A-Za-z0-9_]{5,32}$/.test(bot.result?.username || "")) {
      sendJson(res, 200, { username: bot.result.username });
      return;
    }
    const reason = bot.status === 401 || bot.status === 404 ? "invalid_token"
      : bot.status === 429 ? "cooldown" : "unavailable";
    sendJson(res, 502, { reason });
  } catch {
    sendJson(res, 502, { reason: "unavailable" });
  }
}

let telegramPairing = false;
let lastTelegramPair = -Infinity;
async function pairTelegram(req, res, workspace) {
  let pairing;
  try { pairing = await readJsonBody(req, 1024); } catch {
    sendJson(res, 400, { paired: false, reason: "invalid" });
    return;
  }
  if (typeof pairing?.token !== "string" || !TELEGRAM_TOKEN.test(pairing.token)) {
    sendJson(res, 400, { paired: false, reason: "invalid_token_format" });
    return;
  }
  if (typeof pairing.code !== "string" || !/^[a-f0-9]{10}$/.test(pairing.code)) {
    sendJson(res, 400, { paired: false, reason: "invalid_pair_code" });
    return;
  }
  if (sharesTelegramBot(workspace, pairing.token)) {
    sendJson(res, 409, { paired: false, reason: "shared_bot" });
    return;
  }
  if (telegramPairing || Date.now() - lastTelegramPair < 2000) {
    sendJson(res, 429, { paired: false, reason: "cooldown" });
    return;
  }
  lastTelegramPair = Date.now();
  telegramPairing = true;
  try {
    const updates = await callStudyTelegram(pairing.token, "getUpdates", { limit: 100, timeout: 0 });
    if (!updates.ok || !Array.isArray(updates.result)) {
      const reason = updates.status === 401 ? "invalid_token"
        : updates.status === 409 ? "bot_in_use" : updates.status === 429 ? "cooldown" : "unavailable";
      sendJson(res, 502, { paired: false, reason });
      return;
    }
    const minDate = Date.now() / 1000 - 600;
    const match = updates.result.find(({ message }) => message?.chat?.type === "private"
      && Number.isSafeInteger(message.chat.id) && message.chat.id > 0
      && Number.isSafeInteger(message.date) && message.date >= minDate
      && message.text === "/start " + pairing.code);
    if (!match) {
      sendJson(res, 404, { paired: false, reason: "code_not_found" });
      return;
    }
    if (res.destroyed) return;
    try {
      const prefix = workspace.toUpperCase() + "_TELEGRAM_";
      writeEnvEntries({
        [prefix + "BOT_TOKEN"]: pairing.token,
        [prefix + "CHAT_ID"]: String(match.message.chat.id),
      });
    } catch {
      sendJson(res, 500, { paired: false, reason: "save_failed" });
      return;
    }
    sendJson(res, 200, { paired: true });
  } catch {
    sendJson(res, 502, { paired: false, reason: "unavailable" });
  } finally {
    telegramPairing = false;
  }
}

async function sendStudyZalo(config, event, notice) {
  const upstream = await fetch("https://business.openapi.zalo.me/message/template", {
    method: "POST",
    headers: { "Content-Type": "application/json", access_token: config.accessToken },
    body: JSON.stringify({
      phone: config.phone,
      template_id: config.templateId,
      template_data: {
        study_event: notice,
        study_time: studyTimeFormat.format(event.at),
      },
      tracking_id: "omnilife" + event.id,
    }),
    signal: AbortSignal.timeout(9000),
  });
  const result = await upstream.json();
  return { accepted: upstream.ok && result?.error === 0 };
}

function decodeNoticePhoto(photo) {
  if (typeof photo !== "string" || !photo || photo.length > NOTICE_PHOTO_MAX_BASE64
      || photo.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo)) return null;
  const bytes = Buffer.from(photo, "base64");
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null;
  return bytes;
}

async function sendTelegramNotice(config, event, notice, photo, workspace = "Góc học", fallbackToText = false) {
  const text = workspace + " · " + studyTimeFormat.format(event.at) + "\n" + notice;
  let result;
  if (photo) {
    const form = new FormData();
    form.set("chat_id", config.chatId);
    form.set("caption", text);
    const filename = workspace === "Góc tài xế" ? "goc-tai-xe.jpg" : "goc-hoc.jpg";
    form.set("photo", new Blob([photo], { type: "image/jpeg" }), filename);
    result = await callStudyTelegram(config.token, "sendPhoto", form);
    if (result.ok) return { accepted: true, photo: true };
    if (result.status === 400) {
      if (!fallbackToText) return { accepted: false, reason: "photo_rejected" };
      result = await callStudyTelegram(config.token, "sendMessage", {
        chat_id: config.chatId,
        text: text + "\nTelegram từ chối ảnh đính kèm.",
      });
    }
  } else {
    result = await callStudyTelegram(config.token, "sendMessage", { chat_id: config.chatId, text });
  }
  if (result.ok) return { accepted: true };
  const reason = result.status === 401 ? "invalid_token"
    : result.status === 400 || result.status === 403 ? "chat_unavailable"
    : result.status === 429 ? "cooldown" : "unavailable";
  return { accepted: false, reason };
}

async function sendStudyEvent(req, res, channel) {
  const telegram = channel === "telegram";
  const config = telegram ? telegramConfig("study") : studyZaloConfig();
  if (!config) {
    sendJson(res, 503, { accepted: false, reason: "not_configured" });
    return;
  }
  let event;
  try { event = await readJsonBody(req, telegram ? NOTICE_PHOTO_MAX_BASE64 + 1024 : 1024); } catch {
    sendJson(res, 400, { accepted: false });
    return;
  }

  const now = Date.now();
  const test = telegram && event?.type === "test";
  const permission = telegram && typeof event?.type === "string"
    && Object.hasOwn(STUDY_PERMISSION_NOTICES, event.type);
  if (!event || typeof event.id !== "string" || !/^[a-f0-9]{32}$/.test(event.id)
      || typeof event.type !== "string" || (!test && !permission && !Object.hasOwn(STUDY_NOTICES, event.type))
      || !Number.isSafeInteger(event.at) || Math.abs(now - event.at) > 5 * 60 * 1000) {
    sendJson(res, 400, { accepted: false });
    return;
  }
  const requiresDuration = permission && (event.type === "permission_phone" || event.type === "permission_away");
  if ((requiresDuration && (!Number.isInteger(event.seconds) || event.seconds < 1 || event.seconds > MAX_PERMISSION_SECONDS))
    || (permission && event.type === "permission_return" && !["camera", "request"].includes(event.via))) {
    sendJson(res, 400, { accepted: false, reason: "invalid_permission" });
    return;
  }
  const photo = telegram && event.photo !== undefined ? decodeNoticePhoto(event.photo) : null;
  if ((permission || (telegram && event.photo !== undefined)) && !photo) {
    sendJson(res, 400, { accepted: false, reason: "invalid_photo" });
    return;
  }

  const idKey = channel + ":" + event.id;
  const typeKey = channel + ":" + event.type;
  if (studySendIds.has(idKey)) {
    const state = studySendIds.get(idKey);
    const accepted = state === "accepted" || state === "accepted_photo";
    sendJson(res, accepted ? 200 : 409, state === "accepted_photo" ? { accepted, photo: true } : { accepted });
    return;
  }

  const cooldown = test ? 10000 : permission ? 1500 : 120000;
  if (now - (studyLastSend.get(typeKey) ?? -Infinity) < cooldown) {
    sendJson(res, 429, { accepted: false, reason: "cooldown" });
    return;
  }

  if (studySendIds.size >= 128) studySendIds.delete(studySendIds.keys().next().value);
  studyLastSend.set(typeKey, now);
  studySendIds.set(idKey, "pending");
  try {
    const notice = test ? STUDY_TELEGRAM_TEST
      : permission ? STUDY_PERMISSION_NOTICES[event.type](event)
        : event.type === "phone" && event.held === true ? "Camera ghi nhận dấu hiệu tay đang cầm điện thoại trong vùng học."
          : STUDY_NOTICES[event.type];
    const result = telegram ? await sendTelegramNotice(config, event, notice, photo, "Góc học", event.type === "phone")
      : await sendStudyZalo(config, event, notice);
    studySendIds.set(idKey, result.photo ? "accepted_photo" : result.accepted ? "accepted" : "rejected");
    sendJson(res, result.accepted ? 200 : result.reason === "cooldown" ? 429 : 502, result);
  } catch {
    studySendIds.set(idKey, "unknown");
    sendJson(res, 504, { accepted: false, reason: "unknown" });
  }
}

const DRIVER_NOTICES = Object.freeze({
  started: () => "Camera đã thấy khuôn mặt và bắt đầu phiên theo dõi tài xế.",
  warning: () => "Camera phát cảnh báo buồn ngủ mức cao. Ứng dụng đang chờ tài xế xác nhận đã dừng xe an toàn.",
  camera_lost: () => "Góc tài xế bị gián đoạn theo dõi. Camera đang mất hình hoặc chưa thấy rõ hai mắt.",
  camera_restored: () => "Camera đã thấy rõ hai mắt và tiếp tục theo dõi tài xế.",
  rest_started: (event) => "Tài xế xác nhận đã dừng để nghỉ. Camera đã tắt và bộ đếm nghỉ " + event.minutes + " phút bắt đầu.",
  rest_extended: (event) => "Tài xế chọn nghỉ thêm " + event.minutes + " phút. Camera đang tắt.",
  rest_finished: () => "Bộ đếm giờ nghỉ đã hết. Ứng dụng đang chờ tài xế bật lại camera.",
  resumed: (event) => event.seconds
    ? "Camera đã thấy khuôn mặt và tiếp tục theo dõi. Camera được bật lại sớm, khi giờ nghỉ còn " + studyPermissionDuration(event.seconds) + "."
    : "Camera đã thấy khuôn mặt và tiếp tục theo dõi sau khi đồng hồ nghỉ kết thúc.",
  test: () => "Tin nhắn thử cho người giám sát. Đây là tin thử kết nối Telegram từ Góc tài xế.",
});
const driverSendIds = new Map();
const driverLastSend = new Map();
const MAX_DRIVER_REST_MINUTES = 120;
const DRIVER_PHOTO_EVENTS = new Set(["started", "warning", "camera_restored", "rest_started", "resumed", "test"]);
const DRIVER_REST_FILE = path.join(ROOT, ".driver-rest.json");
const isEventId = (value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const isRestMinutes = (value) => Number.isInteger(value) && value >= 1 && value <= MAX_DRIVER_REST_MINUTES;

function readDriverRest() {
  try { return JSON.parse(fs.readFileSync(DRIVER_REST_FILE, "utf8")); } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function saveDriverRest(rest) {
  const temporary = DRIVER_REST_FILE + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify(rest), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, DRIVER_REST_FILE);
}

async function handleDriverRest(req, res) {
  try {
    if (req.method === "GET") {
      sendJson(res, 200, { ok: true, rest: readDriverRest() });
      return;
    }
    let body;
    try { body = await readJsonBody(req, 1024); } catch {
      sendJson(res, 400, { ok: false });
      return;
    }
    const current = readDriverRest();
    const now = Date.now();
    if (body?.action === "save") {
      const { id, minutes, until, previousId } = body;
      if (!isEventId(id) || !isRestMinutes(minutes) || !Number.isSafeInteger(until)
          || until < now - 10000 || until > now + minutes * 60000 + 10000) {
        sendJson(res, 400, { ok: false });
      } else if (current?.id === id) {
        sendJson(res, 200, { ok: true, rest: current });
      } else if ((current?.id ?? null) !== (previousId ?? null)) {
        sendJson(res, 409, { ok: false, rest: current });
      } else {
        const rest = { id, minutes, until, finished: false };
        saveDriverRest(rest);
        sendJson(res, 200, { ok: true, rest });
      }
      return;
    }
    if (!isEventId(body?.id) || (body.action !== "finish" && body.action !== "clear")) {
      sendJson(res, 400, { ok: false });
      return;
    }
    if (current?.id !== body.id) {
      sendJson(res, 409, { ok: false, rest: current });
      return;
    }
    if (body.action === "clear") {
      saveDriverRest(null);
      sendJson(res, 200, { ok: true, rest: null });
      return;
    }
    const claimed = !current.finished && current.until <= now;
    if (claimed) saveDriverRest({ ...current, finished: true });
    sendJson(res, 200, { ok: true, claimed, rest: { ...current, finished: current.finished || claimed } });
  } catch {
    sendJson(res, 500, { ok: false });
  }
}

async function sendDriverTelegram(req, res) {
  const config = telegramConfig("driver");
  if (!config) {
    sendJson(res, 503, { accepted: false, reason: "not_configured" });
    return;
  }
  let event;
  try { event = await readJsonBody(req, NOTICE_PHOTO_MAX_BASE64 + 1024); } catch {
    sendJson(res, 400, { accepted: false, reason: "invalid" });
    return;
  }
  const now = Date.now();
  if (!event || !isEventId(event.id)
      || typeof event.type !== "string" || !Object.hasOwn(DRIVER_NOTICES, event.type)
      || !Number.isSafeInteger(event.at) || Math.abs(now - event.at) > 5 * 60 * 1000
      || (event.type === "resumed" && (!Number.isInteger(event.seconds) || event.seconds < 0 || event.seconds > MAX_DRIVER_REST_MINUTES * 60))
      || (["rest_started", "rest_extended"].includes(event.type)
        && !isRestMinutes(event.minutes))) {
    sendJson(res, 400, { accepted: false, reason: "invalid" });
    return;
  }
  const photo = DRIVER_PHOTO_EVENTS.has(event.type) ? decodeNoticePhoto(event.photo) : null;
  if (event.photo !== undefined && !photo) {
    sendJson(res, 400, { accepted: false, reason: "invalid_photo" });
    return;
  }
  const existing = driverSendIds.get(event.id);
  if (existing) {
    const { status, result } = await existing;
    sendJson(res, status, result);
    return;
  }
  const cooldown = event.type === "test" ? 10000 : 1500;
  if (now - (driverLastSend.get(event.type) ?? -Infinity) < cooldown) {
    sendJson(res, 429, { accepted: false, reason: "cooldown" });
    return;
  }
  driverLastSend.set(event.type, now);
  if (driverSendIds.size >= 128) driverSendIds.delete(driverSendIds.keys().next().value);
  const delivery = sendTelegramNotice(config, event, DRIVER_NOTICES[event.type](event), photo, "Góc tài xế", true)
    .then((result) => ({ status: result.accepted ? 200 : result.reason === "cooldown" ? 429 : 502, result }))
    .catch(() => ({ status: 504, result: { accepted: false, reason: "unknown" } }));
  driverSendIds.set(event.id, delivery);
  const { status, result } = await delivery;
  sendJson(res, status, result);
}

const MOBILE_SYNC_TYPES = {
  study: { phone: "study.phone_detected", away: "study.left", permission_left: "study.left",
    permission_return: "study.returned", permission_phone: "study.permission_recorded_phone",
    permission_away: "study.permission_recorded_away" },
  driver: { warning: "driver.warning", camera_lost: "driver.camera_lost", camera_restored: "driver.camera_restored" },
};
function mobileSyncToken(lane) {
  const key = lane === "study" ? "OMNILIFE_STUDY_DEVICE_TOKEN" : "OMNILIFE_DRIVER_DEVICE_TOKEN";
  const token = process.env[key] || "";
  return /^omd_[A-Za-z0-9_-]{43}$/.test(token) ? token : "";
}
async function relayMobileEvent(req, res, lane) {
  const token = mobileSyncToken(lane);
  if (!token) return sendJson(res, 404, { accepted: false });
  try {
    const body = await readJsonBody(req, 470000);
    const type = Object.hasOwn(MOBILE_SYNC_TYPES[lane], body.type) ? MOBILE_SYNC_TYPES[lane][body.type] : null;
    if (!type || typeof body.id !== "string" || !/^[a-f0-9]{32}$/.test(body.id)) {
      return sendJson(res, 400, { accepted: false });
    }
    const current = new URL(process.env.OMNILIFE_MOBILE_API || "http://127.0.0.1:8787/v1");
    if (!["http:", "https:"].includes(current.protocol) || current.username || current.password || current.hash || current.search) {
      return sendJson(res, 503, { accepted: false });
    }
    const message = { eventId: body.id, type, observedAt: body.at };
    if (type === "driver.warning") message.level = "high";
    if (typeof body.photo === "string" && decodeNoticePhoto(body.photo)) message.photo = body.photo;
    const forwarded = await fetch(current.href.replace(/\/+$/, "") + "/device/events", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(6000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(message),
    });
    return sendJson(res, forwarded.ok ? 200 : 409, { accepted: forwarded.ok });
  } catch { return sendJson(res, 503, { accepted: false }); }
}

function createAppServer() {
  return http.createServer((req, res) => {
    const host = req.headers.host || "";
    if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(host)) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-OmniLife-Project", PROJECT_TAG);
    const reqPath = (req.url || "").split("?")[0];
    if (reqPath.startsWith("/api/") && req.method === "POST") {
      const origin = req.headers.origin;
      if ((origin && origin !== "http://" + host) || !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) {
        sendJson(res, 403, { ok: false, message: "Yêu cầu không hợp lệ." });
        return;
      }
    }
    const mobile = /^\/api\/mobile-sync\/(study|driver)(\/status)?$/.exec(reqPath);
    if (mobile && ((req.method === "GET") === Boolean(mobile[2])) && ["GET", "POST"].includes(req.method)) {
      if (mobile[2]) sendJson(res, 200, { configured: Boolean(mobileSyncToken(mobile[1])) });
      else void relayMobileEvent(req, res, mobile[1]);
      return;
    }
    if (req.method === "GET" && reqPath === "/api/study/zalo-status") {
      sendJson(res, 200, { configured: Boolean(studyZaloConfig()) });
      return;
    }
    if (req.method === "POST" && reqPath === "/api/study/zalo-event") {
      sendStudyEvent(req, res, "zalo");
      return;
    }
    const setup = /^\/api\/(study|driver)\/telegram-(status|bot|pair)$/.exec(reqPath);
    if (setup && req.method === (setup[2] === "status" ? "GET" : "POST")) {
      const [, workspace, action] = setup;
      if (action === "status") sendJson(res, 200, { configured: Boolean(telegramConfig(workspace)) });
      else if (action === "bot") identifyTelegram(req, res, workspace);
      else pairTelegram(req, res, workspace);
      return;
    }
    if (req.method === "POST" && reqPath === "/api/study/telegram-event") {
      sendStudyEvent(req, res, "telegram");
      return;
    }
    if (req.method === "POST" && reqPath === "/api/driver/telegram-event") {
      sendDriverTelegram(req, res);
      return;
    }
    if (reqPath === "/api/driver/rest" && ["GET", "POST"].includes(req.method)) {
      handleDriverRest(req, res);
      return;
    }
    if (req.method === "GET" && reqPath === "/api/ai-status") {
      handleAiStatus(req, res);
      return;
    }
    if (req.method === "POST" && reqPath === "/api/ai-save-key") {
      handleAiSaveKey(req, res);
      return;
    }
    if (req.method === "POST" && reqPath === "/api/ai-generate") {
      handleAiGenerate(req, res);
      return;
    }
    let urlPath;
    try {
      urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }

    const publicPath = urlPath === "/" ? "index.html" : urlPath.slice(1);
    const filePath = path.resolve(ROOT, publicPath);
    const extension = path.extname(publicPath).toLowerCase();
    const isAsset = /^(assets|libs)\//.test(publicPath)
      && !publicPath.split(/[\\/]/).some((part) => part === "" || part.startsWith("."))
      && Object.hasOwn(MIME, extension);
    if (!filePath.startsWith(ROOT + path.sep) || !(PUBLIC_FILES.has(publicPath) || isAsset)) {
      res.writeHead(404).end("Not Found");
      return;
    }

    fs.realpath(filePath, (resolveError, realPath) => {
      if (resolveError || !realPath.startsWith(ROOT + path.sep)) {
        res.writeHead(404).end("Not Found");
        return;
      }
      fs.stat(realPath, (statError, stat) => {
        if (statError || !stat.isFile()) {
          res.writeHead(404).end("Not Found");
          return;
        }
        res.setHeader("Content-Type", MIME[extension]);
        res.setHeader("Content-Length", stat.size);
        res.setHeader("Cache-Control", isAsset ? "public, max-age=3600" : "no-cache");
        if (req.method === "HEAD") { res.end(); return; }
        const stream = fs.createReadStream(realPath);
        stream.on("error", () => {
          if (res.headersSent) res.destroy();
          else {
            res.removeHeader("Content-Length");
            res.writeHead(500).end();
          }
        });
        res.on("close", () => stream.destroy());
        stream.pipe(res);
      });
    });
  });
}

function isExistingApp(port) {
  return new Promise((resolve) => {
    const request = http.get({
      hostname: "127.0.0.1", port, path: "/api/study/telegram-status", timeout: 700,
    }, (response) => {
      response.resume();
      resolve(response.statusCode === 200 && response.headers["x-omnilife-project"] === PROJECT_TAG);
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
  });
}

function openLocalApp(url) {
  exec('cmd /c start "" "' + url + '"');
}

function listenWithFallback(port) {
  const server = createAppServer();
  server.once("error", async (err) => {
    if (err.code === "EADDRINUSE") {
      if (!NO_OPEN && await isExistingApp(port)) {
        const url = "http://localhost:" + port;
        console.log("OmniLife đang chạy tại " + url);
        openLocalApp(url);
        return;
      }
      if (port < MAX_PORT) {
        listenWithFallback(port + 1);
        return;
      }
    }
    console.error("Không thể khởi động server:", err.message);
    process.exit(1);
  });

  server.listen(port, "127.0.0.1", () => {
    const url = `http://localhost:${port}`;
    console.log("==================================================");
    console.log("  OMNILIFE ĐANG CHẠY");
    console.log(`  Địa chỉ web: ${url}`);
    console.log("  Giữ nguyên cửa sổ này khi đang sử dụng web.");
    console.log("  Đóng cửa sổ hoặc nhấn Ctrl+C để tắt server.");
    console.log("==================================================");
    if (!NO_OPEN) {
      openLocalApp(url);
    }
  });
}

listenWithFallback(START_PORT);
