export class Camera {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        
        this.x = 0;
        this.y = 0;
        this.zoom = 1;
        
        this.targetX = 0;
        this.targetY = 0;
        this.targetZoom = 1;
        
        this.isDragging = false;
        this.dragStartX = 0;
        this.dragStartY = 0;
        this.dragCamStartX = 0;
        this.dragCamStartY = 0;
        
        this.minZoom = 0.05;
        this.maxZoom = 10;
        this.pixelsPerUnit = 40; // 40 pixels = 1 math unit at zoom=1
        
        this.setupControls();
    }

    worldToScreen(wx, wy) {
        const cx = this.canvas.width / 2;
        const cy = this.canvas.height / 2;
        const scale = this.pixelsPerUnit * this.zoom;
        
        return {
            x: cx + (wx - this.x) * scale,
            y: cy - (wy - this.y) * scale // Y is inverted in math vs screen
        };
    }

    screenToWorld(sx, sy) {
        const cx = this.canvas.width / 2;
        const cy = this.canvas.height / 2;
        const scale = this.pixelsPerUnit * this.zoom;
        
        return {
            x: this.x + (sx - cx) / scale,
            y: this.y - (sy - cy) / scale
        };
    }

    getVisibleBounds() {
        const topLeft = this.screenToWorld(0, 0);
        const bottomRight = this.screenToWorld(this.canvas.width, this.canvas.height);
        
        return {
            minX: topLeft.x,
            maxX: bottomRight.x,
            minY: bottomRight.y, // Math Y is smaller at bottom of screen
            maxY: topLeft.y
        };
    }

    update(dt) {
        // Smooth interpolation for panning and zooming
        const lerpFactor = Math.min(dt * 10, 1); // 10 is speed
        
        if (!this.isDragging) {
            this.x += (this.targetX - this.x) * lerpFactor;
            this.y += (this.targetY - this.y) * lerpFactor;
        }
        
        this.zoom += (this.targetZoom - this.zoom) * lerpFactor;
    }

    centerOn(wx, wy) {
        this.targetX = wx;
        this.targetY = wy;
    }

    setupControls() {
        const onPointerDown = (e) => {
            // Ignore if clicking UI
            if (e.target !== this.canvas) return;
            
            this.isDragging = true;
            this.dragStartX = e.clientX || (e.touches && e.touches[0].clientX);
            this.dragStartY = e.clientY || (e.touches && e.touches[0].clientY);
            this.dragCamStartX = this.x;
            this.dragCamStartY = this.y;
            
            // Sync targets so we don't snap back when releasing
            this.targetX = this.x;
            this.targetY = this.y;
        };

        const onPointerMove = (e) => {
            if (!this.isDragging) return;
            
            const currentX = e.clientX || (e.touches && e.touches[0].clientX);
            const currentY = e.clientY || (e.touches && e.touches[0].clientY);
            
            const dx = currentX - this.dragStartX;
            const dy = currentY - this.dragStartY;
            
            const scale = this.pixelsPerUnit * this.zoom;
            
            this.x = this.dragCamStartX - dx / scale;
            this.y = this.dragCamStartY + dy / scale; // + because screen Y is inverted
            
            this.targetX = this.x;
            this.targetY = this.y;
        };

        const onPointerUp = () => {
            this.isDragging = false;
        };

        this.canvas.addEventListener('mousedown', onPointerDown);
        window.addEventListener('mousemove', onPointerMove);
        window.addEventListener('mouseup', onPointerUp);
        
        // Touch support
        this.canvas.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) onPointerDown(e);
            // Pinch zoom handled below (simplified)
        }, { passive: false });
        
        window.addEventListener('touchmove', (e) => {
            if (e.touches.length === 1) onPointerMove(e);
        }, { passive: false });
        
        window.addEventListener('touchend', onPointerUp);

        // Zooming with scroll wheel
        this.canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            
            // Determine zoom direction and intensity
            const zoomAmount = e.deltaY > 0 ? 0.9 : 1.1;
            
            // Zoom towards mouse position
            const mouseWorldBefore = this.screenToWorld(e.clientX, e.clientY);
            
            this.targetZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.targetZoom * zoomAmount));
            
            // Adjust target X/Y so the mouse point stays fixed in world space
            // This happens instantly to the target to provide smooth zoom-to-mouse
            const targetScale = this.pixelsPerUnit * this.targetZoom;
            const cx = this.canvas.width / 2;
            const cy = this.canvas.height / 2;
            
            this.targetX = mouseWorldBefore.x - (e.clientX - cx) / targetScale;
            this.targetY = mouseWorldBefore.y + (e.clientY - cy) / targetScale;
            
        }, { passive: false });
    }

    applyTransform(ctx) {
        const cx = this.canvas.width / 2;
        const cy = this.canvas.height / 2;
        const scale = this.pixelsPerUnit * this.zoom;
        
        // Translate to center, apply scale (invert Y), translate to camera pos
        ctx.translate(cx, cy);
        ctx.scale(scale, -scale);
        ctx.translate(-this.x, -this.y);
    }
}
