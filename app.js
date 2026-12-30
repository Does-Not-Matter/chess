// app.js — Core chess rules, Firebase sync, drift-free clocks & polished UI
import { Chess } from "https://cdn.jsdelivr.net/npm/chess.js@1.4.0/+esm";
import { Chessground } from "https://cdn.jsdelivr.net/npm/chessground@9.2.1/+esm";
import {
  ref,
  set,
  update,
  push,
  onValue,
  onDisconnect
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js";
import { db, isFirebaseConfigured } from "./firebase-config.js";

// ============================================================================
// 1. CONSTANTS & DOM REFERENCES
// ============================================================================
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const GAME_PATH = "games/main";
const HISTORY_PATH = "games/history";

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START_COUNTS = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const PIECE_GLYPHS = {
  w: { q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" }
};

const dom = {
  modeBadge: document.getElementById("mode-badge"),
  seatBtns: document.querySelectorAll(".seat-btn"),
  themeSelect: document.getElementById("theme-select"),
  soundToggle: document.getElementById("sound-toggle"),
  iconSoundOn: document.getElementById("icon-sound-on"),
  iconSoundOff: document.getElementById("icon-sound-off"),
  boardEl: document.getElementById("board"),

  promoModal: document.getElementById("promo-modal"),
  promoBtns: document.querySelectorAll(".promo-btn"),
  promoPieces: document.querySelectorAll(".promo-piece-preview piece"),
  promoCancel: document.getElementById("promo-cancel"),

  topBar: document.getElementById("top-player-bar"),
  bottomBar: document.getElementById("bottom-player-bar"),
  topStone: document.getElementById("top-stone"),
  bottomStone: document.getElementById("bottom-stone"),
  topDot: document.getElementById("top-dot"),
  bottomDot: document.getElementById("bottom-dot"),
  topName: document.getElementById("top-name"),
  bottomName: document.getElementById("bottom-name"),
  topCaptured: document.getElementById("top-captured"),
  bottomCaptured: document.getElementById("bottom-captured"),
  topDiff: document.getElementById("top-diff"),
  bottomDiff: document.getElementById("bottom-diff"),
  topClock: document.getElementById("top-clock"),
  bottomClock: document.getElementById("bottom-clock"),

  turnPill: document.getElementById("turn-pill"),
  quickRematchBtn: document.getElementById("quick-rematch-btn"),
  statusText: document.getElementById("status-text"),
  subStatus: document.getElementById("sub-status"),

  requestBanner: document.getElementById("request-banner"),
  requestText: document.getElementById("request-text"),
  acceptReqBtn: document.getElementById("accept-req-btn"),
  declineReqBtn: document.getElementById("decline-req-btn"),
  historyNotice: document.getElementById("history-notice"),
  historyLabel: document.getElementById("history-label"),
  backLiveBtn: document.getElementById("back-live-btn"),

  moveCountBadge: document.getElementById("move-count-badge"),
  moveList: document.getElementById("move-list"),
  navStart: document.getElementById("nav-start"),
  navPrev: document.getElementById("nav-prev"),
  navNext: document.getElementById("nav-next"),
  navLive: document.getElementById("nav-live"),

  flipBtn: document.getElementById("flip-btn"),
  takebackBtn: document.getElementById("takeback-btn"),
  drawBtn: document.getElementById("draw-btn"),
  resignBtn: document.getElementById("resign-btn"),
  newGameBtn: document.getElementById("new-game-btn"),
  copyPgnBtn: document.getElementById("copy-pgn-btn"),

  // Modals & Toasts
  newGameModal: document.getElementById("new-game-modal"),
  ngWarning: document.getElementById("ng-warning"),
  tcPresetBtns: document.querySelectorAll(".preset-btn"),
  ngClose: document.getElementById("ng-close"),
  ngCancel: document.getElementById("ng-cancel"),
  ngStart: document.getElementById("ng-start"),

  confirmModal: document.getElementById("confirm-modal"),
  cfTitle: document.getElementById("cf-title"),
  cfBody: document.getElementById("cf-body"),
  cfCancel: document.getElementById("cf-cancel"),
  cfOk: document.getElementById("cf-ok"),

  toastContainer: document.getElementById("toast-container")
};

// ============================================================================
// 2. TOASTS, MODALS & SOUND SYNTHESIZER
// ============================================================================
let audioCtx = null;
let soundEnabled = localStorage.getItem("chess_sound") !== "off";
let pendingConfirmAction = null;
let selectedTimeControl = localStorage.getItem("chess_tc") || "600|0";

function showToast(message) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  dom.toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, 2200);
}

