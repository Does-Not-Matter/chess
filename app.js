// app.js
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
  boardEl: document.getElementById("board"),
  promoModal: document.getElementById("promo-modal"),
  promoBtns: document.querySelectorAll(".promo-btn"),
  promoCancel: document.getElementById("promo-cancel"),

  topBar: document.getElementById("top-player-bar"),
  bottomBar: document.getElementById("bottom-player-bar"),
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

  statusText: document.getElementById("status-text"),
  subStatus: document.getElementById("sub-status"),
  requestBanner: document.getElementById("request-banner"),
  requestText: document.getElementById("request-text"),
  acceptReqBtn: document.getElementById("accept-req-btn"),
  declineReqBtn: document.getElementById("decline-req-btn"),
  historyNotice: document.getElementById("history-notice"),
  historyLabel: document.getElementById("history-label"),
  backLiveBtn: document.getElementById("back-live-btn"),

  moveList: document.getElementById("move-list"),
  navStart: document.getElementById("nav-start"),
  navPrev: document.getElementById("nav-prev"),
  navNext: document.getElementById("nav-next"),
  navLive: document.getElementById("nav-live"),

  flipBtn: document.getElementById("flip-btn"),
  takebackBtn: document.getElementById("takeback-btn"),
  drawBtn: document.getElementById("draw-btn"),
  resignBtn: document.getElementById("resign-btn"),
  timeControl: document.getElementById("time-control"),
  newGameBtn: document.getElementById("new-game-btn"),
  copyPgnBtn: document.getElementById("copy-pgn-btn")
};

// ============================================================================
// 2. WEB AUDIO SYNTHESIZER (Zero external sound files)
// ============================================================================
let audioCtx = null;
let soundEnabled = localStorage.getItem("chess_sound") !== "off";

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
      osc.type = "triangle";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.06);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.start(now);
      osc.stop(now + 0.07);
    } else if (type === "capture") {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(75, now + 0.09);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.start(now);
      osc.stop(now + 0.1);
    } else if (type === "check") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.setValueAtTime(660, now + 0.07);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (type === "end") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(330, now + 0.12);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.start(now);
      osc.stop(now + 0.3);
    }
  } catch {
    // Ignore autoplay blocks until user interacts
  }
}

// ============================================================================
// 3. APPLICATION STATE
// ============================================================================
const chess = new Chess(); // Authoritative rules engine for live position
let cg = null;             // Chessground board instance

// Saved seat preference ("white", "black", or "both" for local sandbox)
let mySeat = localStorage.getItem("chess_seat") || (isFirebaseConfigured ? "white" : "both");
let orientation = mySeat === "black" ? "black" : "white";

let gameState = createDefaultGameState(600, 0); // Current synced state
let presenceState = { white: false, black: false };
let plySnapshots = [START_FEN]; // FEN after every half-move (for history & Phase 2 analysis)
let viewPly = null;             // null = viewing live position; number = viewing past move
let pendingPromotion = null;    // { from, to } while promotion modal is open
let lastMoveCount = 0;          // Used to trigger move audio only on new moves
let archivedGameId = null;      // Prevents double-archiving the same completed game

function createDefaultGameState(initialSec, incrementSec) {
  const initialMs = initialSec * 1000;
  return {
    gameId: `g_${Date.now()}`,
    fen: START_FEN,
    pgn: "",
    lastMove: null,
    status: "active", // active | checkmate | stalemate | draw | resign | timeout
    winner: null,     // "white" | "black" | null
    endReason: "",
    clocks: {
      enabled: initialSec > 0,
      initialMs,
      incrementMs: incrementSec * 1000,
      whiteMs: initialMs,
      blackMs: initialMs,
      lastMoveAt: null // Clock starts ticking after White's first move
    },
    prevClocks: null,
    pendingRequest: null // { type: "takeback" | "draw", by: "white" | "black" }
  };
}

// ============================================================================
// 4. CHESS LOGIC HELPERS
// ============================================================================

// Converts chess.js legal moves into the Map<fromSquare, toSquares[]> format Chessground expects
function computeLegalDests(engine) {
  const dests = new Map();
  for (const move of engine.moves({ verbose: true })) {
    if (!dests.has(move.from)) dests.set(move.from, []);
    dests.get(move.from).push(move.to);
  }
  return dests;
}

