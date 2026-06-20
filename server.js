// ============================================================================
// Func.io — Authoritative Game Server
// A multiplayer math territory conquest .io game
// ============================================================================

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const math = require('mathjs');
const path = require('path');

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------
const PORT = process.env.PORT || 3000;
const ROUND_DURATION = 300;           // 5 minutes in seconds
const RESULTS_DURATION = 10;          // seconds to show results
const MAX_FUNCTIONS_PER_PLAYER = 6;
const MAX_EXPRESSION_LENGTH = 200;
const FUNCTION_COOLDOWN_MS = 3000;    // 3-second cooldown between submissions
const EVAL_TIMEOUT_MS = 100;          // max ms for test-evaluation
const GRID_MIN = -100;
const GRID_MAX = 100;
const GRID_CELL_SIZE = 1;
const TERRITORY_RADIUS = 50;
const LEADERBOARD_INTERVAL_MS = 2000; // broadcast leaderboard every 2s
const TICK_INTERVAL_MS = 1000;        // broadcast timer every 1s

// Whitelisted math functions & constants
const ALLOWED_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'abs', 'sqrt', 'exp', 'log', 'pow',
  'ceil', 'floor', 'round', 'atan', 'asin', 'acos', 'sign',
  'min', 'max'
]);
const ALLOWED_CONSTANTS = new Set(['pi', 'e']);

// Blocked tokens (security)
const BLOCKED_TOKENS = [
  'import', 'require', 'eval', 'Function', 'constructor',
  'prototype', '__proto__', 'process', 'global', 'window',
  'document', 'this'
];

// ---------------------------------------------------------------------------
// Express + Socket.io Setup
// ---------------------------------------------------------------------------
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

// Serve static files from public/
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------------
// Game State
// ---------------------------------------------------------------------------

/** @type {Object.<string, PlayerData>} */
const players = {};

/** @type {Array<FunctionData>} */
const functions = [];

/**
 * Area grid: Map of 'x,y' → { playerId, functionId, timestamp }
 * @type {Map<string, {playerId: string, functionId: string, timestamp: number}>}
 */
const areaGrid = new Map();

/** Round state machine */
const round = {
  state: 'WAITING',   // WAITING | PLAYING | RESULTS
  timeRemaining: ROUND_DURATION,
  duration: ROUND_DURATION,
  endTime: null,
  resultsTimer: null
};

/** Leaderboard cache */
let leaderboard = [];

/** Interval handles */
let tickInterval = null;
let leaderboardInterval = null;

// ---------------------------------------------------------------------------
// Utility Helpers
// ---------------------------------------------------------------------------

/** Generate a short unique ID */
const generateId = () => Math.random().toString(36).substr(2, 9);

/** Clamp a value between min and max */
const clamp = (val, min, max) => Math.min(Math.max(val, min), max);

/** Distance between two points */
const distance = (x1, y1, x2, y2) => Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);

/**
 * Safely compile a math.js expression into an evaluable function.
 * Returns { fn, error } where fn accepts a scope object.
 */
const compileSafe = (expression) => {
  try {
    const node = math.parse(expression);
    const code = node.compile();
    return { fn: (scope) => code.evaluate(scope), error: null };
  } catch (err) {
    return { fn: null, error: err.message };
  }
};

// ---------------------------------------------------------------------------
// Function Validation (CRITICAL — Security)
// ---------------------------------------------------------------------------

/**
 * Recursively walk a math.js AST node and check for disallowed symbols.
 * Returns an error string or null if valid.
 */
const validateASTNode = (node) => {
  // Check FunctionNode — only allow whitelisted function names
  if (node.type === 'FunctionNode') {
    const name = node.fn?.name || node.name;
    if (name && !ALLOWED_FUNCTIONS.has(name)) {
      return `Function "${name}" is not allowed`;
    }
  }

  // Check SymbolNode — allow variables (x, y, t, theta) and whitelisted constants
  if (node.type === 'SymbolNode') {
    const name = node.name;
    const allowedVars = new Set(['x', 'y', 't', 'theta']);
    if (!allowedVars.has(name) && !ALLOWED_CONSTANTS.has(name) && !ALLOWED_FUNCTIONS.has(name)) {
      return `Symbol "${name}" is not allowed`;
    }
  }

  // Check AccessorNode — block property access patterns
  if (node.type === 'AccessorNode') {
    return 'Property access is not allowed';
  }

  // Recurse into child nodes
  const children = [];
  if (node.args) children.push(...node.args);
  if (node.content) children.push(node.content);
  if (node.condition) children.push(node.condition);
  if (node.trueExpr) children.push(node.trueExpr);
  if (node.falseExpr) children.push(node.falseExpr);
  if (node.expr) children.push(node.expr);
  // OperatorNode and similar
  if (node.implicit && node.args) { /* already handled */ }

  for (const child of children) {
    if (child && typeof child === 'object') {
      const err = validateASTNode(child);
      if (err) return err;
    }
  }

  return null;
};