function openConfirmModal({ title, body, confirmText = "Confirm", onConfirm }) {
  dom.cfTitle.textContent = title;
  dom.cfBody.textContent = body;
  dom.cfOk.textContent = confirmText;
  pendingConfirmAction = onConfirm;
  dom.confirmModal.classList.remove("hidden");
}

function closeAllModals() {
  dom.newGameModal.classList.add("hidden");
  dom.confirmModal.classList.add("hidden");
  pendingConfirmAction = null;
  if (pendingPromotion) {
    pendingPromotion = null;
    dom.promoModal.classList.add("hidden");
    renderAll();
  }
}

function isAnyModalOpen() {
  return (
    !dom.newGameModal.classList.contains("hidden") ||
    !dom.confirmModal.classList.contains("hidden") ||
    !dom.promoModal.classList.contains("hidden")
  );
}

function playSound(type) {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();

    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    const now = audioCtx.currentTime;
    if (type === "move") {
      // Soft wooden tap
      osc.type = "triangle";
      osc.frequency.setValueAtTime(200, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.055);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      osc.start(now);
      osc.stop(now + 0.065);
    } else if (type === "capture") {
      // Crisp lower thud
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(165, now);
      osc.frequency.exponentialRampToValueAtTime(68, now + 0.085);
      gain.gain.setValueAtTime(0.13, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      osc.start(now);
      osc.stop(now + 0.095);
    } else if (type === "check") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.setValueAtTime(650, now + 0.07);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (type === "end") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.setValueAtTime(320, now + 0.12);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.start(now);
      osc.stop(now + 0.3);
    }
  } catch {
    // Ignore autoplay restrictions before first interaction
  }
}

// ============================================================================
// 3. APPLICATION STATE
// ============================================================================
const chess = new Chess();
let cg = null;

let mySeat = localStorage.getItem("chess_seat") || (isFirebaseConfigured ? "white" : "both");
let orientation = mySeat === "black" ? "black" : "white";

let gameState = createDefaultGameState(600, 0);
let presenceState = { white: false, black: false };
let plySnapshots = [START_FEN]; // FEN at each ply (ready for Phase 2 Stockfish review)
let viewPly = null;
let pendingPromotion = null;
let lastGameId = gameState.gameId;
let lastMoveCount = 0;
let archivedGameId = null;

function createDefaultGameState(initialSec, incrementSec) {
  const initialMs = initialSec * 1000;
  return {
    gameId: `g_${Date.now()}`,
    fen: START_FEN,
    pgn: "",
    lastMove: null,
    status: "active", // active | checkmate | stalemate | draw | resign | timeout
    winner: null,
    endReason: "",
    clocks: {
      enabled: initialSec > 0,
      initialMs,
      incrementMs: incrementSec * 1000,
      whiteMs: initialMs,
      blackMs: initialMs,
      lastMoveAt: null
    },
    prevClocks: null,
    pendingRequest: null
  };
}

// ============================================================================
// 4. CHESS LOGIC HELPERS
// ============================================================================
function computeLegalDests(engine) {
  const dests = new Map();
  for (const move of engine.moves({ verbose: true })) {
    if (!dests.has(move.from)) dests.set(move.from, []);
    dests.get(move.from).push(move.to);
  }
  return dests;
}

function rebuildSnapshots(pgn) {
  const temp = new Chess();
  const snaps = [START_FEN];
  if (pgn) {
    try {
      temp.loadPgn(pgn);
      const moves = temp.history();
      temp.reset();
      for (const san of moves) {
        temp.move(san);
        snaps.push(temp.fen());
      }
    } catch {
      snaps.push(gameState.fen);
    }
  }
  return snaps;
}

