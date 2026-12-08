if (typeof ChartDataLabels !== "undefined") {
  Chart.register(ChartDataLabels);
}

/* Consistent colour scheme per person */
const PALETTE = [
  "#E879F9",  // Magenta
  "#E6C272", // Champagne Gold
  "#38BDF8", // Sapphire Sky
  "#FB7185", // Coral Crimson
  "#8B5CF6", // Royal Violet
  "#34D399", // Emerald Mint
  "#FB923C", // Warm Amber
  "#2DD4BF", // Teal
  "#F472B6", // Sunset Rose
  "#C084FC", // Orchid
  "#FACC15", // Sunburst
  "#A3E635", // Chartreuse
  "#F87171", // Ruby
  "#818CF8", // Indigo
  "#22D3EE" // Cyan
];

const rState = {
  config: null,
  friends: [],
  friendMap: new Map(),
  colorMap: new Map(),
  ballots: [],
  tallies: [],
  currentIndex: 0,
  suspenseMode: true,
  revealedSet: new Set(),
  chartType: "pie",
  chartInstance: null
};

const views = {
  upload: document.getElementById("view-upload"),
  presenter: document.getElementById("view-presenter"),
  awards: document.getElementById("view-awards")
};

const modalSlideMap = document.getElementById("modal-slide-map");

/* =========================================================
   Helpers and Avatars
   ========================================================= */
function switchView(name) {
  Object.entries(views).forEach(([k, el]) => {
    el.classList.toggle("active", k === name);
  });
}

function getInitials(name) {
  return String(name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
}

function createAvatarEl(name, sizeClass = "mini") {
  const friend = rState.friendMap.get(name.toLowerCase()) || { name, avatar: "" };
  const box = document.createElement("div");
  box.className = `avatar-square ${sizeClass}`;

  if (friend.avatar) {
    const img = document.createElement("img");
    img.src = friend.avatar;
    img.alt = friend.name;
    img.onerror = () => {
      box.innerHTML = "";
      box.textContent = getInitials(friend.name);
    };
    box.appendChild(img);
  } else {
    box.textContent = getInitials(friend.name);
  }
  return box;
}

function getColorFor(name) {
  const key = name.toLowerCase();
  if (!rState.colorMap.has(key)) {
    const idx = rState.colorMap.size % PALETTE.length;
    rState.colorMap.set(key, PALETTE[idx]);
  }
  return rState.colorMap.get(key);
}

/* =========================================================
   CSV Parser
   ========================================================= */
function parseCSV(text) {
  const cleaned = text.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return [];

  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(cell.trim());
        cell = "";
      } else if (ch === "\r" && next === "\n") {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = "";
        i++;
      } else if (ch === "\n" || ch === "\r") {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = "";
      } else {
        cell += ch;
      }
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((v) => v !== ""));
}

/* =========================================================
   Data Processing and Tallies
   ========================================================= */
function loadFromCsvText(csvText) {
  const errorEl = document.getElementById("upload-error");
  errorEl.textContent = "";

  const rows = parseCSV(csvText);
  if (rows.length < 2) {
    errorEl.textContent =
      "That CSV looks empty. It needs a 'Votes' table with at least one submission.";
    return;
  }

  const headers = rows[0].map((h) => h.trim());
  const ballots = rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = (cols[i] || "").trim();
    });
    return obj;
  });

  // Check that at least one question ID from config.json appears in headers
  const matchedAny = rState.config.questions.some((q) => headers.includes(q.id));
  if (!matchedAny) {
    errorEl.textContent =
      "Couldn't find matching question IDs in that CSV. Double-check you downloaded the 'Votes' tab (not 'Check-In').";
    return;
  }

  processBallots(ballots);
}

