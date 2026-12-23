# Keerthivasan R | Portfolio

A static site: no build step and no dependencies. Serve the folder and open it.

    python -m http.server 4173

- `agents.js`: the live cursor crew that builds the page as you scroll
- `scene.js`: a small WebGL2 viewer for the 3D models
- `models/src/*.sculta`: model sources, made with [Sculta](https://github.com/wrong-nebula/sculta). Rebuild one with:

      npx sculta-3d eval --scene --out models/stack.glb models/src/stack.sculta

Fonts (Anton, Caveat Brush, Schibsted Grotesk, JetBrains Mono) are under the SIL Open Font License.
