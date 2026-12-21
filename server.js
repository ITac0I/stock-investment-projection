const http = require("http");
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const PORT = Number(process.env.PORT) || 43127;
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, ".data");
const BOARD_FILE = path.join(DATA_DIR, "board.json");
const SYMBOL = "JPEQ.AX";
const STATUSES = new Set(["pending", "in_progress", "completed"]);
const RANGES = {
  "1mo": { range: "1mo", interval: "1d" },
  "3mo": { range: "3mo", interval: "1d" },
  "6mo": { range: "6mo", interval: "1d" },
  "1y": { range: "1y", interval: "1d" },
  "5y": { range: "5y", interval: "1wk" },
  max: { range: "max", interval: "1wk" },
};
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const clients = new Set();
let board = loadBoard();
let jpeqCache = { key: "", at: 0, payload: null };

function nowIso() {
  return new Date().toISOString();
}

function seedBoard() {
  const createdAt = nowIso();
  const tasks = [
    {
      id: randomUUID(),
      title: "Inspect the previous stock projection app",
      note: "Identified search, CAGR, contribution, and projection features to remove.",
      status: "completed",
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: randomUUID(),
      title: "Confirm JPEQ.AX market data",
      note: "Yahoo Finance returned AUD prices for JPMorgan Nasdaq Equity Premium Income Complex ETF.",
      status: "completed",
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: randomUUID(),
      title: "Keep only the JPEQ.AX chart",
      note: "Price history, range control, and last price.",
      status: "in_progress",
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: randomUUID(),
      title: "Remove search, projection, CAGR, and contributions",
      note: "Drop every feature that is not needed to display JPEQ.AX.",
      status: "pending",
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: randomUUID(),
      title: "Build the live conversation progress view",
      note: "Show pending, in progress, and completed work as it changes.",
      status: "pending",
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: randomUUID(),
      title: "Verify the chart and tracker in the browser",
      note: "Exercise range changes, live updates, and adding a work item.",
      status: "pending",
      createdAt,
      updatedAt: createdAt,
    },
  ];
  return {
    updatedAt: createdAt,
    tasks,
    activity: [
      {
        id: randomUUID(),
        at: createdAt,
        text: "Conversation board started for the JPEQ.AX rebuild.",
      },
    ],
  };
}

function loadBoard() {
  try {
    const raw = fs.readFileSync(BOARD_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.tasks) && Array.isArray(parsed.activity)) {
      return parsed;
    }
  } catch {
    // First run or unreadable local board: start from the seed.
  }
  return seedBoard();
}

function saveBoard() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(BOARD_FILE, JSON.stringify(board, null, 2));
}

function snapshot() {
  return {
    updatedAt: board.updatedAt,
    tasks: board.tasks,
    activity: board.activity.slice(0, 40),
    counts: {
      pending: board.tasks.filter((task) => task.status === "pending").length,
      in_progress: board.tasks.filter((task) => task.status === "in_progress").length,
      completed: board.tasks.filter((task) => task.status === "completed").length,
    },
  };
}

function pushActivity(text) {
  board.activity.unshift({
    id: randomUUID(),
    at: nowIso(),
    text,
  });
  board.activity = board.activity.slice(0, 40);
}

function broadcast() {
  const payload = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const client of clients) {
    client.write(payload);
  }
}

function touch(activityText) {
  board.updatedAt = nowIso();
  if (activityText) pushActivity(activityText);
  saveBoard();
  broadcast();
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(data);
}

