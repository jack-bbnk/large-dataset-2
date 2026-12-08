const STORAGE_KEY = "lds2_progress_v1";

const state = {
  config: null,
  voter: null,
  pendingVoter: null,
  votedFriends: new Set(),
  votedReady: Promise.resolve(),
  currentIndex: 0,
  answers: {},
  activeScreen: "intro",
  isTransitioning: false,
  introTimers: []
};

const screens = {
  intro: document.getElementById("screen-intro"),
  resume: document.getElementById("screen-resume"),
  voter: document.getElementById("screen-voter"),
  quiz: document.getElementById("screen-quiz"),
  submit: document.getElementById("screen-submit"),
  done: document.getElementById("screen-done")
};

const modalConfirm = document.getElementById("modal-confirm-voter");
const modalMap = document.getElementById("modal-map");


function getFriendsList() {
  return state.config.friends.map((f) =>
    typeof f === "string" ? { name: f, avatar: "" } : f
  );
}

function findFriend(name) {
  return getFriendsList().find((f) => f.name === name) || { name, avatar: "" };
}

function getInitials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
}

function renderAvatarInto(container, friend) {
  container.innerHTML = "";
  if (friend.avatar) {
    const img = document.createElement("img");
    img.src = friend.avatar;
    img.alt = friend.name;
    img.onerror = () => {
      container.innerHTML = "";
      container.textContent = getInitials(friend.name);
    };
    container.appendChild(img);
  } else {
    container.textContent = getInitials(friend.name);
  }
}

/* Lowkey also used AI for the progress saving i didnt even consider it possible */
function saveProgress() {
  if (!state.voter) return;
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      voter: state.voter,
      currentIndex: state.currentIndex,
      answers: state.answers
    })
  );
}

function loadSavedProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const validVoter = getFriendsList().some((f) => f.name === parsed.voter);
    return validVoter ? parsed : null;
  } catch {
    return null;
  }
}

function clearProgress() {
  localStorage.removeItem(STORAGE_KEY);
}

async function fetchVotedFriends() {
    const url = state.config?.scriptUrl;
    if(!url) return;

    try{
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        const res = await fetch(url, { method: "GET", signal: controller.signal });
        clearTimeout(timeout);

        const data = await res.json();
        if(data.ok && Array.isArray(data.voted)){
            state.votedFriends = new Set(data.voted.map((n) => n.toLowerCase()));
            renderVoterGrid();
        }
    } catch(err) {
        console.warn("Could not fetch voted list: ", err);
    }
}

function hasAlreadyVoted(name){
    return state.votedFriends.has(String(name).trim().toLowerCase());
}

/* --- Forward-Zoom Screen Transition --- */
function transitionToScreen(targetName) {
  if (state.activeScreen === targetName) return;

  const fromEl = screens[state.activeScreen];
  const toEl = screens[targetName];
  state.activeScreen = targetName;

  if (targetName !== "intro") musicPlayer.showBar();

  fromEl.classList.remove("active", "entering");
  fromEl.classList.add("leaving");

  setTimeout(() => {
    toEl.classList.remove("leaving");
    toEl.classList.add("entering");
  }, 240);

  setTimeout(() => {
    fromEl.classList.remove("leaving");
  }, 380);

  setTimeout(() => {
    toEl.classList.remove("entering");
    toEl.classList.add("active");
  }, 720);
}

/* --- Intro Sequence --- */
function runIntroSequence() {
  const introBox = document.getElementById("intro-content");

  const finishIntro = async () => {
    state.introTimers.forEach(clearTimeout);
    state.introTimers = [];

    // Wait briefly if the background check hasn't quite returned yet
    await Promise.race([
      state.votedReady,
      new Promise((resolve) => setTimeout(resolve, 1500))
    ]);

    renderVoterGrid();

    const saved = loadSavedProgress();
    if (saved && !hasAlreadyVoted(saved.voter)) {
      populateResumeScreen(saved);
      transitionToScreen("resume");
    } else {
      if (saved && hasAlreadyVoted(saved.voter)) clearProgress();
      transitionToScreen("voter");
    }
  };

  state.introTimers.push(
    setTimeout(() => introBox.classList.add("phase-logo"), 180)
  );
  state.introTimers.push(
    setTimeout(() => introBox.classList.add("phase-text"), 1050)
  );
  state.introTimers.push(setTimeout(finishIntro, 3100));

  screens.intro.addEventListener("click", finishIntro, { once: true });
}