function computeMaterial(engine) {
  const onBoard = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 }
  };
  let whitePts = 0;
  let blackPts = 0;

  for (const row of engine.board()) {
    for (const sq of row) {
      if (!sq || sq.type === "k") continue;
      onBoard[sq.color][sq.type]++;
      if (sq.color === "w") whitePts += PIECE_VALUES[sq.type];
      else blackPts += PIECE_VALUES[sq.type];
    }
  }

  const order = ["q", "r", "b", "n", "p"];
  const capturedByWhite = [];
  const capturedByBlack = [];

  for (const type of order) {
    const missingBlack = Math.max(0, START_COUNTS[type] - onBoard.b[type]);
    const missingWhite = Math.max(0, START_COUNTS[type] - onBoard.w[type]);
    for (let i = 0; i < missingBlack; i++) capturedByWhite.push(PIECE_GLYPHS.b[type]);
    for (let i = 0; i < missingWhite; i++) capturedByBlack.push(PIECE_GLYPHS.w[type]);
  }

  return {
    capturedByWhite: capturedByWhite.join(""),
    capturedByBlack: capturedByBlack.join(""),
    diff: whitePts - blackPts
  };
}

function evaluateGameEnd(engine) {
  if (engine.isCheckmate()) {
    return { status: "checkmate", winner: engine.turn() === "w" ? "black" : "white", endReason: "Checkmate" };
  }
  if (engine.isStalemate()) return { status: "stalemate", winner: null, endReason: "Stalemate" };
  if (engine.isThreefoldRepetition()) return { status: "draw", winner: null, endReason: "Threefold repetition" };
  if (engine.isInsufficientMaterial()) return { status: "draw", winner: null, endReason: "Insufficient material" };
  if (engine.isDraw()) return { status: "draw", winner: null, endReason: "50-move rule draw" };
  return { status: "active", winner: null, endReason: "" };
}

// ============================================================================
// 5. BOARD RENDERING & MOVE HANDLING
// ============================================================================
function initBoard() {
  cg = Chessground(dom.boardEl, {
    fen: START_FEN,
    orientation,
    coordinates: true,
    animation: { enabled: true, duration: 190 },
    movable: {
      free: false,
      color: "white",
      dests: computeLegalDests(chess),
      showDests: true
    },
    events: { move: handleBoardMove }
  });
}

function handleBoardMove(from, to) {
  if (gameState.status !== "active" || viewPly !== null) {
    renderAll();
    return;
  }

  const candidateMoves = chess.moves({ square: from, verbose: true });
  const isPromo = candidateMoves.some((m) => m.to === to && m.promotion);
  if (isPromo) {
    pendingPromotion = { from, to };
    // Match promotion modal icons to the promoting player's color
    const colorClass = chess.turn() === "w" ? "white" : "black";
    dom.promoPieces.forEach((el) => {
      el.classList.remove("white", "black");
      el.classList.add(colorClass);
    });
    dom.promoModal.classList.remove("hidden");
    return;
  }

  commitMove(from, to, undefined);
}

function commitMove(from, to, promotion) {
  const prevClocks = { ...gameState.clocks };
  const movingSide = chess.turn() === "w" ? "white" : "black";

  let moveResult;
  try {
    moveResult = chess.move({ from, to, promotion });
  } catch {
    renderAll();
    return;
  }

  const now = Date.now();
  const nextClocks = { ...gameState.clocks };
  if (nextClocks.enabled) {
    if (nextClocks.lastMoveAt !== null) {
      const elapsed = Math.max(0, now - nextClocks.lastMoveAt);
      if (movingSide === "white") {
        nextClocks.whiteMs = Math.max(0, nextClocks.whiteMs - elapsed) + nextClocks.incrementMs;
      } else {
        nextClocks.blackMs = Math.max(0, nextClocks.blackMs - elapsed) + nextClocks.incrementMs;
      }
    }
    nextClocks.lastMoveAt = now;
  }

  const endCheck = evaluateGameEnd(chess);
  if (endCheck.status !== "active") {
    nextClocks.lastMoveAt = null;
  }

  const nextState = {
    ...gameState,
    fen: chess.fen(),
    pgn: chess.pgn(),
    lastMove: [moveResult.from, moveResult.to],
    status: endCheck.status,
    winner: endCheck.winner,
    endReason: endCheck.endReason,
    clocks: nextClocks,
    prevClocks,
    pendingRequest: null
  };

  pushGameState(nextState);
  if (endCheck.status !== "active") archiveCompletedGame(nextState);
}