/**
 * Validate a single expression string.
 * Returns { valid: boolean, error?: string }
 */
const validateExpression = (expression) => {
  // Length check
  if (!expression || typeof expression !== 'string') {
    return { valid: false, error: 'Expression is required' };
  }
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    return { valid: false, error: `Expression too long (max ${MAX_EXPRESSION_LENGTH} chars)` };
  }

  // Blocked token check
  const lowerExpr = expression.toLowerCase();
  for (const token of BLOCKED_TOKENS) {
    if (lowerExpr.includes(token.toLowerCase())) {
      return { valid: false, error: `Blocked token found: "${token}"` };
    }
  }

  // Parse with math.js
  let node;
  try {
    node = math.parse(expression);
  } catch (err) {
    return { valid: false, error: `Parse error: ${err.message}` };
  }

  // AST validation
  const astError = validateASTNode(node);
  if (astError) {
    return { valid: false, error: astError };
  }

  return { valid: true };
};

/**
 * Full validation of a submitted function, including test evaluation.
 * Returns { valid: boolean, error?: string }
 */
const validateFunction = (expression, type, playerId) => {
  const player = players[playerId];
  if (!player) return { valid: false, error: 'Player not found' };

  // Max functions check
  if (player.functions.length >= MAX_FUNCTIONS_PER_PLAYER) {
    return { valid: false, error: `Maximum ${MAX_FUNCTIONS_PER_PLAYER} functions reached` };
  }

  // Cooldown check
  const now = Date.now();
  if (player.lastSubmission && (now - player.lastSubmission) < FUNCTION_COOLDOWN_MS) {
    const remaining = Math.ceil((FUNCTION_COOLDOWN_MS - (now - player.lastSubmission)) / 1000);
    return { valid: false, error: 'cooldown', cooldownRemaining: remaining };
  }

  // Type check
  const validTypes = ['y=f(x)', 'x=f(y)', 'polar', 'parametric'];
  if (!validTypes.includes(type)) {
    return { valid: false, error: `Invalid function type: "${type}"` };
  }

  // For parametric, expression is a JSON string with 'x' and 'y' props
  if (type === 'parametric') {
    let parsed;
    try {
      parsed = JSON.parse(expression);
    } catch {
      return { valid: false, error: 'Parametric expression must be valid JSON with "x" and "y" properties' };
    }
    if (!parsed.x || !parsed.y) {
      return { valid: false, error: 'Parametric expression must have "x" and "y" properties' };
    }
    // Validate each component
    const xResult = validateExpression(parsed.x);
    if (!xResult.valid) return { valid: false, error: `Parametric x: ${xResult.error}` };
    const yResult = validateExpression(parsed.y);
    if (!yResult.valid) return { valid: false, error: `Parametric y: ${yResult.error}` };

    // Test evaluate parametric
    const testResult = testEvaluateParametric(parsed.x, parsed.y);
    if (!testResult.valid) return testResult;

    return { valid: true };
  }

  // Validate the expression
  const exprResult = validateExpression(expression);
  if (!exprResult.valid) return exprResult;

  // Test evaluate at sample points
  const testResult = testEvaluateStandard(expression, type);
  if (!testResult.valid) return testResult;

  return { valid: true };
};

/**
 * Test-evaluate a standard (non-parametric) function at sample points.
 * Rejects if all evaluations produce NaN/Infinity or if any takes too long.
 */