function generateDemoBallots() {
  const friends = rState.friends.map((f) => f.name);
  const questions = rState.config.questions;
  const ballots = [];

  // Simulate realistic clustering so some questions are landslides and some are close ties
  friends.forEach((voter) => {
    const row = { "Ballot ID": "DEMO" };
    questions.forEach((q, qIdx) => {
      const eligible = friends.filter((f) => f !== voter);
      const favourite = eligible[qIdx % eligible.length];
      const runnerUp = eligible[(qIdx + 1) % eligible.length];
      const r = Math.random();
      if (r < 0.45) {
        row[q.id] = favourite;
      } else if (r < 0.72) {
        row[q.id] = runnerUp;
      } else {
        row[q.id] = eligible[Math.floor(Math.random() * eligible.length)];
      }
    });
    ballots.push(row);
  });

  processBallots(ballots);
}

function processBallots(ballots) {
  rState.ballots = ballots;
  rState.revealedSet.clear();
  rState.currentIndex = 0;

  rState.tallies = rState.config.questions.map((q) => {
    const counts = new Map();
    let totalVotes = 0;

    ballots.forEach((b) => {
      const raw = (b[q.id] || "").trim();
      if (!raw) return;
      // Canonicalize casing to config.json friend name if known
      const known = rState.friendMap.get(raw.toLowerCase());
      const name = known ? known.name : raw;
      counts.set(name, (counts.get(name) || 0) + 1);
      totalVotes++;
    });

    const entries = [...counts.entries()]
      .map(([name, votes]) => ({
        name,
        votes,
        pct: totalVotes > 0 ? (votes / totalVotes) * 100 : 0,
        color: getColorFor(name)
      }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));

    const topVotes = entries.length > 0 ? entries[0].votes : 0;
    const winners = entries.filter((e) => e.votes === topVotes && topVotes > 0);
    const runnerUpVotes =
      entries.find((e) => e.votes < topVotes)?.votes || 0;

    return {
      question: q,
      totalVotes,
      entries,
      winners,
      topVotes,
      runnerUpVotes,
      isTie: winners.length > 1
    };
  });


  switchView("presenter");
  renderSlide();
}

/* =========================================================
   Slide Rendering and chart.js
   ========================================================= */
function renderSlide() {
  const tally = rState.tallies[rState.currentIndex];
  if (!tally) return;

  const totalQ = rState.tallies.length;
  document.getElementById("slide-counter").textContent =
    `${rState.currentIndex + 1} / ${totalQ}`;
  document.getElementById("slide-progress-fill").style.width =
    `${((rState.currentIndex + 1) / totalQ) * 100}%`;

  const slideCatEl = document.getElementById("slide-category");
  slideCatEl.textContent = "";
  slideCatEl.append(
    document.createTextNode(tally.question.category || `Question ${rState.currentIndex + 1}`)
  );
  if (tally.question.isNew) {
    const badge = document.createElement("span");
    badge.className = "new-badge";
    badge.textContent = "✦ New";
    slideCatEl.append(badge);
  }
  document.getElementById("slide-question").textContent = tally.question.text;

  document.getElementById("btn-prev").disabled = rState.currentIndex === 0;
  document.getElementById("btn-next").textContent =
    rState.currentIndex === totalQ - 1 ? "Overall Awards ★" : "Next →";

  const isRevealed =
    !rState.suspenseMode || rState.revealedSet.has(rState.currentIndex);

  const curtain = document.getElementById("reveal-curtain");
  const layout = document.getElementById("results-layout");

  if (!isRevealed) {
    destroyChart();
    curtain.classList.remove("hidden");
    layout.classList.add("hidden");
  } else {
    curtain.classList.add("hidden");
    layout.classList.remove("hidden");
    renderRevealedData(tally);
  }
}

function revealCurrentSlide() {
  if (rState.revealedSet.has(rState.currentIndex)) return;
  rState.revealedSet.add(rState.currentIndex);
  renderSlide();
  fireSparkles();
}

function destroyChart() {
  if (rState.chartInstance) {
    rState.chartInstance.destroy();
    rState.chartInstance = null;
  }
}

