export class Network {
    constructor() {
        this.socket = null;
        this.playerId = null;
        this.callbacks = {};
    }

    connect() {
        // io() is globally available from the CDN script
        this.socket = io();
        this.setupListeners();
    }

    on(event, callback) {
        this.callbacks[event] = callback;
    }

    join(nickname, color) {
        if (this.socket) {
            this.socket.emit('join', { nickname, color });
        }
    }

    spawn(x, y) {
        if (this.socket) {
            this.socket.emit('spawn', { x, y });
        }
    }

    submitFunction(expression, type) {
        if (this.socket) {
            this.socket.emit('submit-function', { expression, type });
        }
    }

    deleteFunction(functionId) {
        if (this.socket) {
            this.socket.emit('delete-function', { functionId });
        }
    }

    setupListeners() {
        if (!this.socket) return;

        this.socket.on('connect', () => {
            console.log('Connected to server');
        });

        this.socket.on('disconnect', () => {
            console.log('Disconnected from server');
            if (this.callbacks['disconnect']) {
                this.callbacks['disconnect']();
            }
        });

        this.socket.on('game-state', (data) => {
            this.playerId = this.socket.id; // Store our assigned ID
            if (this.callbacks['game-state']) {
                this.callbacks['game-state'](data);
            }
        });

        const events = [
            'player-joined',
            'player-spawned',
            'player-left',
            'function-added',
            'function-removed',
            'leaderboard',
            'round-start',
            'round-end',
            'round-tick',
            'error',
            'cooldown'
        ];

        events.forEach(event => {
            this.socket.on(event, (data) => {
                if (this.callbacks[event]) {
                    this.callbacks[event](data);
                }
            });
        });
    }

    disconnect() {
        if (this.socket) {
            this.socket.disconnect();
            this.socket = null;
        }
    }
}