const testEvaluateStandard = (expression, type) => {
  const samplePoints = [-50, -10, -1, 0, 1, 10, 50];
  const { fn, error } = compileSafe(expression);
  if (error) return { valid: false, error: `Compilation error: ${error}` };

  let validCount = 0;
  const startTime = Date.now();

  for (const val of samplePoints) {
    if (Date.now() - startTime > EVAL_TIMEOUT_MS) {
      return { valid: false, error: 'Function evaluation timed out' };
    }
    try {
      let scope;
      if (type === 'y=f(x)') scope = { x: val };
      else if (type === 'x=f(y)') scope = { y: val };
      else if (type === 'polar') scope = { theta: val };
      else scope = { x: val };

      const result = fn(scope);
      if (typeof result === 'number' && isFinite(result)) {
        validCount++;
      }
    } catch {
      // Individual point failures are OK (e.g., sqrt of negative)
    }
  }

  if (validCount === 0) {
    return { valid: false, error: 'Function produces no valid values in the domain' };
  }

  return { valid: true };
};

/**
 * Test-evaluate a parametric function at sample t values.
 */
const testEvaluateParametric = (exprX, exprY) => {
  const compiledX = compileSafe(exprX);
  const compiledY = compileSafe(exprY);
  if (compiledX.error) return { valid: false, error: `Parametric x error: ${compiledX.error}` };
  if (compiledY.error) return { valid: false, error: `Parametric y error: ${compiledY.error}` };

  const sampleTs = [0, 1, 2, 3, Math.PI, Math.PI * 2];
  let validCount = 0;
  const startTime = Date.now();

  for (const t of sampleTs) {
    if (Date.now() - startTime > EVAL_TIMEOUT_MS) {
      return { valid: false, error: 'Parametric function evaluation timed out' };
    }
    try {
      const xVal = compiledX.fn({ t });
      const yVal = compiledY.fn({ t });
      if (typeof xVal === 'number' && isFinite(xVal) &&
          typeof yVal === 'number' && isFinite(yVal)) {
        validCount++;
      }
    } catch {
      // Individual point failures are OK
    }
  }

  if (validCount === 0) {
    return { valid: false, error: 'Parametric function produces no valid (x, y) pairs' };
  }

  return { valid: true };
};

// ---------------------------------------------------------------------------
// Area Calculation (Grid-Based Sampling)
// ---------------------------------------------------------------------------

/**
 * Mark grid cells that a curve passes through.
 * Returns an array of { key, playerId, functionId, timestamp } entries.
 */