// Rebuilds ply-by-ply FEN history from PGN so users can step through any past move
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
      // Fallback to single live snapshot if PGN is malformed
      snaps.push(gameState.fen);
    }
  }
  return snaps;
}

// Computes captured pieces and material advantage for both sides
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

  // Pieces captured BY white are missing black pieces (and vice versa)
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

// Evaluates whether the current position ended naturally under FIDE rules
function evaluateGameEnd(engine) {
  if (engine.isCheckmate()) {
    const winner = engine.turn() === "w" ? "black" : "white";
    return { status: "checkmate", winner, endReason: "Checkmate" };
  }
  if (engine.isStalemate()) {
    return { status: "stalemate", winner: null, endReason: "Stalemate" };
  }
  if (engine.isThreefoldRepetition()) {
    return { status: "draw", winner: null, endReason: "Threefold repetition" };
  }
  if (engine.isInsufficientMaterial()) {
    return { status: "draw", winner: null, endReason: "Insufficient material" };
  }
  if (engine.isDraw()) {
    return { status: "draw", winner: null, endReason: "50-move rule draw" };
  }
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
    animation: { enabled: true, duration: 180 },
    movable: {
      free: false,
      color: "white",
      dests: computeLegalDests(chess),
      showDests: true
    },
    events: {
      move: handleBoardMove
    }
  });
}

// Fired whenever the local user completes a drag or tap-to-move on Chessground
function handleBoardMove(from, to) {
  if (gameState.status !== "active" || viewPly !== null) {
    renderAll();
    return;
  }

  // Detect pawn promotion before finalizing the move
  const candidateMoves = chess.moves({ square: from, verbose: true });
  const isPromo = candidateMoves.some((m) => m.to === to && m.promotion);
  if (isPromo) {
    pendingPromotion = { from, to };
    dom.promoModal.classList.remove("hidden");
    return;
  }

  commitMove(from, to, undefined);
}

// Validates, updates clocks, and writes the new game state to Firebase (or local state)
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

  // Calculate elapsed clock time for the player who just moved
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
    pendingRequest: null // Any move cancels open takeback/draw offers
  };

  pushGameState(nextState);

  if (endCheck.status !== "active") {
    archiveCompletedGame(nextState);
  }
}

function renderAll() {
  const isViewingHistory = viewPly !== null && viewPly < plySnapshots.length - 1;
  const displayFen = isViewingHistory ? plySnapshots[viewPly] : chess.fen();
  const turnColor = chess.turn() === "w" ? "white" : "black";

  // Determine which color(s) the local user is allowed to drag right now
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
  renderClocks();
}

function renderPlayerBars(turnColor) {
  const topColor = orientation === "white" ? "black" : "white";
  const bottomColor = orientation === "white" ? "white" : "black";
  const mat = computeMaterial(chess);

  dom.topName.textContent = topColor === "white" ? "White" : "Black";
  dom.bottomName.textContent = bottomColor === "white" ? "White" : "Black";

  // Online indicators
  dom.topDot.classList.toggle("online", Boolean(presenceState[topColor]));
  dom.bottomDot.classList.toggle("online", Boolean(presenceState[bottomColor]));

  // Active turn border highlight
  dom.topBar.classList.toggle("active-turn", gameState.status === "active" && turnColor === topColor);
  dom.bottomBar.classList.toggle("active-turn", gameState.status === "active" && turnColor === bottomColor);

  // Captured pieces & material difference
  const getSideMat = (color) => {
    if (color === "white") {
      return { captured: mat.capturedByWhite, diff: mat.diff > 0 ? `+${mat.diff}` : "" };
    }
    return { captured: mat.capturedByBlack, diff: mat.diff < 0 ? `+${Math.abs(mat.diff)}` : "" };
  };

  const topM = getSideMat(topColor);
  const botM = getSideMat(bottomColor);
  dom.topCaptured.textContent = topM.captured;
  dom.topDiff.textContent = topM.diff;
  dom.bottomCaptured.textContent = botM.captured;
  dom.bottomDiff.textContent = botM.diff;
}

function renderStatus(turnColor) {
  if (gameState.status === "active") {
    const label = turnColor === "white" ? "White to move" : "Black to move";
    dom.statusText.textContent = chess.inCheck() ? `${label} — Check!` : label;
    if (mySeat === "both") {
      dom.subStatus.textContent = "Sandbox mode: moving both sides.";
    } else if (mySeat === turnColor) {
      dom.subStatus.textContent = "Your turn.";
    } else {
      dom.subStatus.textContent = "Waiting for opponent...";
    }
  } else {
    const winnerText = gameState.winner
      ? `${gameState.winner === "white" ? "White" : "Black"} wins`
      : "Draw";
    dom.statusText.textContent = `${winnerText} (${gameState.endReason})`;
    dom.subStatus.textContent = "Start a New Game or copy PGN to review.";
  }
}