function renderAll() {
  const isViewingHistory = viewPly !== null && viewPly < plySnapshots.length - 1;
  const displayFen = isViewingHistory ? plySnapshots[viewPly] : chess.fen();
  const turnColor = chess.turn() === "w" ? "white" : "black";

  let movableColor;
  if (!isViewingHistory && gameState.status === "active") {
    if (mySeat === "both") movableColor = turnColor;
    else if (mySeat === turnColor) movableColor = mySeat;
  }

  cg.set({
    fen: displayFen,
    orientation,
    turnColor,
    check: !isViewingHistory && chess.inCheck() ? turnColor : false,
    lastMove: !isViewingHistory && gameState.lastMove ? gameState.lastMove : undefined,
    movable: {
      free: false,
      color: movableColor,
      dests: movableColor ? computeLegalDests(chess) : new Map()
    }
  });

  renderPlayerBars(turnColor);
  renderStatus(turnColor);
  renderMoveList();
  renderRequestBanner();
  renderHistoryBanner(isViewingHistory);
  updateButtonStates();
  renderClocks();
}

function formatPlayerLabel(color) {
  const cap = color === "white" ? "White" : "Black";
  if (mySeat === "both") return cap;
  return mySeat === color ? `You (${cap})` : `Opponent (${cap})`;
}

function renderPlayerBars(turnColor) {
  const topColor = orientation === "white" ? "black" : "white";
  const bottomColor = orientation === "white" ? "white" : "black";
  const mat = computeMaterial(chess);

  dom.topName.textContent = formatPlayerLabel(topColor);
  dom.bottomName.textContent = formatPlayerLabel(bottomColor);

  dom.topStone.className = `stone-lg ${topColor}`;
  dom.bottomStone.className = `stone-lg ${bottomColor}`;

  dom.topDot.classList.toggle("online", Boolean(presenceState[topColor]));
  dom.bottomDot.classList.toggle("online", Boolean(presenceState[bottomColor]));

  dom.topBar.classList.toggle("active-turn", gameState.status === "active" && turnColor === topColor);
  dom.bottomBar.classList.toggle("active-turn", gameState.status === "active" && turnColor === bottomColor);

  const getSideMat = (color) =>
    color === "white"
      ? { captured: mat.capturedByWhite, diff: mat.diff > 0 ? `+${mat.diff}` : "" }
      : { captured: mat.capturedByBlack, diff: mat.diff < 0 ? `+${Math.abs(mat.diff)}` : "" };

  const topM = getSideMat(topColor);
  const botM = getSideMat(bottomColor);
  dom.topCaptured.textContent = topM.captured;
  dom.topDiff.textContent = topM.diff;
  dom.bottomCaptured.textContent = botM.captured;
  dom.bottomDiff.textContent = botM.diff;
}

function renderStatus(turnColor) {
  const pill = dom.turnPill;
  pill.className = "turn-pill";

  if (gameState.status === "active") {
    dom.quickRematchBtn.classList.add("hidden");
    const sideLabel = turnColor === "white" ? "White" : "Black";
    const isMyTurn = mySeat === "both" || mySeat === turnColor;

    if (chess.inCheck()) {
      pill.textContent = "Check";
      pill.classList.add("check");
      dom.statusText.textContent = `${sideLabel} is in check`;
    } else if (mySeat === "both") {
      pill.textContent = `${sideLabel} to Move`;
      dom.statusText.textContent = `${sideLabel}'s turn`;
    } else if (isMyTurn) {
      pill.textContent = "Your Turn";
      pill.classList.add("your-turn");
      dom.statusText.textContent = `Move as ${sideLabel}`;
    } else {
      pill.textContent = "Waiting";
      dom.statusText.textContent = `${sideLabel} is thinking…`;
    }

    if (mySeat === "both") {
      dom.subStatus.textContent = "Sandbox mode — you can move both sides.";
    } else if (gameState.pendingRequest && gameState.pendingRequest.by === mySeat) {
      dom.subStatus.textContent =
        gameState.pendingRequest.type === "takeback"
          ? "Takeback request sent. Waiting for response…"
          : "Draw offer sent. Waiting for response…";
    } else {
      dom.subStatus.textContent = isMyTurn ? "Drag or tap a piece to move." : "Board updates live when they move.";
    }
  } else {
    pill.textContent = "Game Over";
    pill.classList.add("ended");
    dom.quickRematchBtn.classList.remove("hidden");

    const winnerText = gameState.winner
      ? `${gameState.winner === "white" ? "White" : "Black"} wins`
      : "Game drawn";
    dom.statusText.textContent = `${winnerText} · ${gameState.endReason}`;
    dom.subStatus.textContent = "Start a rematch or copy the PGN to review.";
  }
}