function renderRevealedData(tally) {
  // 1. Winner Spotlight
  const labelEl = document.getElementById("winner-label");
  const avatarsEl = document.getElementById("winner-avatars");
  const namesEl = document.getElementById("winner-names");
  const statEl = document.getElementById("winner-stat");

  avatarsEl.innerHTML = "";

  if (tally.totalVotes === 0) {
    labelEl.textContent = "No Data";
    namesEl.textContent = "No votes recorded";
    statEl.textContent = "Nobody answered this question.";
  } else {
    labelEl.textContent = tally.isTie
      ? `${tally.winners.length}-Way Tie`
      : "Most Voted";

    tally.winners.forEach((w) => {
      avatarsEl.appendChild(createAvatarEl(w.name, "large"));
    });

    namesEl.textContent = tally.winners.map((w) => w.name).join(" & ");
    const pctStr = Math.round(tally.winners[0].pct);
    statEl.textContent = `${tally.topVotes} vote${tally.topVotes === 1 ? "" : "s"} (${pctStr}% of ${tally.totalVotes})`;
  }

  // 2. Ranked Breakdown List
  const listEl = document.getElementById("breakdown-list");
  listEl.innerHTML = "";

  tally.entries.forEach((entry) => {
    const isWin = entry.votes === tally.topVotes && tally.topVotes > 0;
    const row = document.createElement("div");
    row.className = "breakdown-row" + (isWin ? " is-winner" : "");

    const top = document.createElement("div");
    top.className = "breakdown-top";

    const person = document.createElement("div");
    person.className = "breakdown-person";

    const dot = document.createElement("span");
    dot.className = "swatch-dot";
    dot.style.backgroundColor = entry.color;

    const av = createAvatarEl(entry.name, "tiny");

    const nameSpan = document.createElement("span");
    nameSpan.className = "breakdown-name";
    nameSpan.textContent = entry.name;

    person.append(dot, av, nameSpan);

    const nums = document.createElement("span");
    nums.className = "breakdown-nums";
    nums.innerHTML = `<strong>${Math.round(entry.pct)}%</strong> · ${entry.votes} vote${entry.votes === 1 ? "" : "s"}`;

    top.append(person, nums);

    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.backgroundColor = entry.color;
    fill.style.width = "0%";
    track.appendChild(fill);

    row.append(top, track);
    listEl.appendChild(row);

    requestAnimationFrame(() => {
      fill.style.width = `${entry.pct}%`;
    });
  });

  // 3. Chart.js Pie / Doughnut
  destroyChart();
  const ctx = document.getElementById("chart-canvas").getContext("2d");

  if (tally.totalVotes === 0) return;

  rState.chartInstance = new Chart(ctx, {
    type: rState.chartType,
    data: {
      labels: tally.entries.map((e) => e.name),
      datasets: [
        {
          data: tally.entries.map((e) => e.votes),
          backgroundColor: tally.entries.map((e) => e.color),
          borderColor: "rgba(11, 14, 26, 0.9)",
          borderWidth: 3,
          hoverOffset: 10
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2),
      cutout: rState.chartType === "doughnut" ? "54%" : "0%",
      animation: {
        animateRotate: true,
        animateScale: true,
        duration: 820,
        easing: "easeOutQuart"
      },
      layout: {
        padding: 10
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "rgba(15, 18, 34, 0.94)",
          titleColor: "#f7df9c",
          bodyColor: "#faf6ee",
          borderColor: "rgba(230, 194, 114, 0.4)",
          borderWidth: 1,
          padding: 12,
          cornerRadius: 12,
          callbacks: {
            label: (item) => {
              const v = item.raw;
              const pct = Math.round((v / tally.totalVotes) * 100);
              return ` ${v} vote${v === 1 ? "" : "s"} (${pct}%)`;
            }
          }
        },
        datalabels: {
          color: "#ffffff",
          font: {
            family: "Plus Jakarta Sans, sans-serif",
            weight: "700",
            size: 13
          },
          textStrokeColor: "rgba(7, 8, 17, 0.72)",
          textStrokeWidth: 3,
          formatter: (val) => {
            const pct = Math.round((val / tally.totalVotes) * 100);
            return pct >= 6 ? `${pct}%` : "";
          }
        }
      }
    }
  });
}

/* =========================================================
   PNG Export
   ========================================================= */
