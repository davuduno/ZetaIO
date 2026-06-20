export class Renderer {
    constructor(canvas, minimapCanvas, camera) {
        this.canvas = canvas;
        this.minimapCanvas = minimapCanvas;
        this.camera = camera;
        
        this.ctx = canvas.getContext('2d', { alpha: false }); // Optimize if background is opaque
        this.minimapCtx = minimapCanvas.getContext('2d');
        
        // Configuration
        this.gridSize = 1;      // Basic unit
        this.majorGridSize = 5; // Major grid lines every 5 units
        this.worldBounds = { minX: -100, maxX: 100, minY: -100, maxY: 100 };
    }

    resize() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }

    render(gameState, particles, previewPoints) {
        // 1. Clear canvas
        this.ctx.fillStyle = '#0a0a1a'; // Match CSS --bg-primary
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        // Save context state before applying camera
        this.ctx.save();
        
        // 2. Apply camera transform
        this.camera.applyTransform(this.ctx);

        // 3. Draw grid (scale invariant background)
        this.drawGrid();

        // 4. Draw territory
        this.drawTerritory(gameState);

        // 5. Draw all function curves
        if (gameState.functions) {
            for (const func of gameState.functions) {
                const player = gameState.players[func.playerId];
                if (player && func.points) {
                    this.drawCurve(func.points, player.color, false, func.brushWidth || 2);
                }
            }
        }

        // 6. Draw preview curve
        if (previewPoints && previewPoints.length > 0) {
            // Get our color, or default to white
            const myColor = gameState.myId && gameState.players[gameState.myId] ? 
                            gameState.players[gameState.myId].color : '#ffffff';
            this.drawCurve(previewPoints, myColor, true, 2);
        }

        // 7. Draw player spawn markers
        this.drawPlayers(gameState.players, gameState.myId);

        // 8. Draw particles
        if (particles) {
            particles.render(this.ctx, this.camera);
        }

        // 9. Restore transform
        this.ctx.restore();

        // 10. Draw minimap
        this.drawMinimap(gameState);
    }

    drawGrid() {
        const bounds = this.camera.getVisibleBounds();
        const ctx = this.ctx;
        
        // Determine grid density based on zoom to prevent overcrowding
        let currentGridSize = this.gridSize;
        if (this.camera.zoom < 0.3) currentGridSize = 5;
        if (this.camera.zoom < 0.08) currentGridSize = 20;

        ctx.lineWidth = 1 / (this.camera.pixelsPerUnit * this.camera.zoom); // Constant screen width of 1px
        const thinLine = ctx.lineWidth;
        const thickLine = ctx.lineWidth * 2;

        // Snap bounds to grid
        const startX = Math.floor(bounds.minX / currentGridSize) * currentGridSize;
        const endX = Math.ceil(bounds.maxX / currentGridSize) * currentGridSize;
        const startY = Math.floor(bounds.minY / currentGridSize) * currentGridSize;
        const endY = Math.ceil(bounds.maxY / currentGridSize) * currentGridSize;

        ctx.beginPath();
        
        // Vertical lines
        for (let x = startX; x <= endX; x += currentGridSize) {
            if (x === 0) continue; // Skip axis
            ctx.moveTo(x, startY);
            ctx.lineTo(x, endY);
        }
        
        // Horizontal lines
        for (let y = startY; y <= endY; y += currentGridSize) {
            if (y === 0) continue; // Skip axis
            ctx.moveTo(startX, y);
            ctx.lineTo(endX, y);
        }
        
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.stroke();

        // Axes
        ctx.beginPath();
        ctx.moveTo(0, bounds.minY);
        ctx.lineTo(0, bounds.maxY);
        ctx.moveTo(bounds.minX, 0);
        ctx.lineTo(bounds.maxX, 0);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
        ctx.lineWidth = thickLine;
        ctx.stroke();
    }

    drawTerritory(gameState) {
        if (!gameState.territory) return; // territory is a Map: "x,y" -> {playerId, ...}
        
        const bounds = this.camera.getVisibleBounds();
        const ctx = this.ctx;

        // Group territory cells by player to minimize context state changes
        const cellsByPlayer = {};
        
        // Iterating a Map or object representation of territory
        // To be safe against large maps, we should iterate only visible area ideally, 
        // but if it's stored sparsely, we can iterate the whole thing.
        
        const isMap = gameState.territory instanceof Map;
        const entries = isMap ? gameState.territory.entries() : Object.entries(gameState.territory);
        
        for (const [coordStr, cellData] of entries) {
            const [cxStr, cyStr] = coordStr.split(',');
            const cx = parseInt(cxStr, 10);
            const cy = parseInt(cyStr, 10);
            
            // Culling
            if (cx < bounds.minX - 1 || cx > bounds.maxX + 1 || cy < bounds.minY - 1 || cy > bounds.maxY + 1) {
                continue;
            }

            const pId = cellData.playerId;
            if (!cellsByPlayer[pId]) cellsByPlayer[pId] = [];
            cellsByPlayer[pId].push({ x: cx, y: cy });
        }

        // Draw
        ctx.save();
        for (const pId in cellsByPlayer) {
            const player = gameState.players[pId];
            if (!player) continue;
            
            // Fill color with low alpha
            ctx.fillStyle = player.color;
            ctx.globalAlpha = 0.2;
            
            ctx.beginPath();
            for (const cell of cellsByPlayer[pId]) {
                // Assuming cell coordinates represent the bottom-left corner of a 1x1 grid cell
                ctx.rect(cell.x, cell.y, 1, 1);
            }
            ctx.fill();
        }
        ctx.restore();
    }

    drawCurve(points, color, isPreview = false, brushWidth = 2) {
        if (!points || points.length < 2) return;

        const ctx = this.ctx;
        ctx.save();

        ctx.strokeStyle = color;
        // Inversely scale line width so it stays constant on screen, but it looks cooler if it scales slightly
        const baseWidth = isPreview ? 2 : 3;
        ctx.lineWidth = baseWidth / (this.camera.pixelsPerUnit * this.camera.zoom); 
        
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        if (isPreview) {
            // For preview, we have to scale the dash array to world space too
            const dashSize = 10 / (this.camera.pixelsPerUnit * this.camera.zoom);
            ctx.setLineDash([dashSize, dashSize]);
            ctx.globalAlpha = 0.5;
            ctx.shadowBlur = 0;
        } else {
            ctx.shadowColor = color;
            // Shadow blur doesn't scale with transform well in all browsers, so we keep it modest
            ctx.shadowBlur = 10 / this.camera.zoom; 
            ctx.globalAlpha = 1.0;
        }

        ctx.beginPath();
        let isDrawing = false;

        for (let i = 0; i < points.length; i++) {
            const pt = points[i];
            
            if (isDrawing) {
                ctx.lineTo(pt.x, pt.y);
            } else {
                ctx.moveTo(pt.x, pt.y);
                isDrawing = true;
            }
        }
        ctx.stroke();
        ctx.restore();
    }

    drawPlayers(players, myId) {
        const ctx = this.ctx;
        const scale = 1 / (this.camera.pixelsPerUnit * this.camera.zoom);
        const markerSize = 8 * scale;
        
        ctx.save();
        for (const id in players) {
            const p = players[id];
            if (p.spawnX === undefined || p.spawnY === undefined) continue;
            
            ctx.strokeStyle = p.color;
            ctx.lineWidth = 2 * scale;
            ctx.shadowColor = p.color;
            ctx.shadowBlur = 10 / this.camera.zoom;
            
            // Draw cross
            ctx.beginPath();
            ctx.moveTo(p.spawnX - markerSize, p.spawnY);
            ctx.lineTo(p.spawnX + markerSize, p.spawnY);
            ctx.moveTo(p.spawnX, p.spawnY - markerSize);
            ctx.lineTo(p.spawnX, p.spawnY + markerSize);
            ctx.stroke();

            // Highlight current player
            if (id === myId) {
                ctx.beginPath();
                // Pulsing ring
                const time = performance.now() / 500;
                const ringScale = 1 + 0.5 * Math.sin(time);
                ctx.arc(p.spawnX, p.spawnY, markerSize * 1.5 * ringScale, 0, Math.PI * 2);
                ctx.globalAlpha = 0.5;
                ctx.stroke();
                ctx.globalAlpha = 1.0;
            }

            // Draw label
            ctx.save();
            ctx.translate(p.spawnX, p.spawnY);
            // Invert Y back so text isn't upside down
            ctx.scale(scale, -scale); 
            ctx.fillStyle = '#ffffff';
            ctx.font = '14px Inter';
            ctx.textAlign = 'center';
            ctx.shadowBlur = 4;
            ctx.shadowColor = '#000000';
            ctx.fillText(p.nickname, 0, -15);
            ctx.restore();
        }
        ctx.restore();
    }

    drawMinimap(gameState) {
        const ctx = this.minimapCtx;
        const w = this.minimapCanvas.width;
        const h = this.minimapCanvas.height;
        
        // Clear
        ctx.fillStyle = 'rgba(10, 10, 26, 0.9)';
        ctx.fillRect(0, 0, w, h);
        
        // Map bounds [-100, 100] to [0, w/h]
        const range = 200; // max - min = 100 - (-100)
        
        const worldToMinimap = (wx, wy) => {
            return {
                x: ((wx + 100) / range) * w,
                y: h - ((wy + 100) / range) * h // Invert Y
            };
        };

        // Draw territory blobs (simplified)
        // We just draw the players' spawn points and an area indicator around it
        for (const id in gameState.players) {
            const p = gameState.players[id];
            if (p.spawnX === undefined || p.spawnY === undefined) continue;
            
            const pos = worldToMinimap(p.spawnX, p.spawnY);
            
            // Draw area indicator (approximate size based on score)
            const areaRadius = Math.max(2, Math.sqrt(p.area || 0) * 0.5);
            
            ctx.fillStyle = p.color;
            ctx.globalAlpha = 0.3;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, areaRadius, 0, Math.PI * 2);
            ctx.fill();
            
            // Draw player dot
            ctx.globalAlpha = 1.0;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, 2, 0, Math.PI * 2);
            ctx.fill();
            
            if (id === gameState.myId) {
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 1;
                ctx.stroke();
            }
        }
        
        // Draw camera viewport
        const bounds = this.camera.getVisibleBounds();
        const tl = worldToMinimap(bounds.minX, bounds.maxY);
        const br = worldToMinimap(bounds.maxX, bounds.minY);
        
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.lineWidth = 1;
        ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    }
}