function renderMoveList() {
  const history = chess.history();
  if (history.length === 0) {
    dom.moveList.innerHTML = `<div class="empty-moves">No moves yet.</div>`;
    return;
  }

  const activePly = viewPly !== null ? viewPly : history.length;
  const frag = document.createDocumentFragment();

  for (let i = 0; i < history.length; i += 2) {
    const numEl = document.createElement("div");
    numEl.className = "move-num";
    numEl.textContent = `${Math.floor(i / 2) + 1}.`;
    frag.appendChild(numEl);

    // White move cell
    const wPly = i + 1;
    frag.appendChild(createMoveCell(history[i], wPly, activePly));

    // Black move cell (if played)
    if (history[i + 1]) {
      const bPly = i + 2;
      frag.appendChild(createMoveCell(history[i + 1], bPly, activePly));
    } else {
      frag.appendChild(document.createElement("div"));
    }
  }

  dom.moveList.innerHTML = "";
  dom.moveList.appendChild(frag);
  if (viewPly === null) {
    dom.moveList.scrollTop = dom.moveList.scrollHeight;
  }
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

  // Only show Accept/Decline to the receiving side (or in sandbox mode)
  const isIncoming = mySeat === "both" || req.by !== mySeat;
  if (!isIncoming) {
    dom.requestBanner.classList.add("hidden");
    dom.subStatus.textContent =
      req.type === "takeback" ? "Takeback requested..." : "Draw offer sent...";
    return;
  }

  const sender = req.by === "white" ? "White" : "Black";
  dom.requestText.textContent =
    req.type === "takeback" ? `${sender} asks for a takeback.` : `${sender} offers a draw.`;
  dom.requestBanner.classList.remove("hidden");
}

function renderHistoryBanner(isViewingHistory) {
  if (!isViewingHistory) {
    dom.historyNotice.classList.add("hidden");
    return;
  }
  dom.historyLabel.textContent = `Viewing ply ${viewPly} of ${plySnapshots.length - 1}`;
  dom.historyNotice.classList.remove("hidden");
}

// ============================================================================
// 6. DRIFT-FREE CLOCK ENGINE
// ============================================================================
function formatClock(ms) {
  if (ms === null || ms === undefined) return "--:--";
  const clamped = Math.max(0, ms);
  const totalSec = Math.ceil(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  // Show tenths of a second under 20 seconds for tense finishes
  if (clamped < 20000 && clamped > 0) {
    const tenths = Math.floor((clamped % 1000) / 100);
    return `0:${String(Math.floor(clamped / 1000)).padStart(2, "0")}.${tenths}`;
  }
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

  dom.topClock.textContent = formatClock(topMs);
  dom.bottomClock.textContent = formatClock(botMs);

  dom.topClock.classList.toggle("low-time", topMs !== null && topMs < 30000);
  dom.bottomClock.classList.toggle("low-time", botMs !== null && botMs < 30000);

  // Trigger timeout if an active player's clock hits 0
  if (gameState.status === "active" && gameState.clocks.enabled && gameState.clocks.lastMoveAt !== null) {
    if (whiteMs === 0) declareTimeout("white");
    else if (blackMs === 0) declareTimeout("black");
  }
}

function declareTimeout(flaggedColor) {
  const winner = flaggedColor === "white" ? "black" : "white";
  const nextState = {
    ...gameState,
    status: "timeout",
    winner,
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
  gameState = data;

  // Load full PGN into chess.js so move history & undo stay intact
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

  // Snap back to live position and play sound when a new move arrives
  if (currentMoveCount !== lastMoveCount) {
    viewPly = null;
    if (currentMoveCount > lastMoveCount) {
      const lastVerbose = chess.history({ verbose: true }).pop();
      if (data.status !== "active") playSound("end");
      else if (chess.inCheck()) playSound("check");
      else if (lastVerbose && (lastVerbose.captured || lastVerbose.flags.includes("c"))) playSound("capture");
      else playSound("move");
    }
    lastMoveCount = currentMoveCount;
  } else if (data.status !== "active" && lastMoveCount > 0) {
    playSound("end");
  }

  renderAll();
}

function pushGameState(nextState) {
  if (isFirebaseConfigured && db) {
    set(ref(db, `${GAME_PATH}/state`), nextState);
  } else {
    // Local Sandbox Mode: update directly in memory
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

  // Clear previous seat dot if switching sides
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

  // Listen to shared game state
  onValue(ref(db, `${GAME_PATH}/state`), (snap) => {
    if (snap.exists()) {
      applyIncomingState(snap.val());
    } else {
      // First visit ever: seed Firebase with a fresh game
      pushGameState(createDefaultGameState(600, 0));
    }
  });

  // Listen to both players' online dots
  onValue(ref(db, `${GAME_PATH}/presence`), (snap) => {
    presenceState = snap.val() || { white: false, black: false };
    renderAll();
  });

  registerPresence(mySeat);
}

// ============================================================================
// 8. UI CONTROLS & EVENT LISTENERS
// ============================================================================
function updateSeatUI() {
  dom.seatBtns.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.seat === mySeat);
  });
}