function renderMoveList() {
  const history = chess.history();
  dom.moveCountBadge.textContent = String(Math.ceil(history.length / 2));

  if (history.length === 0) {
    dom.moveList.innerHTML = `
      <div class="empty-moves">
        Make the opening move to begin.<br />
        <span>Use ← → keys anytime to step through moves.</span>
      </div>`;
    return;
  }

  const activePly = viewPly !== null ? viewPly : history.length;
  const frag = document.createDocumentFragment();

  for (let i = 0; i < history.length; i += 2) {
    const numEl = document.createElement("div");
    numEl.className = "move-num";
    numEl.textContent = `${Math.floor(i / 2) + 1}.`;
    frag.appendChild(numEl);

    frag.appendChild(createMoveCell(history[i], i + 1, activePly));

    if (history[i + 1]) {
      frag.appendChild(createMoveCell(history[i + 1], i + 2, activePly));
    } else {
      frag.appendChild(document.createElement("div"));
    }
  }

  dom.moveList.innerHTML = "";
  dom.moveList.appendChild(frag);
  if (viewPly === null) dom.moveList.scrollTop = dom.moveList.scrollHeight;
}

function createMoveCell(san, ply, activePly) {
  const btn = document.createElement("button");
  btn.className = `move-cell${ply === activePly ? " active" : ""}`;
  btn.textContent = san;
  btn.addEventListener("click", () => {
    viewPly = ply === plySnapshots.length - 1 ? null : ply;
    renderAll();
  });
  return btn;
}

function renderRequestBanner() {
  const req = gameState.pendingRequest;
  if (!req || gameState.status !== "active") {
    dom.requestBanner.classList.add("hidden");
    return;
  }

  const isIncoming = mySeat === "both" || req.by !== mySeat;
  if (!isIncoming) {
    dom.requestBanner.classList.add("hidden");
    return;
  }

  const sender = req.by === "white" ? "White" : "Black";
  dom.requestText.textContent =
    req.type === "takeback" ? `${sender} requests a takeback.` : `${sender} offers a draw.`;
  dom.requestBanner.classList.remove("hidden");
}

function renderHistoryBanner(isViewingHistory) {
  if (!isViewingHistory) {
    dom.historyNotice.classList.add("hidden");
    return;
  }
  dom.historyLabel.textContent = `Inspecting move ${viewPly} of ${plySnapshots.length - 1}`;
  dom.historyNotice.classList.remove("hidden");
}

function updateButtonStates() {
  const isActive = gameState.status === "active";
  const hasMoves = chess.history().length > 0;
  const curPly = viewPly !== null ? viewPly : plySnapshots.length - 1;

  dom.takebackBtn.disabled = !isActive || !hasMoves;
  dom.drawBtn.disabled = !isActive;
  dom.resignBtn.disabled = !isActive;

  dom.navStart.disabled = !hasMoves || curPly === 0;
  dom.navPrev.disabled = !hasMoves || curPly === 0;
  dom.navNext.disabled = viewPly === null;
  dom.navLive.disabled = viewPly === null;
}