function populateResumeScreen(saved) {
  const friend = findFriend(saved.voter);
  renderAvatarInto(document.getElementById("resume-avatar"), friend);
  document.getElementById("resume-heading").textContent = `Sup ${friend.name}`;

  const answeredCount = Object.keys(saved.answers || {}).length;
  const total = state.config.questions.length;
  document.getElementById("resume-meta").textContent =
    `You've answered ${answeredCount} of ${total} questions.`;

  document.getElementById("btn-resume-continue").onclick = () => {
    state.voter = saved.voter;
    state.answers = saved.answers || {};
    state.currentIndex = Math.min(saved.currentIndex || 0, total - 1);
    renderQuestion();
    transitionToScreen("quiz");
  };

  document.getElementById("btn-resume-reset").onclick = () => {
    clearProgress();
    state.voter = null;
    state.answers = {};
    state.currentIndex = 0;
    transitionToScreen("voter");
  };
}

/* --- Voter Selection + Rounded-Square PFP Confirmation --- */
function renderVoterGrid() {
  const grid = document.getElementById("voter-grid");
  grid.innerHTML = "";

  getFriendsList().forEach((friend) => {
    const voted = hasAlreadyVoted(friend.name);
    const btn = document.createElement("button");
    btn.className = "option-btn" + (voted ? " already-voted" : "");
    btn.type = "button";
    btn.disabled = voted;

    const left = document.createElement("div");
    left.className = "option-left";

    const avatar = document.createElement("div");
    avatar.className = "avatar-square mini";
    renderAvatarInto(avatar, friend);

    const label = document.createElement("span");
    label.textContent = friend.name;

    left.append(avatar, label);
    btn.appendChild(left);

    if (voted) {
      const badge = document.createElement("span");
      badge.className = "voted-badge";
      badge.textContent = "Voted";
      btn.appendChild(badge);
    } else {
      btn.addEventListener("click", () => openVoterConfirm(friend));
    }

    grid.appendChild(btn);
  });
}

function openVoterConfirm(friend) {
  state.pendingVoter = friend;
  renderAvatarInto(document.getElementById("confirm-avatar"), friend);
  document.getElementById("confirm-voter-name").textContent = friend.name;
  modalConfirm.classList.add("open");
  modalConfirm.setAttribute("aria-hidden", "false");
}

function closeVoterConfirm() {
  modalConfirm.classList.remove("open");
  modalConfirm.setAttribute("aria-hidden", "true");
  state.pendingVoter = null;
}

/* --- Questions and Forward/Back Zoom Transitions --- */
function renderQuestion() {
  const { questions, hideSelfFromOptions = true } = state.config;
  const question = questions[state.currentIndex];
  const answeredCount = Object.keys(state.answers).length;

  document.getElementById("question-counter").textContent =
    `${state.currentIndex + 1} / ${questions.length}`;
  document.getElementById("progress-fill").style.width =
    `${(answeredCount / questions.length) * 100}%`;

  const catEl = document.getElementById("question-category");
  catEl.textContent = "";
  catEl.append(
    document.createTextNode(question.category || `Question ${state.currentIndex + 1}`)
  );
  if (question.isNew) {
    const badge = document.createElement("span");
    badge.className = "new-badge";
    badge.textContent = "✦ New";
    catEl.append(badge);
  }
  document.getElementById("question-text").textContent = question.text;
  document.getElementById("cheeky-toast").textContent = "";

  const grid = document.getElementById("answer-grid");
  grid.innerHTML = "";

  const friends = hideSelfFromOptions
    ? getFriendsList().filter((f) => f.name !== state.voter)
    : getFriendsList();

  friends.forEach((friend) => {
    const isSelf = friend.name === state.voter;
    const btn = document.createElement("button");
    btn.className = "option-btn";
    btn.type = "button";

    if (isSelf) btn.classList.add("self-locked");
    if (state.answers[question.id] === friend.name) btn.classList.add("selected");

    const avatar = document.createElement("div");
    avatar.className = "avatar-square mini";
    renderAvatarInto(avatar, friend);

    const label = document.createElement("span");
    label.textContent = friend.name;

    btn.append(avatar, label);
    btn.addEventListener("click", () => {
      if (isSelf) {
        btn.classList.remove("shake");
        void btn.offsetWidth;
        btn.classList.add("shake");
        document.getElementById("cheeky-toast").textContent =
          "Don't vote for yourself you fucking narcissist (or masochist).";
        return;
      }
      handleVote(question.id, friend.name, btn);
    });

    grid.appendChild(btn);
  });
}

