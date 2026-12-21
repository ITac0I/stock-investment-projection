const state = {
  range: "1y",
  chart: null,
  source: null,
};

const lists = {
  in_progress: document.getElementById("listProgress"),
  pending: document.getElementById("listPending"),
  completed: document.getElementById("listCompleted"),
};

function formatMoney(value, currency) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: currency || "AUD",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString("en-AU", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function setLive(stateName, label) {
  const pill = document.getElementById("livePill");
  pill.dataset.state = stateName;
  document.getElementById("liveLabel").textContent = label;
}

function setChartError(message) {
  const el = document.getElementById("chartError");
  if (!message) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.classList.remove("hidden");
  el.textContent = message;
}

async function loadChart() {
  setChartError("");
  document.getElementById("chartMeta").textContent = "Loading JPEQ.AX prices…";
  try {
    const response = await fetch(`/api/jpeq?range=${encodeURIComponent(state.range)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load JPEQ.AX");
    renderChart(data);
  } catch (error) {
    document.getElementById("chartMeta").textContent = "Chart unavailable";
    setChartError(error.message);
  }
}

function renderChart(data) {
  document.getElementById("instrumentName").textContent = data.name;
  document.getElementById("lastPrice").textContent = formatMoney(data.regularMarketPrice, data.currency);
  const changeEl = document.getElementById("priceChange");
  const sign = data.change >= 0 ? "+" : "";
  changeEl.textContent = `${sign}${formatMoney(data.change, data.currency)} (${sign}${data.changePercent.toFixed(2)}%) over this range`;
  changeEl.className = `change ${data.change >= 0 ? "up" : "down"}`;
  document.getElementById("chartMeta").textContent =
    `${data.exchange} · ${data.points.length} points · updated ${formatTime(data.fetchedAt)}`;

  const labels = data.points.map((point) =>
    new Date(point.t).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "2-digit" })
  );
  const values = data.points.map((point) => point.price);
  const ctx = document.getElementById("priceChart").getContext("2d");
  if (state.chart) state.chart.destroy();
  state.chart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: "JPEQ.AX",
        data: values,
        borderColor: "#d7a441",
        backgroundColor: "rgba(215, 164, 65, 0.16)",
        fill: true,
        tension: 0.25,
        pointRadius: 0,
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (item) => formatMoney(item.parsed.y, data.currency),
          },
        },
      },
      scales: {
        x: {
          ticks: { color: "#93a4b5", maxTicksLimit: 8 },
          grid: { color: "rgba(42, 56, 70, 0.6)" },
        },
        y: {
          ticks: {
            color: "#93a4b5",
            callback: (value) => formatMoney(value, data.currency),
          },
          grid: { color: "rgba(42, 56, 70, 0.6)" },
        },
      },
    },
  });
}

function emptyMessage(status) {
  const text = {
    in_progress: "Nothing in progress.",
    pending: "Nothing pending.",
    completed: "Nothing completed yet.",
  }[status];
  const p = document.createElement("p");
  p.className = "empty";
  p.textContent = text;
  return p;
}

function nextStatuses(status) {
  return ["pending", "in_progress", "completed"].filter((item) => item !== status);
}

function labelStatus(status) {
  return status.replace("_", " ");
}

function renderTask(task) {
  const card = document.createElement("article");
  card.className = "task";
  const title = document.createElement("strong");
  title.textContent = task.title;
  card.appendChild(title);
  if (task.note) {
    const note = document.createElement("p");
    note.textContent = task.note;
    card.appendChild(note);
  }
  const actions = document.createElement("div");
  actions.className = "task-actions";
  for (const status of nextStatuses(task.status)) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `Move to ${labelStatus(status)}`;
    button.addEventListener("click", () => updateTask(task.id, { status }));
    actions.appendChild(button);
  }
  card.appendChild(actions);
  return card;
}

function renderBoard(board) {
  document.getElementById("countProgress").textContent = String(board.counts.in_progress);
  document.getElementById("countPending").textContent = String(board.counts.pending);
  document.getElementById("countCompleted").textContent = String(board.counts.completed);
  document.getElementById("boardMeta").textContent = `Updated ${formatTime(board.updatedAt)} · live conversation board`;

  for (const status of Object.keys(lists)) {
    const list = lists[status];
    list.replaceChildren();
    const tasks = board.tasks.filter((task) => task.status === status);
    if (!tasks.length) {
      list.appendChild(emptyMessage(status));
      continue;
    }
    for (const task of tasks) list.appendChild(renderTask(task));
  }

  const activity = document.getElementById("activityList");
  activity.replaceChildren();
  for (const item of board.activity) {
    const li = document.createElement("li");
    const time = document.createElement("time");
    time.dateTime = item.at;
    time.textContent = formatTime(item.at);
    li.appendChild(time);
    li.appendChild(document.createTextNode(item.text));
    activity.appendChild(li);
  }
}

async function updateTask(id, patch) {
  const response = await fetch(`/api/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "Could not update item");
  }
}

function connectBoard() {
  if (state.source) state.source.close();
  setLive("connecting", "Connecting");
  const source = new EventSource("/api/events");
  state.source = source;
  source.onopen = () => setLive("live", "Live");
  source.onmessage = (event) => {
    setLive("live", "Live");
    renderBoard(JSON.parse(event.data));
  };
  source.onerror = () => {
    setLive("offline", "Reconnecting");
  };
}

document.getElementById("rangeRow").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-range]");
  if (!button) return;
  state.range = button.dataset.range;
  for (const item of document.querySelectorAll("#rangeRow button")) {
    const active = item === button;
    item.classList.toggle("active", active);
    item.setAttribute("aria-selected", active ? "true" : "false");
  }
  loadChart();
});

document.getElementById("taskForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.getElementById("taskTitle");
  const title = input.value.trim();
  if (!title) return;
  const response = await fetch("/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, status: "pending" }),
  });
  if (response.ok) input.value = "";
});

loadChart();
connectBoard();