function readBody(req, limit = 8000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

async function fetchJpeq(rangeKey) {
  const spec = RANGES[rangeKey] || RANGES["1y"];
  const cacheKey = `${spec.range}:${spec.interval}`;
  if (jpeqCache.payload && jpeqCache.key === cacheKey && Date.now() - jpeqCache.at < 60_000) {
    return jpeqCache.payload;
  }

  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(SYMBOL)}` +
    `?range=${spec.range}&interval=${spec.interval}&includeAdjustedClose=true`;
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 JPEQ-Chart" },
  });
  if (!response.ok) {
    throw new Error(`Yahoo Finance returned HTTP ${response.status}`);
  }
  const data = await response.json();
  const result = data?.chart?.result?.[0];
  if (!result) {
    throw new Error("No chart data returned for JPEQ.AX");
  }

  const timestamps = result.timestamp || [];
  const closes =
    result.indicators?.adjclose?.[0]?.adjclose ||
    result.indicators?.quote?.[0]?.close ||
    [];
  const points = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const price = closes[i];
    if (price == null || !Number.isFinite(price)) continue;
    points.push({
      t: timestamps[i] * 1000,
      price: Number(price),
    });
  }
  if (points.length < 2) {
    throw new Error("Not enough JPEQ.AX prices to draw the chart");
  }

  const first = points[0].price;
  const last = points[points.length - 1].price;
  const payload = {
    symbol: SYMBOL,
    name: result.meta?.longName || result.meta?.shortName || "JPEQ.AX",
    currency: result.meta?.currency || "AUD",
    exchange: result.meta?.exchangeName || "ASX",
    range: rangeKey in RANGES ? rangeKey : "1y",
    regularMarketPrice: result.meta?.regularMarketPrice ?? last,
    previousClose: result.meta?.chartPreviousClose ?? first,
    change: last - first,
    changePercent: first ? ((last - first) / first) * 100 : 0,
    points,
    fetchedAt: nowIso(),
  };
  jpeqCache = { key: cacheKey, at: Date.now(), payload };
  return payload;
}

function serveStatic(req, res, urlPath) {
  const relative = urlPath === "/" ? "/index.html" : urlPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/board") {
    sendJson(res, 200, snapshot());
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/jpeq") {
    const range = url.searchParams.get("range") || "1y";
    if (!(range in RANGES)) {
      sendJson(res, 400, { error: "Unsupported range" });
      return;
    }
    try {
      sendJson(res, 200, await fetchJpeq(range));
    } catch (error) {
      sendJson(res, 502, { error: error.message || "Failed to load JPEQ.AX" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/tasks") {
    try {
      const body = JSON.parse((await readBody(req)) || "{}");
      const title = cleanText(body.title, 120);
      const note = cleanText(body.note, 240);
      const status = STATUSES.has(body.status) ? body.status : "pending";
      if (!title) {
        sendJson(res, 400, { error: "Title is required" });
        return;
      }
      const createdAt = nowIso();
      const task = { id: randomUUID(), title, note, status, createdAt, updatedAt: createdAt };
      board.tasks.push(task);
      touch(`Added “${title}” to ${status.replace("_", " ")}.`);
      sendJson(res, 201, snapshot());
    } catch (error) {
      sendJson(res, 400, { error: error.message || "Invalid task" });
    }
    return;
  }

  const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch && (req.method === "PATCH" || req.method === "DELETE")) {
    const id = decodeURIComponent(taskMatch[1]);
    const task = board.tasks.find((item) => item.id === id);
    if (!task) {
      sendJson(res, 404, { error: "Task not found" });
      return;
    }
    if (req.method === "DELETE") {
      board.tasks = board.tasks.filter((item) => item.id !== id);
      touch(`Removed “${task.title}”.`);
      sendJson(res, 200, snapshot());
      return;
    }
    try {
      const body = JSON.parse((await readBody(req)) || "{}");
      const previous = task.status;
      if (typeof body.title === "string") {
        const title = cleanText(body.title, 120);
        if (!title) {
          sendJson(res, 400, { error: "Title is required" });
          return;
        }
        task.title = title;
      }
      if (typeof body.note === "string") task.note = cleanText(body.note, 240);
      if (typeof body.status === "string") {
        if (!STATUSES.has(body.status)) {
          sendJson(res, 400, { error: "Unsupported status" });
          return;
        }
        task.status = body.status;
      }
      task.updatedAt = nowIso();
      const moved =
        task.status !== previous
          ? `Moved “${task.title}” from ${previous.replace("_", " ")} to ${task.status.replace("_", " ")}.`
          : `Updated “${task.title}”.`;
      touch(moved);
      sendJson(res, 200, snapshot());
    } catch (error) {
      sendJson(res, 400, { error: error.message || "Invalid update" });
    }
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    if (url.pathname === "/favicon.ico") {
      serveStatic(req, res, "/favicon.svg");
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Server error" });
  }
});

saveBoard();
server.listen(PORT, HOST, () => {
  console.log(`JPEQ chart listening on http://127.0.0.1:${PORT}`);
});

setInterval(() => {
  for (const client of clients) {
    client.write(": keepalive\n\n");
  }
}, 15000);
