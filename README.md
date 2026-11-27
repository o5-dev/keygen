# Keyform

3D-printable copies of your own keys. Static site, no build step. Everything runs in the browser; no key data is uploaded.

**Only copy keys you own or have permission to copy.**

## Publish on GitHub Pages

1. Create a repository and upload the contents of this folder (`index.html` in the root, including `.nojekyll`).
2. **Settings → Pages → Deploy from a branch → `main` / `(root)`**.

Run locally: `python -m http.server`, then open http://localhost:8000. Opening `index.html` directly does not work.

## Use

1. **Screen** – hold a bank card on the screen and match its size. Redo this after changing browser zoom, display scaling or monitor.
2. **Outline** – lay the key flat on the screen at 1:1 and drag the dots. **Lock** ignores touches and hides the dots. Protect the screen from scratches. Look straight down.
3. **Teeth** – drag the cuts. Arrow keys move 0.05 mm, Shift + arrows 0.5 mm.
4. **Profile** – the blade seen from the tip. Match the grooves, or the key will not enter the lock. The presets are generic examples, not real manufacturer profiles.
5. **3D** – Generate, then Download STL.

Calipers beat the screen: type measured values into the fields. A 0.2 mm error in a cut can stop a pin-tumbler lock from turning.

**Save** stores the design as a file. It describes your key, so keep it private and do not commit it to a public repository.

## Printing

- Keep the exported orientation (flat). The layers then run along the blade.
- PETG, PA or PC. PLA is brittle.
- 0.4 mm nozzle or smaller, 0.08–0.12 mm layers, 100 % infill, 4 walls, slow outer walls.
- Print the **Test set** first. 1–4 dots mean 0.05 / 0.10 / 0.15 / 0.20 mm clearance.
- Interior door key: glue the two halves, aligned with three 3 mm pieces of 1.75 mm filament.

## Using a printed key

Try it first with the door open. Turn gently: a plastic key can snap inside the lock. Do not force it, and keep the original with you.

## Licences

Bundled: [manifold-3d](https://github.com/elalish/manifold) (Apache-2.0) and [three.js](https://threejs.org) (MIT), see `vendor/`.
