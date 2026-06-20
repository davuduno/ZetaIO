// MathEngine uses the globally available 'math' object from math.js
export class MathEngine {
    constructor() {
        this.whitelist = ['sin', 'cos', 'tan', 'abs', 'sqrt', 'exp', 'log', 'pow', 'ceil', 'floor', 'round', 'atan', 'asin', 'acos', 'sign', 'min', 'max', 'pi', 'e'];
    }

    validate(expression, type) {
        if (!expression || expression.trim() === '') {
            return { valid: false, error: 'Expression cannot be empty' };
        }
        if (expression.length > 200) {
            return { valid: false, error: 'Expression too long (max 200 chars)' };
        }

        try {
            if (type === 'parametric') {
                const parsed = this.parseParametric(expression);
                math.compile(parsed.x);
                math.compile(parsed.y);
            } else {
                math.compile(expression);
            }
            // Basic compilation check passes
            return { valid: true, error: null };
        } catch (err) {
            return { valid: false, error: 'Syntax error: ' + err.message };
        }
    }

    parseParametric(expression) {
        try {
            return JSON.parse(expression);
        } catch (e) {
            return { x: 't', y: 't' }; // Fallback
        }
    }

    evaluateFunction(expression, type, domain = [-100, 100], numPoints = 2000) {
        try {
            switch (type) {
                case 'y=f(x)':
                    return this.evaluateYofX(expression, domain, numPoints);
                case 'x=f(y)':
                    return this.evaluateXofY(expression, domain, numPoints);
                case 'polar':
                    return this.evaluatePolar(expression, domain, numPoints);
                case 'parametric':
                    const parsed = this.parseParametric(expression);
                    return this.evaluateParametric(parsed.x, parsed.y, domain, numPoints);
                default:
                    return [];
            }
        } catch (err) {
            console.error("Evaluation error:", err);
            return [];
        }
    }

    _filterPoint(x, y, lastX, lastY) {
        // Skip NaN, Infinity, or crazy values
        if (isNaN(x) || isNaN(y) || !isFinite(x) || !isFinite(y)) return null;
        if (Math.abs(x) > 200 || Math.abs(y) > 200) return null;

        // Skip massive jumps (e.g. tan(x) asymptotes)
        if (lastX !== null && lastY !== null) {
            const distSq = (x - lastX) ** 2 + (y - lastY) ** 2;
            if (distSq > 2500) { // jump larger than 50 units
                return null;
            }
        }
        
        return { x, y };
    }

    evaluateYofX(expr, domain, numPoints) {
        const compiled = math.compile(expr);
        const points = [];
        const step = (domain[1] - domain[0]) / numPoints;
        let lastPt = null;

        for (let x = domain[0]; x <= domain[1]; x += step) {
            try {
                const y = compiled.evaluate({ x: x });
                const pt = this._filterPoint(x, y, lastPt?.x ?? null, lastPt?.y ?? null);
                if (pt) {
                    points.push(pt);
                    lastPt = pt;
                } else {
                    lastPt = null; // Break path
                }
            } catch (e) {
                lastPt = null;
            }
        }
        return points;
    }

    evaluateXofY(expr, domain, numPoints) {
        const compiled = math.compile(expr);
        const points = [];
        const step = (domain[1] - domain[0]) / numPoints;
        let lastPt = null;

        for (let y = domain[0]; y <= domain[1]; y += step) {
            try {
                const x = compiled.evaluate({ y: y });
                const pt = this._filterPoint(x, y, lastPt?.x ?? null, lastPt?.y ?? null);
                if (pt) {
                    points.push(pt);
                    lastPt = pt;
                } else {
                    lastPt = null;
                }
            } catch (e) {
                lastPt = null;
            }
        }
        return points;
    }

    evaluatePolar(expr, domain, numPoints) {
        const compiled = math.compile(expr);
        const points = [];
        // For polar, domain is usually theta. Default to 0 to 4pi for nice wrapping loops
        const thetaDomain = [0, 4 * Math.PI];
        const step = (thetaDomain[1] - thetaDomain[0]) / numPoints;
        let lastPt = null;

        for (let theta = thetaDomain[0]; theta <= thetaDomain[1]; theta += step) {
            try {
                // Support both 'theta' and 't' variables
                const r = compiled.evaluate({ theta: theta, t: theta });
                const x = r * Math.cos(theta);
                const y = r * Math.sin(theta);
                
                const pt = this._filterPoint(x, y, lastPt?.x ?? null, lastPt?.y ?? null);
                if (pt) {
                    points.push(pt);
                    lastPt = pt;
                } else {
                    lastPt = null;
                }
            } catch (e) {
                lastPt = null;
            }
        }
        return points;
    }

    evaluateParametric(exprX, exprY, domain, numPoints) {
        const compiledX = math.compile(exprX);
        const compiledY = math.compile(exprY);
        const points = [];
        const step = (domain[1] - domain[0]) / numPoints;
        let lastPt = null;

        for (let t = domain[0]; t <= domain[1]; t += step) {
            try {
                const x = compiledX.evaluate({ t: t });
                const y = compiledY.evaluate({ t: t });
                
                const pt = this._filterPoint(x, y, lastPt?.x ?? null, lastPt?.y ?? null);
                if (pt) {
                    points.push(pt);
                    lastPt = pt;
                } else {
                    lastPt = null;
                }
            } catch (e) {
                lastPt = null;
            }
        }
        return points;
    }
}