const computeFunctionCells = (funcData) => {
  const player = players[funcData.playerId];
  if (!player || player.spawnX === null || player.spawnY === null) return [];

  const cells = [];
  const spawnX = player.spawnX;
  const spawnY = player.spawnY;
  const halfBrush = funcData.brushWidth / 2;

  if (funcData.type === 'y=f(x)') {
    const { fn } = compileSafe(funcData.expression);
    if (!fn) return [];

    for (let cx = GRID_MIN; cx <= GRID_MAX; cx += GRID_CELL_SIZE) {
      try {
        const yVal = fn({ x: cx });
        if (typeof yVal !== 'number' || !isFinite(yVal)) continue;

        // Mark cells within brush width vertically
        const yLow = Math.floor(yVal - halfBrush);
        const yHigh = Math.ceil(yVal + halfBrush);
        for (let cy = Math.max(yLow, GRID_MIN); cy <= Math.min(yHigh, GRID_MAX); cy += GRID_CELL_SIZE) {
          // Check if cell center is within brush width
          if (Math.abs(cy - yVal) <= halfBrush) {
            // Territory constraint: within radius of spawn
            if (distance(cx, cy, spawnX, spawnY) <= TERRITORY_RADIUS) {
              cells.push({ key: `${cx},${cy}`, playerId: funcData.playerId, functionId: funcData.id, timestamp: funcData.timestamp });
            }
          }
        }
      } catch {
        // Skip evaluation errors
      }
    }
  } else if (funcData.type === 'x=f(y)') {
    const { fn } = compileSafe(funcData.expression);
    if (!fn) return [];

    for (let cy = GRID_MIN; cy <= GRID_MAX; cy += GRID_CELL_SIZE) {
      try {
        const xVal = fn({ y: cy });
        if (typeof xVal !== 'number' || !isFinite(xVal)) continue;

        // Mark cells within brush width horizontally
        const xLow = Math.floor(xVal - halfBrush);
        const xHigh = Math.ceil(xVal + halfBrush);
        for (let cx = Math.max(xLow, GRID_MIN); cx <= Math.min(xHigh, GRID_MAX); cx += GRID_CELL_SIZE) {
          if (Math.abs(cx - xVal) <= halfBrush) {
            if (distance(cx, cy, spawnX, spawnY) <= TERRITORY_RADIUS) {
              cells.push({ key: `${cx},${cy}`, playerId: funcData.playerId, functionId: funcData.id, timestamp: funcData.timestamp });
            }
          }
        }
      } catch {
        // Skip evaluation errors
      }
    }
  } else if (funcData.type === 'polar') {
    const { fn } = compileSafe(funcData.expression);
    if (!fn) return [];

    // Sample theta from 0 to 2π with fine resolution
    const steps = 1000;
    const dTheta = (2 * Math.PI) / steps;
    for (let i = 0; i <= steps; i++) {
      const theta = i * dTheta;
      try {
        const r = fn({ theta });
        if (typeof r !== 'number' || !isFinite(r)) continue;

        const px = r * Math.cos(theta);
        const py = r * Math.sin(theta);

        if (px < GRID_MIN || px > GRID_MAX || py < GRID_MIN || py > GRID_MAX) continue;

        // Snap to grid cell
        const cx = Math.round(px);
        const cy = Math.round(py);

        if (distance(cx, cy, spawnX, spawnY) <= TERRITORY_RADIUS) {
          cells.push({ key: `${cx},${cy}`, playerId: funcData.playerId, functionId: funcData.id, timestamp: funcData.timestamp });
        }
      } catch {
        // Skip
      }
    }
  } else if (funcData.type === 'parametric') {
    let parsed;
    try {
      parsed = JSON.parse(funcData.expression);
    } catch {
      return [];
    }

    const compiledX = compileSafe(parsed.x);
    const compiledY = compileSafe(parsed.y);
    if (!compiledX.fn || !compiledY.fn) return [];

    // Sample t from domain min to domain max
    const tMin = funcData.domain[0];
    const tMax = funcData.domain[1];
    const steps = 2000;
    const dt = (tMax - tMin) / steps;

    for (let i = 0; i <= steps; i++) {
      const t = tMin + i * dt;
      try {
        const px = compiledX.fn({ t });
        const py = compiledY.fn({ t });
        if (typeof px !== 'number' || !isFinite(px)) continue;
        if (typeof py !== 'number' || !isFinite(py)) continue;

        if (px < GRID_MIN || px > GRID_MAX || py < GRID_MIN || py > GRID_MAX) continue;

        const cx = Math.round(px);
        const cy = Math.round(py);

        if (distance(cx, cy, spawnX, spawnY) <= TERRITORY_RADIUS) {
          cells.push({ key: `${cx},${cy}`, playerId: funcData.playerId, functionId: funcData.id, timestamp: funcData.timestamp });
        }
      } catch {
        // Skip
      }
    }
  }

  // De-duplicate cells (keep latest per key for this function)
  const uniqueCells = new Map();
  for (const cell of cells) {
    uniqueCells.set(cell.key, cell);
  }

  return Array.from(uniqueCells.values());
};

/**
 * Full area recalculation: rebuild the entire grid from all functions.
 * Uses last-writer-wins (timestamp) for contested cells.
 */
const recalculateAllAreas = () => {
  areaGrid.clear();

  // Sort functions by timestamp (earliest first so later ones overwrite)
  const sortedFunctions = [...functions].sort((a, b) => a.timestamp - b.timestamp);

  for (const func of sortedFunctions) {
    const cells = computeFunctionCells(func);
    for (const cell of cells) {
      const existing = areaGrid.get(cell.key);
      // Last-writer-wins: overwrite if this function is newer or cell is unoccupied
      if (!existing || cell.timestamp >= existing.timestamp) {
        areaGrid.set(cell.key, {
          playerId: cell.playerId,
          functionId: cell.functionId,
          timestamp: cell.timestamp
        });
      }
    }
  }

  // Update player areas
  updatePlayerAreas();
};

/**
 * Update each player's area count from the grid.
 */
const updatePlayerAreas = () => {
  // Reset all player areas
  for (const pid in players) {
    players[pid].area = 0;
  }

  // Count cells per player
  for (const [, cell] of areaGrid) {
    if (players[cell.playerId]) {
      players[cell.playerId].area++;
    }
  }

  // Update leaderboard
  updateLeaderboard();
};

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

/** Rebuild the leaderboard from current player data */
const updateLeaderboard = () => {
  leaderboard = Object.values(players)
    .map(p => ({
      id: p.id,
      nickname: p.nickname,
      color: p.color,
      area: p.area
    }))
    .sort((a, b) => b.area - a.area);
};