function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 3) {
  const words = text.split(/\s+/);
  let line = "";
  let lines = [];

  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  lines = lines.slice(0, maxLines);

  lines.forEach((l, idx) => {
    ctx.fillText(l, x, y + idx * lineHeight);
  });
  return y + lines.length * lineHeight;
}

function exportCurrentPng(fullSlide = false) {
  const tally = rState.tallies[rState.currentIndex];
  if (!tally || tally.totalVotes === 0) return;

  // Ensure chart is revealed & drawn before exporting
  if (!rState.chartInstance) {
    rState.revealedSet.add(rState.currentIndex);
    renderSlide();
  }

  const chartCanvas = document.getElementById("chart-canvas");
  const W = 1600;
  const H = 900;
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const ctx = out.getContext("2d");

  if (fullSlide) {
    // Midnight Awards gradient backdrop
    const bg = ctx.createRadialGradient(W * 0.25, H * 0.2, 60, W * 0.5, H * 0.5, W * 0.85);
    bg.addColorStop(0, "#1c1a38");
    bg.addColorStop(0.55, "#0d0f20");
    bg.addColorStop(1, "#070811");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle champagne glow
    const glow = ctx.createRadialGradient(W * 0.8, H * 0.2, 20, W * 0.8, H * 0.2, 520);
    glow.addColorStop(0, "rgba(230, 194, 114, 0.16)");
    glow.addColorStop(1, "rgba(230, 194, 114, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Subtle inner frame
    ctx.strokeStyle = "rgba(230, 194, 114, 0.28)";
    ctx.lineWidth = 2;
    ctx.strokeRect(44, 44, W - 88, H - 88);

    // Category eyebrow
    ctx.fillStyle = "#E6C272";
    ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(
      (tally.question.category || `QUESTION ${rState.currentIndex + 1}`).toUpperCase(),
      W / 2,
      115
    );

    // Question title
    ctx.fillStyle = "#FAF6EE";
    ctx.font = '700 44px "Playfair Display", Georgia, serif';
    wrapText(ctx, tally.question.text, W / 2, 175, W - 220, 54, 2);
  }

  // Draw Pie / Doughnut Chart on left
  const chartSize = fullSlide ? 510 : 680;
  const chartX = fullSlide ? 140 : 90;
  const chartY = fullSlide ? 290 : (H - chartSize) / 2;
  ctx.drawImage(chartCanvas, chartX, chartY, chartSize, chartSize);

  // Draw Clean Legend on right
  const legendX = fullSlide ? 760 : 860;
  let legendY = fullSlide ? 320 : 170;
  ctx.textAlign = "left";

  if (fullSlide) {
    const winTitle = tally.isTie ? "TIED WINNERS" : "WINNER";
    ctx.fillStyle = "#E6C272";
    ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(winTitle, legendX, legendY);

    ctx.fillStyle = "#F7DF9C";
    ctx.font = '700 40px "Playfair Display", Georgia, serif';
    ctx.fillText(
      tally.winners.map((w) => w.name).join(" & "),
      legendX,
      legendY + 46
    );
    legendY += 105;
  }

  const maxRows = Math.min(tally.entries.length, 10);
  const rowGap = maxRows > 7 ? 48 : 58;

  tally.entries.slice(0, maxRows).forEach((entry) => {
    // Colour swatch dot
    ctx.beginPath();
    ctx.arc(legendX + 12, legendY - 8, 11, 0, Math.PI * 2);
    ctx.fillStyle = entry.color;
    ctx.fill();

    // Name
    ctx.fillStyle = "#FAF6EE";
    ctx.font = '600 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(entry.name, legendX + 42, legendY);

    // Votes + %
    const pct = Math.round(entry.pct);
    ctx.fillStyle = "#E6C272";
    ctx.font = '700 26px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = "right";
    ctx.fillText(`${pct}% (${entry.votes})`, W - 110, legendY);
    ctx.textAlign = "left";

    legendY += rowGap;
  });

  // Trigger download
  const link = document.createElement("a");
  const slug = tally.question.id || `q${rState.currentIndex + 1}`;
  link.download = `LDS2_${slug}_${fullSlide ? "slide" : "chart"}.png`;
  link.href = out.toDataURL("image/png");
  link.click();
}

/* =========================================================
   Overall Awards Area
   ========================================================= */
function renderAwardsDashboard() {
  const totalBallots = rState.ballots.length;
  const totalQuestions = rState.tallies.length;
  const totalVotesCast = rState.tallies.reduce((sum, t) => sum + t.totalVotes, 0);
  const tieCount = rState.tallies.filter((t) => t.isTie).length;

  // Per-friend aggregates
  const stats = new Map();
  const ensure = (name) => {
    if (!stats.has(name)) {
      stats.set(name, { name, wins: 0, totalVotes: 0, color: getColorFor(name) });
    }
    return stats.get(name);
  };
  rState.friends.forEach((f) => ensure(f.name));

  let biggestLandslide = null;
  let closestWin = null;

  rState.tallies.forEach((t) => {
    if (t.totalVotes === 0) return;

    t.entries.forEach((e) => {
      ensure(e.name).totalVotes += e.votes;
    });

    t.winners.forEach((w) => {
      ensure(w.name).wins += 1;
    });

    const topPct = t.winners[0].pct;
    if (!t.isTie && (!biggestLandslide || topPct > biggestLandslide.pct)) {
      biggestLandslide = {
        winner: t.winners[0].name,
        pct: topPct,
        votes: t.topVotes,
        total: t.totalVotes,
        question: t.question.text
      };
    }

    if (t.entries.length >= 2) {
      const margin = t.topVotes - t.runnerUpVotes;
      if (
        !closestWin ||
        margin < closestWin.margin ||
        (margin === closestWin.margin && t.winners.length > closestWin.winners.length)
      ) {
        closestWin = {
          margin,
          isTie: t.isTie,
          winners: t.winners.map((w) => w.name),
          runnerUp: t.entries[1].name,
          topVotes: t.topVotes,
          runnerUpVotes: t.entries[1].votes,
          question: t.question.text
        };
      }
    }
  });

  const sortedByWins = [...stats.values()].sort(
    (a, b) => b.wins - a.wins || b.totalVotes - a.totalVotes
  );
  const sortedByVotes = [...stats.values()].sort(
    (a, b) => b.totalVotes - a.totalVotes
  );

  // 1. Headline Stats Tiles
  const statsGrid = document.getElementById("awards-stats-grid");
  statsGrid.innerHTML = `
    <div class="stat-tile"><span class="stat-val">${totalBallots}</span><span class="stat-lbl">Ballots Cast</span></div>
    <div class="stat-tile"><span class="stat-val">${totalQuestions}</span><span class="stat-lbl">Questions</span></div>
    <div class="stat-tile"><span class="stat-val">${totalVotesCast}</span><span class="stat-lbl">Total Votes</span></div>
    <div class="stat-tile"><span class="stat-val">${tieCount}</span><span class="stat-lbl">Tied Questions</span></div>
  `;

  // 2. Superlative Cards
  const supGrid = document.getElementById("awards-superlatives");
  supGrid.innerHTML = "";

  const makeSupCard = (title, personName, desc) => {
    const card = document.createElement("div");
    card.className = "superlative-card";

    const t = document.createElement("span");
    t.className = "superlative-title";
    t.textContent = title;

    const main = document.createElement("div");
    main.className = "superlative-main";
    if (personName) main.appendChild(createAvatarEl(personName, "mini"));
    const nm = document.createElement("span");
    nm.className = "superlative-name";
    nm.textContent = personName || "—";
    main.appendChild(nm);

    const d = document.createElement("p");
    d.className = "superlative-desc";
    d.textContent = desc;

    card.append(t, main, d);
    supGrid.appendChild(card);
  };

  if (sortedByWins[0]) {
    makeSupCard(
      "👑 Most Category Wins",
      sortedByWins[0].name,
      `Took 1st place (including ties) on ${sortedByWins[0].wins} out of ${totalQuestions} questions.`
    );
  }

  if (sortedByVotes[0]) {
    makeSupCard(
      "✦ Most Voted Overall",
      sortedByVotes[0].name,
      `Collected ${sortedByVotes[0].totalVotes} total votes across the entire survey.`
    );
  }

  if (biggestLandslide) {
    makeSupCard(
      "Biggest Landslide",
      biggestLandslide.winner,
      `${Math.round(biggestLandslide.pct)}% (${biggestLandslide.votes}/${biggestLandslide.total}) on "${biggestLandslide.question}"`
    );
  }

  if (closestWin) {
    const headline = closestWin.isTie
      ? closestWin.winners.join(" & ")
      : `${closestWin.winners[0]} vs ${closestWin.runnerUp}`;
    const desc = closestWin.isTie
      ? `Dead heat (${closestWin.topVotes} votes each) on "${closestWin.question}"`
      : `Won by just ${closestWin.margin} vote (${closestWin.topVotes}–${closestWin.runnerUpVotes}) on "${closestWin.question}"`;
    makeSupCard("Closest Finish", headline, desc);
  }

  // 3. Leaderboard
  const lb = document.getElementById("awards-leaderboard");
  lb.innerHTML = "";
  const maxWins = Math.max(1, sortedByWins[0]?.wins || 1);

  sortedByWins.forEach((p, idx) => {
    const row = document.createElement("div");
    row.className = "leader-row";

    const rank = document.createElement("span");
    rank.className = "leader-rank";
    rank.textContent = `#${idx + 1}`;

    const av = createAvatarEl(p.name, "mini");

    const col = document.createElement("div");
    col.className = "leader-bar-col";

    const top = document.createElement("div");
    top.className = "leader-top";
    top.innerHTML = `<span>${p.name}</span><span class="leader-score"><strong>${p.wins}</strong> win${p.wins === 1 ? "" : "s"} · ${p.totalVotes} total votes</span>`;

    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.backgroundColor = p.color;
    fill.style.width = `${(p.wins / maxWins) * 100}%`;
    track.appendChild(fill);

    col.append(top, track);
    row.append(rank, av, col);
    lb.appendChild(row);
  });

  switchView("awards");
}

/* =========================================================
   Question Jumping
   ========================================================= */
function openSlideMap() {
  const search = document.getElementById("map-search");
  search.value = "";
  renderSlideMapList("");
  modalSlideMap.classList.add("open");
  modalSlideMap.setAttribute("aria-hidden", "false");
  search.focus();
}

function closeSlideMap() {
  modalSlideMap.classList.remove("open");
  modalSlideMap.setAttribute("aria-hidden", "true");
}

function renderSlideMapList(query) {
  const list = document.getElementById("slide-map-list");
  list.innerHTML = "";
  const qLower = query.trim().toLowerCase();

  rState.tallies.forEach((t, idx) => {
    const hay = `${idx + 1} ${t.question.category || ""} ${t.question.text}`.toLowerCase();
    if (qLower && !hay.includes(qLower)) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "slide-map-row" + (idx === rState.currentIndex ? " current" : "");

    const qSpan = document.createElement("span");
    qSpan.className = "slide-map-q";
    qSpan.textContent = `${idx + 1}. ${t.question.text}`;

    const winSpan = document.createElement("span");
    winSpan.className = "slide-map-win";
    const shown = !rState.suspenseMode || rState.revealedSet.has(idx);
    winSpan.textContent = shown
      ? (t.winners.map((w) => w.name).join(" & ") || "—")
      : "Hidden";

    btn.append(qSpan, winSpan);
    btn.addEventListener("click", () => {
      rState.currentIndex = idx;
      closeSlideMap();
      renderSlide();
    });
    list.appendChild(btn);
  });
}

/* =========================================================
   Congratulation Sparkles
   ========================================================= */
function fireSparkles() {
  const layer = document.getElementById("sparkle-layer");
  const colors = ["#F7DF9C", "#E6C272", "#FFFFFF", "#C084FC", "#F472B6"];

  for (let i = 0; i < 32; i++) {
    const p = document.createElement("span");
    p.className = "sparkle";
    const angle = (Math.PI * 2 * i) / 32 + (Math.random() - 0.5) * 0.25;
    const dist = 90 + Math.random() * 210;
    p.style.left = "50%";
    p.style.top = "48%";
    p.style.backgroundColor = colors[i % colors.length];
    p.style.setProperty("--tx", `${Math.cos(angle) * dist}px`);
    p.style.setProperty("--ty", `${Math.sin(angle) * dist - 40}px`);
    p.style.setProperty("--rot", `${(Math.random() - 0.5) * 540}deg`);
    layer.appendChild(p);
    setTimeout(() => p.remove(), 1200);
  }
}

/* =========================================================
   Events and Initialisation
   ========================================================= */
function wireResultsEvents() {
  const dropZone = document.getElementById("drop-zone");
  const fileInput = document.getElementById("csv-file-input");

  const handleFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => loadFromCsvText(String(e.target.result || ""));
    reader.readAsText(file);
  };

  fileInput.addEventListener("change", (e) => handleFile(e.target.files[0]));

  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("drag-over");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("drag-over");
    handleFile(e.dataTransfer.files[0]);
  });

  //document.getElementById("btn-load-demo").addEventListener("click", generateDemoBallots);
  document.getElementById("btn-reveal").addEventListener("click", revealCurrentSlide);

  document.getElementById("btn-prev").addEventListener("click", () => {
    if (rState.currentIndex > 0) {
      rState.currentIndex--;
      renderSlide();
    }
  });

  document.getElementById("btn-next").addEventListener("click", () => {
    if (rState.currentIndex < rState.tallies.length - 1) {
      rState.currentIndex++;
      renderSlide();
    } else {
      renderAwardsDashboard();
    }
  });

  document.getElementById("btn-export-slide").addEventListener("click", () => exportCurrentPng(true));

  document.getElementById("btn-back-to-slides").addEventListener("click", () => {
    switchView("presenter");
    renderSlide();
  });

  document.getElementById("btn-change-csv").addEventListener("click", () => {
    fileInput.value = "";
    switchView("upload");
  });

  document.getElementById("btn-fullscreen").addEventListener("click", () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  });

  document.getElementById("btn-map").addEventListener("click", openSlideMap);
  document.getElementById("btn-close-slide-map").addEventListener("click", closeSlideMap);
  modalSlideMap.addEventListener("click", (e) => {
    if (e.target === modalSlideMap) closeSlideMap();
  });
  document.getElementById("map-search").addEventListener("input", (e) => {
    renderSlideMapList(e.target.value);
  });

  // Presentation Keyboard Shortcuts
  document.addEventListener("keydown", (e) => {
    if (!views.presenter.classList.contains("active")) return;
    if (modalSlideMap.classList.contains("open")) {
      if (e.key === "Escape") closeSlideMap();
      return;
    }

    if (e.key === " " || e.key === "Enter") {
      if (rState.suspenseMode && !rState.revealedSet.has(rState.currentIndex)) {
        e.preventDefault();
        revealCurrentSlide();
      }
    } else if (e.key === "ArrowRight") {
      if (rState.currentIndex < rState.tallies.length - 1) {
        rState.currentIndex++;
        renderSlide();
      }
    } else if (e.key === "ArrowLeft") {
      if (rState.currentIndex > 0) {
        rState.currentIndex--;
        renderSlide();
      }
    } else if (e.key.toLowerCase() === "m") {
      openSlideMap();
    } else if (e.key.toLowerCase() === "f") {
      document.getElementById("btn-fullscreen").click();
    }
  });
}

async function initResults() {
  const res = await fetch("./config.json");
  rState.config = await res.json();

  rState.friends = rState.config.friends.map((f) =>
    typeof f === "string" ? { name: f, avatar: "" } : f
  );

  rState.friends.forEach((f, idx) => {
    rState.friendMap.set(f.name.toLowerCase(), f);
    rState.colorMap.set(f.name.toLowerCase(), PALETTE[idx % PALETTE.length]);
  });

  document.title = `${rState.config.title} — Results`;
  document.getElementById("res-title").textContent = rState.config.title;
  document.getElementById("res-logo").src = rState.config.logoPath;

  wireResultsEvents();
}

initResults();