// ============================================================================
// 6. DRIFT-FREE CLOCK ENGINE
// ============================================================================
function formatClock(ms) {
  if (ms === null || ms === undefined) return "∞";
  const clamped = Math.max(0, ms);
  if (clamped < 20000 && clamped > 0) {
    const tenths = Math.floor((clamped % 1000) / 100);
    return `0:${String(Math.floor(clamped / 1000)).padStart(2, "0")}.${tenths}`;
  }
  const totalSec = Math.ceil(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function getLiveClocks() {
  const c = gameState.clocks;
  if (!c || !c.enabled) return { whiteMs: null, blackMs: null };

  let whiteMs = c.whiteMs;
  let blackMs = c.blackMs;
  if (gameState.status === "active" && c.lastMoveAt !== null) {
    const elapsed = Math.max(0, Date.now() - c.lastMoveAt);
    if (chess.turn() === "w") whiteMs = Math.max(0, whiteMs - elapsed);
    else blackMs = Math.max(0, blackMs - elapsed);
  }
  return { whiteMs, blackMs };
}

function renderClocks() {
  const { whiteMs, blackMs } = getLiveClocks();
  const topColor = orientation === "white" ? "black" : "white";
  const topMs = topColor === "white" ? whiteMs : blackMs;
  const botMs = topColor === "white" ? blackMs : whiteMs;
  const isRunning = gameState.status === "active" && gameState.clocks.enabled && gameState.clocks.lastMoveAt !== null;

  dom.topClock.textContent = formatClock(topMs);
  dom.bottomClock.textContent = formatClock(botMs);

  dom.topClock.classList.toggle("running", isRunning);
  dom.bottomClock.classList.toggle("running", isRunning);
  dom.topClock.classList.toggle("low-time", topMs !== null && topMs < 30000);
  dom.bottomClock.classList.toggle("low-time", botMs !== null && botMs < 30000);

  if (isRunning) {
    if (whiteMs === 0) declareTimeout("white");
    else if (blackMs === 0) declareTimeout("black");
  }
}

function declareTimeout(flaggedColor) {
  const nextState = {
    ...gameState,
    status: "timeout",
    winner: flaggedColor === "white" ? "black" : "white",
    endReason: "Time out",
    clocks: {
      ...gameState.clocks,
      whiteMs: flaggedColor === "white" ? 0 : gameState.clocks.whiteMs,
      blackMs: flaggedColor === "black" ? 0 : gameState.clocks.blackMs,
      lastMoveAt: null
    },
    pendingRequest: null
  };
  pushGameState(nextState);
  archiveCompletedGame(nextState);
}

// ============================================================================
// 7. FIREBASE REALTIME SYNC & PRESENCE (With Local Sandbox Fallback)
// ============================================================================
function applyIncomingState(data) {
  if (!data) return;
  const isNewMatch = data.gameId && data.gameId !== lastGameId;
  gameState = data;

  chess.reset();
  if (data.pgn) {
    try {
      chess.loadPgn(data.pgn);
    } catch {
      chess.load(data.fen || START_FEN);
    }
  } else if (data.fen && data.fen !== START_FEN) {
    chess.load(data.fen);
  }

  plySnapshots = rebuildSnapshots(data.pgn);
  const currentMoveCount = chess.history().length;

  if (isNewMatch) {
    lastGameId = data.gameId;
    lastMoveCount = currentMoveCount;
    viewPly = null;
    archivedGameId = null;
  } else if (currentMoveCount !== lastMoveCount) {
    viewPly = null;
    if (currentMoveCount > lastMoveCount) {
      const lastVerbose = chess.history({ verbose: true }).pop();
      if (data.status !== "active") playSound("end");
      else if (chess.inCheck()) playSound("check");
      else if (lastVerbose && (lastVerbose.captured || lastVerbose.flags.includes("c"))) playSound("capture");
      else playSound("move");
    }
    lastMoveCount = currentMoveCount;
  }

  renderAll();
}

function pushGameState(nextState) {
  if (isFirebaseConfigured && db) {
    set(ref(db, `${GAME_PATH}/state`), nextState);
  } else {
    applyIncomingState(nextState);
  }
}

function archiveCompletedGame(finalState) {
  if (!finalState.pgn || archivedGameId === finalState.gameId) return;
  archivedGameId = finalState.gameId;

  if (isFirebaseConfigured && db) {
    push(ref(db, HISTORY_PATH), {
      gameId: finalState.gameId,
      pgn: finalState.pgn,
      winner: finalState.winner,
      endReason: finalState.endReason,
      finishedAt: Date.now()
    });
  }
}

let activePresenceSeat = null;

function registerPresence(seat) {
  if (!isFirebaseConfigured || !db) {
    presenceState = { white: true, black: true };
    return;
  }

  if (activePresenceSeat && activePresenceSeat !== seat) {
    set(ref(db, `${GAME_PATH}/presence/${activePresenceSeat}`), false);
  }

  if (seat === "white" || seat === "black") {
    activePresenceSeat = seat;
    const seatRef = ref(db, `${GAME_PATH}/presence/${seat}`);
    set(seatRef, true);
    onDisconnect(seatRef).set(false);
  } else {
    activePresenceSeat = null;
  }
}

function connectSync() {
  if (!isFirebaseConfigured || !db) {
    dom.modeBadge.textContent = "Local Sandbox";
    dom.modeBadge.classList.add("sandbox");
    presenceState = { white: true, black: true };
    applyIncomingState(gameState);
    return;
  }

  dom.modeBadge.textContent = "Live Sync";
  dom.modeBadge.classList.add("live");

  onValue(ref(db, `${GAME_PATH}/state`), (snap) => {
    if (snap.exists()) applyIncomingState(snap.val());
    else pushGameState(createDefaultGameState(600, 0));
  });

  onValue(ref(db, `${GAME_PATH}/presence`), (snap) => {
    presenceState = snap.val() || { white: false, black: false };
    renderAll();
  });

  registerPresence(mySeat);
}

// ============================================================================
// 8. UI CONTROLS, MODALS & SHORTCUTS
// ============================================================================
function updateSeatUI() {
  dom.seatBtns.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.seat === mySeat);
  });
}