/** Broadcast the leaderboard to all connected clients */
const broadcastLeaderboard = () => {
  io.emit('leaderboard', leaderboard);
};

// ---------------------------------------------------------------------------
// Round Management
// ---------------------------------------------------------------------------

/** Start a new round */
const startRound = () => {
  round.state = 'PLAYING';
  round.timeRemaining = round.duration;
  round.endTime = Date.now() + round.duration * 1000;

  console.log(`[ROUND] Round started! Duration: ${round.duration}s`);
  io.emit('round-start', { duration: round.duration, endTime: round.endTime });

  // Start the tick interval
  if (tickInterval) clearInterval(tickInterval);
  tickInterval = setInterval(tickRound, TICK_INTERVAL_MS);
};

/** Tick the round timer (called every second) */
const tickRound = () => {
  if (round.state !== 'PLAYING') return;

  round.timeRemaining = Math.max(0, Math.ceil((round.endTime - Date.now()) / 1000));
  io.emit('round-tick', { timeRemaining: round.timeRemaining });

  if (round.timeRemaining <= 0) {
    endRound();
  }
};

/** End the current round, show results */
const endRound = () => {
  round.state = 'RESULTS';
  if (tickInterval) clearInterval(tickInterval);

  // Determine winner and standings
  updateLeaderboard();
  const standings = [...leaderboard];
  const winner = standings.length > 0 ? standings[0] : null;

  console.log(`[ROUND] Round ended! Winner: ${winner ? winner.nickname : 'nobody'} with area ${winner ? winner.area : 0}`);
  io.emit('round-end', { winner, standings });

  // Auto-restart after RESULTS_DURATION
  round.resultsTimer = setTimeout(() => {
    resetRound();
  }, RESULTS_DURATION * 1000);
};

/** Reset for a new round */
const resetRound = () => {
  // Clear all functions and area grid
  functions.length = 0;
  areaGrid.clear();

  // Reset player state for new round
  for (const pid in players) {
    players[pid].functions = [];
    players[pid].area = 0;
    players[pid].lastSubmission = null;
    players[pid].spawnX = null;
    players[pid].spawnY = null;
    players[pid].level = 1;
  }

  leaderboard = [];

  // Go back to WAITING
  round.state = 'WAITING';
  round.timeRemaining = round.duration;
  round.endTime = null;

  console.log('[ROUND] New round — waiting for players to spawn');

  // Broadcast fresh game state
  io.emit('game-state', buildGameState());
};

/** Build the full game state object for a client */
const buildGameState = () => ({
  players: { ...players },
  functions: [...functions],
  round: {
    state: round.state,
    timeRemaining: round.timeRemaining,
    duration: round.duration
  },
  leaderboard: [...leaderboard]
});

// ---------------------------------------------------------------------------
// Player Management
// ---------------------------------------------------------------------------

/**
 * Create a new player object.
 */
const createPlayer = (id, nickname, color) => ({
  id,
  nickname: nickname || `Player_${id.substr(0, 4)}`,
  color: color || '#ffffff',
  spawnX: null,
  spawnY: null,
  functions: [],
  area: 0,
  level: 1,
  lastSubmission: null
});

/**
 * Remove a player and clean up their functions/area.
 */
const removePlayer = (playerId) => {
  const player = players[playerId];
  if (!player) return;

  console.log(`[PLAYER] ${player.nickname} (${playerId}) disconnected`);

  // Remove player's functions
  for (let i = functions.length - 1; i >= 0; i--) {
    if (functions[i].playerId === playerId) {
      functions.splice(i, 1);
    }
  }

  delete players[playerId];

  // Recalculate areas without that player
  recalculateAllAreas();

  io.emit('player-left', { id: playerId });
  broadcastLeaderboard();

  // If no players left and round is playing, we can let it run or stop
  // (Let it run — it'll just end naturally)
};

// ---------------------------------------------------------------------------
// Socket.io Event Handlers
// ---------------------------------------------------------------------------