dom.seatBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    mySeat = btn.dataset.seat;
    localStorage.setItem("chess_seat", mySeat);
    if (mySeat === "white" || mySeat === "black") {
      orientation = mySeat;
    }
    updateSeatUI();
    registerPresence(mySeat);
    renderAll();
  });
});

// Board theme
const savedTheme = localStorage.getItem("chess_theme") || "wood";
document.body.dataset.theme = savedTheme;
dom.themeSelect.value = savedTheme;
dom.themeSelect.addEventListener("change", (e) => {
  document.body.dataset.theme = e.target.value;
  localStorage.setItem("chess_theme", e.target.value);
});

// Sound toggle
dom.soundToggle.textContent = soundEnabled ? "🔊" : "🔇";
dom.soundToggle.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  localStorage.setItem("chess_sound", soundEnabled ? "on" : "off");
  dom.soundToggle.textContent = soundEnabled ? "🔊" : "🔇";
});

// Promotion modal handlers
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

// History navigation buttons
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

// Keyboard arrow support for stepping through moves on desktop
window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") dom.navPrev.click();
  if (e.key === "ArrowRight") dom.navNext.click();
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
  const nextState = { ...gameState, pendingRequest: { type: "takeback", by: sender } };
  pushGameState(nextState);
});

// Draw offer
dom.drawBtn.addEventListener("click", () => {
  if (gameState.status !== "active") return;
  const sender = mySeat === "both" ? (chess.turn() === "w" ? "white" : "black") : mySeat;
  const nextState = { ...gameState, pendingRequest: { type: "draw", by: sender } };
  pushGameState(nextState);
});

// Accept / Decline incoming request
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
  }
});

dom.declineReqBtn.addEventListener("click", () => {
  if (isFirebaseConfigured && db) {
    update(ref(db, `${GAME_PATH}/state`), { pendingRequest: null });
  } else {
    pushGameState({ ...gameState, pendingRequest: null });
  }
});

// Resign
dom.resignBtn.addEventListener("click", () => {
  if (gameState.status !== "active") return;
  const loser = mySeat === "both" ? (chess.turn() === "w" ? "white" : "black") : mySeat;
  const winner = loser === "white" ? "black" : "white";
  if (!confirm(`Resign as ${loser}?`)) return;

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
});

// New Game
dom.newGameBtn.addEventListener("click", () => {
  if (gameState.status === "active" && chess.history().length > 0) {
    if (!confirm("Start a brand new game? The current match will be reset.")) return;
  }
  const [sec, inc] = dom.timeControl.value.split("|").map(Number);
  viewPly = null;
  lastMoveCount = 0;
  archivedGameId = null;
  pushGameState(createDefaultGameState(sec, inc));
});

// Copy PGN
dom.copyPgnBtn.addEventListener("click", async () => {
  const pgn = chess.pgn() || START_FEN;
  try {
    await navigator.clipboard.writeText(pgn);
    dom.copyPgnBtn.textContent = "Copied PGN!";
    setTimeout(() => (dom.copyPgnBtn.textContent = "Copy PGN"), 1600);
  } catch {
    alert(pgn);
  }
});

// ============================================================================
// 9. BOOTSTRAP
// ============================================================================
updateSeatUI();
initBoard();
connectSync();
setInterval(renderClocks, 100);
