# Local motion and 3D vendor files

AIIT never loads scripts from a CDN. These files are served from `/assets/vendor/` by
`apps/web/src/server.ts` (an explicit allowlist), so the strict `script-src 'self'` CSP stays intact
and the web experience works fully offline.

| File | Source | License |
| --- | --- | --- |
| `gsap.min.js` | npm `gsap@3.15.1`, `dist/gsap.min.js`, unmodified | GSAP Standard "No Charge" License, https://gsap.com/standard-license |
| `ScrollTrigger.min.js` | npm `gsap@3.15.1`, `dist/ScrollTrigger.min.js`, unmodified | same as above |
| `three.aiit.min.js` | npm `three@0.187.0`, tree-shaken ES module built with esbuild | MIT, https://github.com/mrdoob/three.js/blob/dev/LICENSE |

three.js stopped shipping minified builds, so `three.aiit.min.js` is built from the official
`build/three.module.js`. It exports only the classes `apps/web/public/scene-3d.js` uses; the export list
is kept in `three.aiit.entry.js` (not served). To rebuild it after adding a class to `scene-3d.js`, add the
export to that file and run, in an empty folder:

```bash
mkdir three && npm pack three@0.187.0 && tar -xzf three-0.187.0.tgz -C three
cp <repo>/apps/web/public/vendor/three.aiit.entry.js entry.js
npx esbuild@0.25.12 entry.js --bundle --minify --format=esm --target=es2020 --legal-comments=none --outfile=three.aiit.min.js
```

Then put the license banner from the top of the current file back on the first lines.