function updateSoundIcon() {
  dom.iconSoundOn.classList.toggle("hidden", !soundEnabled);
  dom.iconSoundOff.classList.toggle("hidden", soundEnabled);
}

function openNewGameModal() {
  const inProgress = gameState.status === "active" && chess.history().length > 0;
  dom.ngWarning.classList.toggle("hidden", !inProgress);
  dom.tcPresetBtns.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tc === selectedTimeControl);
  });
  dom.newGameModal.classList.remove("hidden");
}

dom.seatBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    mySeat = btn.dataset.seat;
    localStorage.setItem("chess_seat", mySeat);
    if (mySeat === "white" || mySeat === "black") orientation = mySeat;
    updateSeatUI();
    registerPresence(mySeat);
    renderAll();
    showToast(
      mySeat === "both" ? "Switched to Local Sandbox" : `Playing as ${mySeat === "white" ? "White" : "Black"}`
    );
  });
});

// Board theme
const savedTheme = localStorage.getItem("chess_theme") || "walnut";
document.body.dataset.theme = savedTheme;
dom.themeSelect.value = savedTheme;
dom.themeSelect.addEventListener("change", (e) => {
  document.body.dataset.theme = e.target.value;
  localStorage.setItem("chess_theme", e.target.value);
});

// Sound toggle
updateSoundIcon();
dom.soundToggle.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  localStorage.setItem("chess_sound", soundEnabled ? "on" : "off");
  updateSoundIcon();
  showToast(soundEnabled ? "Sound on" : "Sound muted");
});

// Promotion picker
dom.promoBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!pendingPromotion) return;
    const { from, to } = pendingPromotion;
    pendingPromotion = null;
    dom.promoModal.classList.add("hidden");
    commitMove(from, to, btn.dataset.piece);
  });
});

dom.promoCancel.addEventListener("click", () => {
  pendingPromotion = null;
  dom.promoModal.classList.add("hidden");
  renderAll();
});

// Move navigation
dom.navStart.addEventListener("click", () => {
  viewPly = 0;
  renderAll();
});
dom.navPrev.addEventListener("click", () => {
  const cur = viewPly !== null ? viewPly : plySnapshots.length - 1;
  viewPly = Math.max(0, cur - 1);
  renderAll();
});
dom.navNext.addEventListener("click", () => {
  if (viewPly === null) return;
  const next = viewPly + 1;
  viewPly = next >= plySnapshots.length - 1 ? null : next;
  renderAll();
});
dom.navLive.addEventListener("click", () => {
  viewPly = null;
  renderAll();
});
dom.backLiveBtn.addEventListener("click", () => {
  viewPly = null;
  renderAll();
});

// Flip board
dom.flipBtn.addEventListener("click", () => {
  orientation = orientation === "white" ? "black" : "white";
  renderAll();
});

// Takeback request
dom.takebackBtn.addEventListener("click", () => {
  if (gameState.status !== "active" || chess.history().length === 0) return;
  const sender = mySeat === "both" ? (chess.turn() === "w" ? "black" : "white") : mySeat;
  pushGameState({ ...gameState, pendingRequest: { type: "takeback", by: sender } });
  showToast("Takeback requested");
});

// Draw offer
dom.drawBtn.addEventListener("click", () => {
  if (gameState.status !== "active") return;
  const sender = mySeat === "both" ? (chess.turn() === "w" ? "white" : "black") : mySeat;
  pushGameState({ ...gameState, pendingRequest: { type: "draw", by: sender } });
  showToast("Draw offer sent");
});