function swapQuestionWithZoom(newIndex, direction = "forward") {
  if (state.isTransitioning) return;
  state.isTransitioning = true;

  const stageEl = document.getElementById("question-stage");
  const exitClass = direction === "forward" ? "q-exit-forward" : "q-exit-back";
  const enterClass = direction === "forward" ? "q-enter-forward" : "q-enter-back";

  stageEl.classList.add(exitClass);

  setTimeout(() => {
    state.currentIndex = newIndex;
    saveProgress();
    renderQuestion();

    stageEl.classList.remove(exitClass);
    stageEl.classList.add(enterClass);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        stageEl.classList.remove(enterClass);
        setTimeout(() => {
          state.isTransitioning = false;
        }, 180);
      });
    });
  }, 190);
}

function handleVote(questionId, chosenName, clickedBtn) {
  if (state.isTransitioning) return;

  state.answers[questionId] = chosenName;
  saveProgress();

  document
    .querySelectorAll("#answer-grid .option-btn")
    .forEach((b) => b.classList.remove("selected"));
  clickedBtn.classList.add("selected");

  const total = state.config.questions.length;
  document.getElementById("progress-fill").style.width =
    `${(Object.keys(state.answers).length / total) * 100}%`;

  setTimeout(() => {
    if (state.currentIndex < total - 1) {
      swapQuestionWithZoom(state.currentIndex + 1, "forward");
    } else {
      renderReviewScreen();
      transitionToScreen("submit");
    }
  }, 160);
}

/* --- Question Navigator --- */
function openQuestionMap() {
  const grid = document.getElementById("map-grid");
  grid.innerHTML = "";

  state.config.questions.forEach((q, idx) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "map-tile";
    tile.textContent = idx + 1;

    if (state.answers[q.id]) tile.classList.add("answered");
    if (idx === state.currentIndex) tile.classList.add("current");

    tile.addEventListener("click", () => {
      closeQuestionMap();
      if (idx !== state.currentIndex) {
        const dir = idx > state.currentIndex ? "forward" : "back";
        swapQuestionWithZoom(idx, dir);
      }
    });

    grid.appendChild(tile);
  });

  modalMap.classList.add("open");
  modalMap.setAttribute("aria-hidden", "false");
}

function closeQuestionMap() {
  modalMap.classList.remove("open");
  modalMap.setAttribute("aria-hidden", "true");
}

/* --- Final Review Screen --- */
function renderReviewScreen() {
  const list = document.getElementById("review-list");
  list.innerHTML = "";

  const questions = state.config.questions;
  const missingIndices = [];

  questions.forEach((q, idx) => {
    const ans = state.answers[q.id];
    if (!ans) missingIndices.push(idx);

    const row = document.createElement("button");
    row.type = "button";
    row.className = "review-row";

    const qSpan = document.createElement("span");
    qSpan.className = "review-q";
    qSpan.textContent = `${idx + 1}. ${q.text}`;

    const aSpan = document.createElement("span");
    aSpan.className = ans ? "review-a" : "review-a missing";
    aSpan.textContent = ans || "Unanswered";

    row.append(qSpan, aSpan);
    row.addEventListener("click", () => {
      state.currentIndex = idx;
      renderQuestion();
      transitionToScreen("quiz");
    });

    list.appendChild(row);
  });

  const summary = document.getElementById("submit-summary");
  const fixBtn = document.getElementById("btn-fix-missing");
  const submitBtn = document.getElementById("btn-submit");

  if (missingIndices.length > 0) {
    summary.textContent = `You have ${missingIndices.length} unanswered question${missingIndices.length > 1 ? "s" : ""}. Tap any row below to edit.`;
    fixBtn.textContent = `Jump to Question ${missingIndices[0] + 1}`;
    fixBtn.classList.remove("hidden");
    fixBtn.onclick = () => {
      state.currentIndex = missingIndices[0];
      renderQuestion();
      transitionToScreen("quiz");
    };
    submitBtn.disabled = true;
    submitBtn.style.opacity = "0.45";
  } else {
    summary.textContent = `All ${questions.length} questions answered. Select a row if you want to change an answer.\n You CANNOT change your answers once you submit.`;
    fixBtn.classList.add("hidden");
    submitBtn.disabled = false;
    submitBtn.style.opacity = "1";
  }
}

