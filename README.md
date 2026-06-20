# Func.io

Func.io is a real-time multiplayer territory conquest .io game where players use mathematical functions to draw curves and claim territory on an infinite grid.

## How to Play
1. **Spawn**: Click anywhere on the map to spawn.
2. **Type Functions**: Enter mathematical expressions in the sidebar (e.g. `sin(x) * 5`, `x^2 / 10`).
3. **Conquer**: The plotted curves will claim the grid cells they pass through. Overlap other players' curves to steal their territory!
4. **Win**: The player with the largest territory at the end of the round wins.

## Supported Functions
- Standard functions: `y = f(x)`
- Horizontal functions: `x = f(y)`
- Polar coordinates: `r = f(θ)`
- Parametric equations: `x(t), y(t)`

Available math operations: `sin, cos, tan, abs, sqrt, exp, log, pow, ceil, floor, round, atan, asin, acos, sign, min, max, pi, e`

## Running Locally

1. Install dependencies:
   ```bash
   npm install
   ```

2. Start the server:
   ```bash
   npm start
   ```

3. Open your browser and navigate to `http://localhost:3000`. Open multiple tabs to test multiplayer!

## Tech Stack
- Frontend: HTML5 Canvas 2D, Vanilla JavaScript (ES Modules)
- Backend: Node.js, Express, Socket.io
- Math Parsing: math.js (Server-side validation and client-side preview)