// Accept / Decline request
dom.acceptReqBtn.addEventListener("click", () => {
  const req = gameState.pendingRequest;
  if (!req) return;

  if (req.type === "draw") {
    const nextState = {
      ...gameState,
      status: "draw",
      winner: null,
      endReason: "Draw by agreement",
      clocks: { ...gameState.clocks, lastMoveAt: null },
      pendingRequest: null
    };
    pushGameState(nextState);
    archiveCompletedGame(nextState);
  } else if (req.type === "takeback") {
    chess.undo();
    const restoredClocks = gameState.prevClocks
      ? { ...gameState.prevClocks, lastMoveAt: chess.history().length > 0 ? Date.now() : null }
      : gameState.clocks;
    const prevMove = chess.history({ verbose: true }).pop();

    pushGameState({
      ...gameState,
      fen: chess.fen(),
      pgn: chess.pgn(),
      lastMove: prevMove ? [prevMove.from, prevMove.to] : null,
      clocks: restoredClocks,
      prevClocks: null,
      pendingRequest: null
    });
    showToast("Move undone");
  }
});

dom.declineReqBtn.addEventListener("click", () => {
  if (isFirebaseConfigured && db) {
    update(ref(db, `${GAME_PATH}/state`), { pendingRequest: null });
  } else {
    pushGameState({ ...gameState, pendingRequest: null });
  }
  showToast("Request declined");
});

// Resign (via custom confirm modal)
dom.resignBtn.addEventListener("click", () => {
  if (gameState.status !== "active") return;
  const loser = mySeat === "both" ? (chess.turn() === "w" ? "white" : "black") : mySeat;
  const winner = loser === "white" ? "black" : "white";

  openConfirmModal({
    title: "Resign Match?",
    body: `Are you sure you want to resign as ${loser === "white" ? "White" : "Black"}?`,
    confirmText: "Resign",
    onConfirm: () => {
      const nextState = {
        ...gameState,
        status: "resign",
        winner,
        endReason: "Resignation",
        clocks: { ...gameState.clocks, lastMoveAt: null },
        pendingRequest: null
      };
      pushGameState(nextState);
      archiveCompletedGame(nextState);
    }
  });
});

// New Game & Rematch modal controls
dom.newGameBtn.addEventListener("click", openNewGameModal);
dom.quickRematchBtn.addEventListener("click", openNewGameModal);

dom.tcPresetBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedTimeControl = btn.dataset.tc;
    localStorage.setItem("chess_tc", selectedTimeControl);
    dom.tcPresetBtns.forEach((b) => b.classList.toggle("active", b === btn));
  });
});

dom.ngClose.addEventListener("click", closeAllModals);
dom.ngCancel.addEventListener("click", closeAllModals);
dom.ngStart.addEventListener("click", () => {
  const [sec, inc] = selectedTimeControl.split("|").map(Number);
  dom.newGameModal.classList.add("hidden");
  viewPly = null;
  lastMoveCount = 0;
  archivedGameId = null;
  pushGameState(createDefaultGameState(sec, inc));
  showToast("New match started");
});

// Confirm modal handlers
dom.cfCancel.addEventListener("click", closeAllModals);
dom.cfOk.addEventListener("click", () => {
  const action = pendingConfirmAction;
  closeAllModals();
  if (action) action();
});

// Close modals when clicking the dark backdrop
[dom.newGameModal, dom.confirmModal].forEach((backdrop) => {
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeAllModals();
  });
});

// Copy PGN
dom.copyPgnBtn.addEventListener("click", async () => {
  const pgn = chess.pgn() || START_FEN;
  try {
    await navigator.clipboard.writeText(pgn);
    showToast("PGN copied to clipboard");
  } catch {
    showToast("Could not access clipboard");
  }
});

// Keyboard shortcuts
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeAllModals();
    return;
  }
  if (isAnyModalOpen()) return;

  if (e.key === "ArrowLeft") dom.navPrev.click();
  else if (e.key === "ArrowRight") dom.navNext.click();
  else if (e.key === "Home") dom.navStart.click();
  else if (e.key === "End") dom.navLive.click();
  else if (e.key.toLowerCase() === "f") dom.flipBtn.click();
});

// ============================================================================
// 9. BOOTSTRAP
// ============================================================================
updateSeatUI();
initBoard();
connectSync();
setInterval(renderClocks, 100);