/* --- Events & Init --- */
function wireEvents() {
  document.getElementById("btn-voter-confirm").addEventListener("click", () => {
    if (!state.pendingVoter) return;
    state.voter = state.pendingVoter.name;
    state.currentIndex = 0;
    state.answers = {};
    saveProgress();
    closeVoterConfirm();
    renderQuestion();
    transitionToScreen("quiz");
  });

  document.getElementById("btn-voter-cancel").addEventListener("click", closeVoterConfirm);
  modalConfirm.addEventListener("click", (e) => {
    if (e.target === modalConfirm) closeVoterConfirm();
  });

  document.getElementById("btn-back").addEventListener("click", () => {
    if (state.currentIndex > 0) {
      swapQuestionWithZoom(state.currentIndex - 1, "back");
    } else {
      transitionToScreen("voter");
    }
  });

  document.getElementById("btn-open-map").addEventListener("click", openQuestionMap);
  document.getElementById("btn-close-map").addEventListener("click", closeQuestionMap);
  modalMap.addEventListener("click", (e) => {
    if (e.target === modalMap) closeQuestionMap();
  });

  document.getElementById("btn-review-back").addEventListener("click", () => {
    renderQuestion();
    transitionToScreen("quiz");
  });

  document.getElementById("btn-submit").addEventListener("click", async () => {
    const submitBtn = document.getElementById("btn-submit");
    const statusEl = document.getElementById("submit-status");
    const url = state.config.scriptUrl;

    const payload = {
      voter: state.voter,
      questionIds: state.config.questions.map((q) => q.id),
      answers: state.answers
    };

    if (!url) {
      console.log("No scriptUrl configured — local dry run:", payload);
      clearProgress();
      transitionToScreen("done");
      return;
    }

    submitBtn.disabled = true;
    const originalLabel = submitBtn.textContent;
    submitBtn.textContent = "Securing Votes...";
    if (statusEl) statusEl.textContent = "";

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });

      const result = await res.json();

      if (result.ok) {
        state.votedFriends.add(state.voter.toLowerCase());
        clearProgress();
        transitionToScreen("done");
        return;
      }

      if (result.error === "ALREADY_VOTED") {
        if (statusEl) {
          statusEl.textContent =
            "Looks like votes have already been submitted under your name.";
        }
        state.votedFriends.add(state.voter.toLowerCase());
        clearProgress();
      } else {
        throw new Error(result.error || "Unknown server error");
      }
    } catch (err) {
      console.error(err);
      if (statusEl) {
        statusEl.textContent =
          "Couldn't reach the server—check your connection and tap submit again.";
      }
      submitBtn.disabled = false;
      submitBtn.textContent = originalLabel;
    }
  });

  // Desktop keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (state.activeScreen !== "quiz" || modalMap.classList.contains("open")) return;
    if (e.key === "ArrowLeft" && state.currentIndex > 0) {
      swapQuestionWithZoom(state.currentIndex - 1, "back");
    } else if (
      e.key === "ArrowRight" &&
      state.currentIndex < state.config.questions.length - 1 &&
      state.answers[state.config.questions[state.currentIndex].id]
    ) {
      swapQuestionWithZoom(state.currentIndex + 1, "forward");
    }
  });
}


/* =========================================================
   SHUFFLED BACKGROUND MUSIC PLAYER
   ========================================================= */
