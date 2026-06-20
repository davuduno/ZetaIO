import { Camera } from './camera.js';
import { ParticleSystem } from './particles.js';
import { MathEngine } from './mathEngine.js';
import { Network } from './network.js';
import { Renderer } from './renderer.js';
import { UI } from './ui.js';

// Game state object (mirrors server state)
const gameState = {
    players: {},      // id -> {nickname, color, spawnX, spawnY, functions, area}
    functions: [],    // all functions from all players
    territory: new Map(), // x,y -> {playerId, functionId, timestamp} (optional, we can reconstruct if needed, but if server sends it, we use it)
    round: { state: 'WAITING', timeRemaining: 0, duration: 300 },
    leaderboard: [],
    myId: null,
    hasSpawned: false
};

// Application state
let previewPoints = null;
let debounceTimeout = null;

function init() {
    const canvas = document.getElementById('game-canvas');
    const minimapCanvas = document.getElementById('minimap-canvas');
    
    const camera = new Camera(canvas);
    const particles = new ParticleSystem();
    const mathEngine = new MathEngine();
    const network = new Network();
    const renderer = new Renderer(canvas, minimapCanvas, camera);
    const ui = new UI();
    
    // Start on menu screen
    ui.showScreen('menu-screen');
    
    // Menu: Play button
    ui.initMenu((nickname, color) => {
        network.connect();
        network.join(nickname, color);
        
        gameState.myNickname = nickname;
        gameState.myColor = color;
        
        ui.setPlayerInfo(nickname, color);
    });
    
    // Process a function received from the server (evaluate and store points)
    const processFunction = (f) => {
        f.points = mathEngine.evaluateFunction(f.expression, f.type, f.domain, 2000);
        return f;
    };
    
    // Network event handlers
    network.on('game-state', (data) => {
        // Merge state
        gameState.myId = network.playerId;
        gameState.players = data.players || {};
        gameState.round = data.round || gameState.round;
        gameState.leaderboard = data.leaderboard || [];
        
        // Re-construct territory map if provided
        if (data.territory) {
            gameState.territory = new Map(Object.entries(data.territory));
        }

        // Evaluate all functions for rendering
        gameState.functions = (data.functions || []).map(processFunction);
        
        // Check if we already spawned
        const me = gameState.players[gameState.myId];
        gameState.hasSpawned = !!(me && me.spawnX !== undefined);
        
        ui.showScreen('game-screen');
        if (!gameState.hasSpawned) {
            ui.showSpawnOverlay();
        } else {
            ui.hideSpawnOverlay();
            if(me) camera.centerOn(me.spawnX, me.spawnY);
        }
        
        updateUI(ui, me);
    });
    
    network.on('player-joined', (p) => {
        gameState.players[p.id] = { ...p, functions: [] };
        ui.showToast(`${p.nickname} joined`, 'info');
    });
    
    network.on('player-spawned', (data) => {
        if (gameState.players[data.id]) {
            gameState.players[data.id].spawnX = data.x;
            gameState.players[data.id].spawnY = data.y;
            
            if (data.id === gameState.myId) {
                gameState.hasSpawned = true;
                ui.hideSpawnOverlay();
                camera.centerOn(data.x, data.y);
            }
        }
    });
    
    network.on('player-left', (data) => {
        if (gameState.players[data.id]) {
            ui.showToast(`${gameState.players[data.id].nickname} left`, 'info');
            delete gameState.players[data.id];
        }
    });
    
    network.on('function-added', (data) => {
        const processed = processFunction(data);
        gameState.functions.push(processed);
        
        // Add to player's local function list
        if (gameState.players[data.playerId]) {
            if (!gameState.players[data.playerId].functions) gameState.players[data.playerId].functions = [];
            gameState.players[data.playerId].functions.push(data.id);
        }
        
        // Particles burst along the curve
        if (gameState.players[data.playerId]) {
            particles.emitAlongCurve(processed.points, gameState.players[data.playerId].color);
        }
        
        // Update UI if it's us
        if (data.playerId === gameState.myId) {
            const me = gameState.players[gameState.myId];
            ui.clearFunctionInput();
            previewPoints = null;
            if(me) {
                const myFuncs = gameState.functions.filter(f => f.playerId === gameState.myId);
                ui.updateFunctionList(myFuncs, (fId) => network.deleteFunction(fId));
                ui.updateFunctionCount(myFuncs.length, 6);
            }
        }
        
        // Let server authoritative territory take over later, we just show curve instantly
    });
    
    network.on('function-removed', (data) => {
        gameState.functions = gameState.functions.filter(f => f.id !== data.functionId);
        if (gameState.players[data.playerId]) {
            gameState.players[data.playerId].functions = gameState.players[data.playerId].functions.filter(id => id !== data.functionId);
        }
        
        if (data.playerId === gameState.myId) {
            const myFuncs = gameState.functions.filter(f => f.playerId === gameState.myId);
            ui.updateFunctionList(myFuncs, (fId) => network.deleteFunction(fId));
            ui.updateFunctionCount(myFuncs.length, 6);
        }
    });
    
    network.on('leaderboard', (board) => {
        gameState.leaderboard = board;
        ui.updateLeaderboard(board, gameState.myId);
        
        // Update our area
        const meObj = board.find(p => p.id === gameState.myId);
        if (meObj) {
            ui.updateArea(meObj.area);
            if (gameState.players[gameState.myId]) {
                gameState.players[gameState.myId].area = meObj.area;
            }
        }
    });
    
    network.on('round-start', (data) => {
        gameState.round.state = 'PLAYING';
        gameState.round.duration = data.duration;
        ui.showToast('Round Started!', 'success');
        ui.setRoundStatus('ROUND IN PROGRESS');
    });
    
    network.on('round-end', (data) => {
        gameState.round.state = 'RESULTS';
        ui.showResults(data.winner, data.standings);
    });
    
    network.on('round-tick', (data) => {
        gameState.round.timeRemaining = data.timeRemaining;
        ui.updateTimer(data.timeRemaining);
        
        // Also update territory if server sent it (e.g. periodically syncing)
        if (data.territory) {
            gameState.territory = new Map(Object.entries(data.territory));
        }
        if (data.state) {
            gameState.round.state = data.state;
            if (data.state === 'WAITING') {
                ui.setRoundStatus('Waiting for players...');
            } else if (data.state === 'PLAYING') {
                ui.setRoundStatus('ROUND IN PROGRESS');
            }
        }
    });
    
    network.on('error', (data) => {
        ui.showToast(data.message, 'error');
    });
    
    network.on('cooldown', (data) => {
        ui.showCooldown(data.remaining);
    });
    
    // UI Callbacks
    ui.initGame({
        onSubmitFunction: (expr, type) => {
            // Client side validation
            const val = mathEngine.validate(expr, type);
            if (!val.valid) {
                ui.showToast(val.error, 'error');
                return;
            }
            network.submitFunction(expr, type);
        },
        onDeleteFunction: (functionId) => {
            network.deleteFunction(functionId);
        }
    });
    
    // Spawning logic
    canvas.addEventListener('click', (e) => {
        if (!gameState.hasSpawned && gameState.myId) {
            const worldPos = camera.screenToWorld(e.clientX, e.clientY);
            // Spawn only within a reasonable area
            if (Math.abs(worldPos.x) > 90 || Math.abs(worldPos.y) > 90) {
                ui.showToast('Too close to edge, pick closer to center', 'warning');
                return;
            }
            network.spawn(worldPos.x, worldPos.y);
        }
    });
    
    // Live preview updating
    const updatePreview = () => {
        const inputData = ui.getFunctionInput();
        if (!inputData.expression) {
            previewPoints = null;
            return;
        }
        
        const val = mathEngine.validate(inputData.expression, inputData.type);
        if (val.valid) {
            // Evaluate using a slightly smaller domain or fewer points for perf if needed, 
            // but mathjs is usually fast enough for 500 points.
            previewPoints = mathEngine.evaluateFunction(inputData.expression, inputData.type, [-100, 100], 500);
        } else {
            previewPoints = null;
        }
    };

    const setupLivePreview = (el) => {
        if(!el) return;
        el.addEventListener('input', () => {
            clearTimeout(debounceTimeout);
            debounceTimeout = setTimeout(updatePreview, 150);
        });
    };
    setupLivePreview(document.getElementById('function-input'));
    setupLivePreview(document.getElementById('param-x-input'));
    setupLivePreview(document.getElementById('param-y-input'));
    document.getElementById('function-type').addEventListener('change', updatePreview);

    function updateUI(uiInstance, me) {
        if (!me) return;
        uiInstance.updateArea(me.area);
        const myFuncs = gameState.functions.filter(f => f.playerId === gameState.myId);
        uiInstance.updateFunctionList(myFuncs, (fId) => network.deleteFunction(fId));
        uiInstance.updateFunctionCount(myFuncs.length, 6);
        uiInstance.updateLeaderboard(gameState.leaderboard, gameState.myId);
    }

    // Main Game Loop
    let lastTime = performance.now();
    function gameLoop(now) {
        const dt = (now - lastTime) / 1000;
        lastTime = now;
        
        if (ui.screens['game-screen'].classList.contains('active')) {
            camera.update(dt);
            particles.update(dt);
            renderer.render(gameState, particles, previewPoints);
        }
        
        requestAnimationFrame(gameLoop);
    }
    
    // Handle resize
    window.addEventListener('resize', () => {
        renderer.resize();
        // Minimap resize logic if needed (it's fixed size in CSS though)
    });
    renderer.resize();
    
    // Start loop
    requestAnimationFrame(gameLoop);
}

document.addEventListener('DOMContentLoaded', init);
