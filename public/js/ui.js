export class UI {
    constructor() {
        this.cacheDOM();
    }

    cacheDOM() {
        this.screens = {
            'menu-screen': document.getElementById('menu-screen'),
            'game-screen': document.getElementById('game-screen'),
            'results-screen': document.getElementById('results-screen')
        };
        
        // Menu
        this.nicknameInput = document.getElementById('nickname-input');
        this.colorInput = document.getElementById('color-input');
        this.playBtn = document.getElementById('play-btn');
        this.colorBtns = document.querySelectorAll('.color-btn');
        
        // Game - Top
        this.timerDisplay = document.getElementById('timer-display');
        this.roundStatus = document.getElementById('round-status');
        
        // Game - Left
        this.playerInfo = document.getElementById('player-info');
        this.areaCounter = document.getElementById('area-counter');
        this.functionType = document.getElementById('function-type');
        this.functionInput = document.getElementById('function-input');
        this.parametricInputs = document.getElementById('parametric-inputs');
        this.paramXInput = document.getElementById('param-x-input');
        this.paramYInput = document.getElementById('param-y-input');
        this.submitBtn = document.getElementById('submit-btn');
        this.functionCount = document.getElementById('function-count');
        this.functionList = document.getElementById('function-list');
        
        // Game - Right
        this.leaderboardList = document.getElementById('leaderboard-list');
        
        // Game - Overlays
        this.toastContainer = document.getElementById('toast-container');
        this.spawnOverlay = document.getElementById('spawn-overlay');
        
        // Results
        this.winnerDisplay = document.getElementById('winner-display');
        this.resultsList = document.getElementById('results-list');
        this.playAgainBtn = document.getElementById('play-again-btn');
    }

    showScreen(screenId) {
        for (const id in this.screens) {
            if (this.screens[id]) {
                this.screens[id].classList.remove('active');
            }
        }
        if (this.screens[screenId]) {
            this.screens[screenId].classList.add('active');
        }
    }

    initMenu(onPlay) {
        // Setup color picker
        let selectedColor = '#ff006e';
        
        // Select first preset by default
        if (this.colorBtns.length > 0) {
            this.colorBtns[0].classList.add('selected');
            selectedColor = this.colorBtns[0].getAttribute('data-color');
            this.colorInput.value = selectedColor;
        }

        const clearColorSelection = () => {
            this.colorBtns.forEach(b => b.classList.remove('selected'));
            this.colorInput.parentElement.classList.remove('selected');
        };

        this.colorBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                clearColorSelection();
                btn.classList.add('selected');
                selectedColor = btn.getAttribute('data-color');
                this.colorInput.value = selectedColor; // Sync native input
            });
        });

        this.colorInput.addEventListener('input', (e) => {
            clearColorSelection();
            this.colorInput.parentElement.classList.add('selected');
            selectedColor = e.target.value;
        });

        // Play button
        const triggerPlay = () => {
            const nickname = this.nicknameInput.value.trim() || 'Player' + Math.floor(Math.random() * 1000);
            onPlay(nickname, selectedColor);
        };

        this.playBtn.addEventListener('click', triggerPlay);
        this.nicknameInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') triggerPlay();
        });
        
        // Results play again
        this.playAgainBtn.addEventListener('click', () => {
            this.showScreen('menu-screen');
        });
    }

    initGame(callbacks) {
        // Dropdown toggle
        this.functionType.addEventListener('change', (e) => {
            if (e.target.value === 'parametric') {
                this.functionInput.style.display = 'none';
                this.parametricInputs.style.display = 'block';
            } else {
                this.functionInput.style.display = 'block';
                this.parametricInputs.style.display = 'none';
                
                // Update placeholder based on type
                if (e.target.value === 'y=f(x)') this.functionInput.placeholder = 'sin(x) * 3';
                else if (e.target.value === 'x=f(y)') this.functionInput.placeholder = 'y^2 / 10';
                else if (e.target.value === 'polar') this.functionInput.placeholder = '2 + cos(4*theta)';
            }
        });

        const triggerSubmit = () => {
            if (this.submitBtn.disabled) return;
            const type = this.functionType.value;
            let expr = '';
            
            if (type === 'parametric') {
                const x = this.paramXInput.value.trim();
                const y = this.paramYInput.value.trim();
                if (!x || !y) return;
                expr = JSON.stringify({ x, y });
            } else {
                expr = this.functionInput.value.trim();
                if (!expr) return;
            }
            
            callbacks.onSubmitFunction(expr, type);
        };

        this.submitBtn.addEventListener('click', triggerSubmit);
        
        this.functionInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') triggerSubmit();
        });
        this.paramXInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') triggerSubmit();
        });
        this.paramYInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') triggerSubmit();
        });
    }

    updateTimer(seconds) {
        if (seconds < 0) seconds = 0;
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        this.timerDisplay.textContent = `${m}:${s.toString().padStart(2, '0')}`;
        
        if (seconds <= 10 && seconds > 0) {
            this.timerDisplay.style.color = 'var(--danger)';
            this.timerDisplay.style.animation = 'pulse-scale 1s infinite';
        } else {
            this.timerDisplay.style.color = 'var(--neon-blue)';
            this.timerDisplay.style.animation = 'none';
        }
    }

    updateLeaderboard(entries, myId) {
        this.leaderboardList.innerHTML = '';
        
        if (!entries || entries.length === 0) {
            this.leaderboardList.innerHTML = '<div class="text-muted text-center" style="padding: 10px;">No players</div>';
            return;
        }

        entries.forEach((entry, idx) => {
            const isMe = entry.id === myId;
            const el = document.createElement('div');
            el.className = `lb-item ${isMe ? 'is-me' : ''}`;
            
            el.innerHTML = `
                <div class="lb-rank">${idx + 1}</div>
                <div class="lb-color" style="background-color: ${entry.color}; box-shadow: 0 0 5px ${entry.color}"></div>
                <div class="lb-name">${this.escapeHTML(entry.nickname)}</div>
                <div class="lb-area">${Math.round(entry.area || 0)}</div>
            `;
            
            this.leaderboardList.appendChild(el);
        });
    }

    updateArea(area) {
        this.areaCounter.textContent = `Territory: ${Math.round(area || 0)} sq units`;
    }

    updateFunctionList(functions, onDelete) {
        this.functionList.innerHTML = '';
        
        if (!functions || functions.length === 0) {
            this.functionList.innerHTML = '<div class="text-muted" style="padding: 10px; text-align: center; font-style: italic;">No active functions</div>';
            return;
        }

        functions.forEach(f => {
            const el = document.createElement('div');
            el.className = 'function-item';
            
            let displayExpr = f.expression;
            if (f.type === 'parametric') {
                try {
                    const parsed = JSON.parse(f.expression);
                    displayExpr = `x=${parsed.x}, y=${parsed.y}`;
                } catch(e) {}
            }
            
            let prefix = 'y=';
            if (f.type === 'x=f(y)') prefix = 'x=';
            if (f.type === 'polar') prefix = 'r=';
            if (f.type === 'parametric') prefix = '';
            
            el.innerHTML = `
                <div class="expr" title="${prefix}${displayExpr}">${prefix}${this.escapeHTML(displayExpr)}</div>
                <button class="delete-btn" title="Remove">×</button>
            `;
            
            el.querySelector('.delete-btn').addEventListener('click', () => {
                onDelete(f.id);
            });
            
            this.functionList.appendChild(el);
        });
    }

    updateFunctionCount(current, max) {
        this.functionCount.textContent = `${current} / ${max} functions`;
        if (current >= max) {
            this.functionCount.style.color = 'var(--warning)';
        } else {
            this.functionCount.style.color = 'var(--text-muted)';
        }
    }

    showCooldown(seconds) {
        this.submitBtn.disabled = true;
        this.submitBtn.classList.add('cooldown');
        const overlay = document.getElementById('cooldown-overlay');
        
        // Reset animation
        overlay.style.animation = 'none';
        overlay.offsetHeight; // Trigger reflow
        overlay.style.animation = `cooldown-sweep ${seconds}s linear forwards`;
        
        setTimeout(() => {
            this.submitBtn.disabled = false;
            this.submitBtn.classList.remove('cooldown');
        }, seconds * 1000);
    }

    showToast(message, type = 'info') {
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        
        let icon = 'ℹ️';
        if (type === 'success') icon = '✅';
        if (type === 'warning') icon = '⚠️';
        if (type === 'error') icon = '❌';
        
        toast.innerHTML = `<span>${icon}</span><span>${this.escapeHTML(message)}</span>`;
        this.toastContainer.appendChild(toast);
        
        setTimeout(() => {
            toast.classList.add('fading-out');
            setTimeout(() => {
                if (toast.parentNode) toast.parentNode.removeChild(toast);
            }, 300);
        }, 3000);
    }

    showSpawnOverlay() {
        this.spawnOverlay.classList.remove('hidden');
    }

    hideSpawnOverlay() {
        this.spawnOverlay.classList.add('hidden');
    }

    showResults(winner, standings) {
        if (winner) {
            this.winnerDisplay.textContent = `${winner.nickname} (${Math.round(winner.area)} units)`;
            this.winnerDisplay.style.color = winner.color;
            this.winnerDisplay.style.textShadow = `0 0 20px ${winner.color}`;
        } else {
            this.winnerDisplay.textContent = "Nobody";
            this.winnerDisplay.style.color = "var(--text-muted)";
            this.winnerDisplay.style.textShadow = "none";
        }
        
        this.resultsList.innerHTML = '';
        standings.forEach((entry, idx) => {
            const el = document.createElement('div');
            el.className = 'lb-item';
            el.innerHTML = `
                <div class="lb-rank">${idx + 1}</div>
                <div class="lb-color" style="background-color: ${entry.color}; box-shadow: 0 0 5px ${entry.color}"></div>
                <div class="lb-name">${this.escapeHTML(entry.nickname)}</div>
                <div class="lb-area">${Math.round(entry.area || 0)}</div>
            `;
            this.resultsList.appendChild(el);
        });
        
        this.showScreen('results-screen');
    }

    setPlayerInfo(nickname, color) {
        const dot = this.playerInfo.querySelector('.player-color-dot');
        const name = this.playerInfo.querySelector('.player-name');
        
        dot.style.backgroundColor = color;
        dot.style.color = color; // for shadow
        name.textContent = nickname;
    }

    getFunctionInput() {
        const type = this.functionType.value;
        let expr = '';
        if (type === 'parametric') {
            const x = this.paramXInput.value.trim();
            const y = this.paramYInput.value.trim();
            expr = JSON.stringify({ x, y });
        } else {
            expr = this.functionInput.value.trim();
        }
        return { expression: expr, type: type };
    }

    clearFunctionInput() {
        this.functionInput.value = '';
        this.paramXInput.value = '';
        this.paramYInput.value = '';
    }

    setRoundStatus(text) {
        this.roundStatus.textContent = text;
    }
    
    escapeHTML(str) {
        if (!str) return '';
        return str.replace(/[&<>'"]/g, 
            tag => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                "'": '&#39;',
                '"': '&quot;'
            }[tag] || tag)
        );
    }
}