io.on('connection', (socket) => {
  console.log(`[SOCKET] New connection: ${socket.id}`);

  // ---- JOIN ----
  socket.on('join', (data) => {
    const { nickname, color } = data || {};
    const playerId = socket.id;

    // Create player
    const player = createPlayer(playerId, nickname, color);
    players[playerId] = player;

    console.log(`[PLAYER] ${player.nickname} (${playerId}) joined with color ${player.color}`);

    // Send full game state to this client
    socket.emit('game-state', buildGameState());

    // Notify others
    socket.broadcast.emit('player-joined', {
      id: player.id,
      nickname: player.nickname,
      color: player.color
    });
  });

  // ---- SPAWN ----
  socket.on('spawn', (data) => {
    const { x, y } = data || {};
    const player = players[socket.id];
    if (!player) {
      socket.emit('error', { message: 'You must join before spawning' });
      return;
    }

    // Clamp spawn position to grid bounds
    player.spawnX = clamp(x || 0, GRID_MIN, GRID_MAX);
    player.spawnY = clamp(y || 0, GRID_MIN, GRID_MAX);

    console.log(`[PLAYER] ${player.nickname} spawned at (${player.spawnX}, ${player.spawnY})`);

    io.emit('player-spawned', {
      id: player.id,
      x: player.spawnX,
      y: player.spawnY
    });

    // Auto-start round if WAITING
    if (round.state === 'WAITING') {
      startRound();
    }
  });

  // ---- SUBMIT FUNCTION ----
  socket.on('submit-function', (data) => {
    const { expression, type } = data || {};
    const playerId = socket.id;
    const player = players[playerId];

    if (!player) {
      socket.emit('error', { message: 'You must join before submitting functions' });
      return;
    }

    if (player.spawnX === null || player.spawnY === null) {
      socket.emit('error', { message: 'You must spawn before submitting functions' });
      return;
    }

    if (round.state !== 'PLAYING') {
      socket.emit('error', { message: 'Round is not in progress' });
      return;
    }

    // Validate the function
    const validation = validateFunction(expression, type, playerId);
    if (!validation.valid) {
      if (validation.error === 'cooldown') {
        socket.emit('cooldown', { remaining: validation.cooldownRemaining });
      } else {
        socket.emit('error', { message: validation.error });
      }
      return;
    }

    // Create function data
    const funcData = {
      id: generateId(),
      playerId,
      expression,
      type,
      domain: [GRID_MIN, GRID_MAX],
      timestamp: Date.now(),
      brushWidth: 2
    };

    // Add to global functions list and player's functions
    functions.push(funcData);
    player.functions.push(funcData.id);
    player.lastSubmission = Date.now();

    console.log(`[FUNC] ${player.nickname} submitted: ${type} → "${expression}" (id: ${funcData.id})`);

    // Recalculate areas
    recalculateAllAreas();

    // Broadcast
    io.emit('function-added', {
      id: funcData.id,
      playerId: funcData.playerId,
      expression: funcData.expression,
      type: funcData.type,
      domain: funcData.domain,
      timestamp: funcData.timestamp,
      brushWidth: funcData.brushWidth
    });

    broadcastLeaderboard();
  });

  // ---- DELETE FUNCTION ----
  socket.on('delete-function', (data) => {
    const { functionId } = data || {};
    const playerId = socket.id;
    const player = players[playerId];

    if (!player) {
      socket.emit('error', { message: 'Player not found' });
      return;
    }

    // Find and remove the function
    const funcIndex = functions.findIndex(f => f.id === functionId && f.playerId === playerId);
    if (funcIndex === -1) {
      socket.emit('error', { message: 'Function not found or not owned by you' });
      return;
    }

    functions.splice(funcIndex, 1);
    player.functions = player.functions.filter(fid => fid !== functionId);

    console.log(`[FUNC] ${player.nickname} deleted function ${functionId}`);

    // Recalculate areas
    recalculateAllAreas();

    // Broadcast
    io.emit('function-removed', { playerId, functionId });
    broadcastLeaderboard();
  });

  // ---- DISCONNECT ----
  socket.on('disconnect', () => {
    removePlayer(socket.id);
  });
});

// ---------------------------------------------------------------------------
// Periodic Broadcasts
// ---------------------------------------------------------------------------

// Broadcast leaderboard every 2 seconds
leaderboardInterval = setInterval(() => {
  if (round.state === 'PLAYING') {
    broadcastLeaderboard();
  }
}, LEADERBOARD_INTERVAL_MS);

// ---------------------------------------------------------------------------
// Server Start
// ---------------------------------------------------------------------------

server.listen(PORT, () => {
  console.log(`Func.io server running on port ${PORT}`);
});