const musicPlayer = {
  audio: new Audio(),
  queue: [],
  index: 0,
  currentSrc: null,
  isPlaying: false,
  userPaused: false,
  targetVolume: 0.25,
  fadeTimer: null,
  hideTimer: null,
  unlockHandler: null,

  shuffle(list, avoidFirstSrc = null) {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    if (avoidFirstSrc && arr.length > 1 && arr[0].src === avoidFirstSrc) {
      [arr[0], arr[1]] = [arr[1], arr[0]];
    }
    return arr;
  },

  init(tracks) {
    const bar = document.getElementById("music-bar");
    const tab = document.getElementById("btn-music-tab");
    if (!bar || !Array.isArray(tracks) || tracks.length === 0) {
      if (bar) bar.style.display = "none";
      if (tab) tab.style.display = "none";
      return;
    }

    this.tracks = tracks;
    this.queue = this.shuffle(tracks);
    this.index = 0;
    this.audio.preload = "auto";
    this.audio.volume = 0;

    // Pre-assign first track so play() fires synchronously on the first real tap
    this.currentSrc = this.queue[0].src;
    this.audio.src = this.currentSrc;

    this.audio.addEventListener("ended", () => this.next(true));
    this.audio.addEventListener("error", () => {
      if (this.tracks.length > 1) this.next(true);
    });

    document.getElementById("btn-music-toggle").addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggle();
    });

    document.getElementById("btn-music-next").addEventListener("click", (e) => {
      e.stopPropagation();
      this.userPaused = false;
      this.next(true);
    });

    if (tab) {
      tab.addEventListener("click", (e) => {
        e.stopPropagation();
        this.peek(5000);
      });
    }

    // Stays armed across clicks until mobile browser audio actually unlocks
    this.unlockHandler = () => {
      if (!this.isPlaying && !this.userPaused) {
        this.playCurrent();
      }
    };
    document.addEventListener("click", this.unlockHandler);
    document.addEventListener("keydown", this.unlockHandler);

    this.updateUI();
  },

  clearUnlockListeners() {
    if (!this.unlockHandler) return;
    document.removeEventListener("click", this.unlockHandler);
    document.removeEventListener("keydown", this.unlockHandler);
    this.unlockHandler = null;
  },

  peek(duration = 4000) {
    const bar = document.getElementById("music-bar");
    if (!bar) return;

    bar.classList.remove("collapsed");
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      bar.classList.add("collapsed");
    }, duration);
  },

  showBar() {
    const bar = document.getElementById("music-bar");
    if (!bar) return;
    bar.classList.remove("hidden-intro");
    this.peek(4000);
  },

  fadeIn() {
    clearInterval(this.fadeTimer);
    this.audio.volume = 0;
    const step = this.targetVolume / 18;
    this.fadeTimer = setInterval(() => {
      if (this.audio.volume + step >= this.targetVolume) {
        this.audio.volume = this.targetVolume;
        clearInterval(this.fadeTimer);
      } else {
        this.audio.volume += step;
      }
    }, 50);
  },

  async playCurrent() {
    const track = this.queue[this.index];
    if (!track) return;

    if (this.currentSrc !== track.src) {
      this.currentSrc = track.src;
      this.audio.src = track.src;
    }

    try {
      await this.audio.play();
      this.isPlaying = true;
      this.clearUnlockListeners();
      this.fadeIn();
    } catch {
      this.isPlaying = false;
    }
    this.updateUI();
    if (this.isPlaying) this.peek(4000);
  },

  toggle() {
    if (this.isPlaying) {
      this.userPaused = true;
      this.audio.pause();
      this.isPlaying = false;
      this.updateUI();
      this.peek(4000);
    } else {
      this.userPaused = false;
      this.playCurrent();
    }
  },

  next(autoPlay = true) {
    const lastSrc = this.queue[this.index]?.src;
    this.index++;
    if (this.index >= this.queue.length) {
      this.queue = this.shuffle(this.tracks, lastSrc);
      this.index = 0;
    }
    if (autoPlay) {
      this.playCurrent();
    } else {
      this.updateUI();
    }
  },

  updateUI() {
    const bar = document.getElementById("music-bar");
    const toggleBtn = document.getElementById("btn-music-toggle");
    const textEl = document.getElementById("music-now-playing");
    const track = this.queue[this.index];

    if (!bar || !track) return;

    const label = track.artist
      ? `${track.title} — ${track.artist}`
      : track.title;

    bar.classList.toggle("playing", this.isPlaying);
    toggleBtn.textContent = this.isPlaying ? "❚❚" : "▶";
    textEl.textContent = this.isPlaying
      ? `Now playing: ${label}`
      : this.userPaused
        ? `Paused · ${label}`
        : `Tap to play · ${label}`;
  }
};


async function init() {
  const res = await fetch("./config.json");
  state.config = await res.json();

  document.title = state.config.title;
  document.getElementById("app-title").textContent = state.config.title;
  document.getElementById("app-subtitle").textContent = state.config.subtitle || "";
  document.getElementById("app-logo").src = state.config.logoPath;

  renderVoterGrid();
  wireEvents();
  musicPlayer.init(state.config.music);

  //Runs in parallel during the intro animation so there's zero wait
  state.votedReady = fetchVotedFriends();
  runIntroSequence();
}

init();