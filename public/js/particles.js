export class ParticleSystem {
    constructor() {
        this.particles = [];
        this.maxParticles = 500;
        this.pool = []; // Simple object pool to reduce GC
    }

    getParticle() {
        if (this.pool.length > 0) {
            return this.pool.pop();
        }
        return {
            x: 0, y: 0,
            vx: 0, vy: 0,
            life: 0, maxLife: 0,
            size: 0, color: '#fff',
            alpha: 1
        };
    }

    emit(wx, wy, color, count = 20, options = {}) {
        const speed = options.speed || 5;
        const spread = options.spread || Math.PI * 2;
        const baseSize = options.size || 0.5;
        const lifetime = options.lifetime || 1;

        for (let i = 0; i < count; i++) {
            if (this.particles.length >= this.maxParticles) break;

            const p = this.getParticle();
            p.x = wx;
            p.y = wy;
            
            const angle = Math.random() * spread;
            const v = Math.random() * speed;
            p.vx = Math.cos(angle) * v;
            p.vy = Math.sin(angle) * v;
            
            p.maxLife = lifetime * (0.5 + Math.random() * 0.5);
            p.life = p.maxLife;
            p.size = baseSize * (0.5 + Math.random() * 0.5);
            p.color = color;
            p.alpha = 1;
            
            this.particles.push(p);
        }
    }

    emitAlongCurve(points, color, density = 0.1) {
        if (!points || points.length < 2) return;
        
        // Very basic: just drop particles at random points
        const numParticles = Math.min(Math.floor(points.length * density), 50);
        for(let i = 0; i < numParticles; i++) {
            const idx = Math.floor(Math.random() * points.length);
            const pt = points[idx];
            if(!pt || isNaN(pt.x) || isNaN(pt.y)) continue;
            
            this.emit(pt.x, pt.y, color, 1, {
                speed: 0.5,
                lifetime: 0.5,
                size: 0.3
            });
        }
    }

    update(dt) {
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            
            p.life -= dt;
            if (p.life <= 0) {
                this.pool.push(p);
                this.particles.splice(i, 1);
                continue;
            }
            
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            
            // Add slight friction
            p.vx *= 0.98;
            p.vy *= 0.98;
            
            p.alpha = p.life / p.maxLife;
        }
    }

    render(ctx, camera) {
        if (this.particles.length === 0) return;

        // Render particles in screen space for better glow control
        
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        
        for (const p of this.particles) {
            const screenPos = camera.worldToScreen(p.x, p.y);
            // Scale size with zoom, but keep a minimum size
            const renderSize = Math.max(1, p.size * camera.pixelsPerUnit * camera.zoom * 0.2);
            
            ctx.beginPath();
            ctx.arc(screenPos.x, screenPos.y, renderSize, 0, Math.PI * 2);
            ctx.fillStyle = p.color;
            ctx.globalAlpha = p.alpha;
            
            ctx.shadowBlur = 10;
            ctx.shadowColor = p.color;
            
            ctx.fill();
        }
        
        ctx.restore();
    }
}
