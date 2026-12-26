# Kiko

Kiko is AyatRender’s original adult fox avatar. The tangerine and mint editions share a rig and a 900 × 1050 transparent canvas. The lower edge crops the jacket. Each AOM contains all 28 PNG textures, mesh keyforms, iris masks, a head rotation deformer and pendulum physics.

## Rebuild

Run these from this directory with Rust and Cargo installed. Cargo fetches the pinned Ayatsuri revision on the first build.

```sh
cargo run --release --locked
cargo test --release --locked
```

The generator writes both `.aom` files and their matching `.png` portraits to `../public/puppets/`. The tests load the built files with Ayatsuri Core, check every control, exercise combined poses, and verify the hair responds to tilt.

## Art and rig

The files in `art/` are SVG fragments. The generator in `src/main.rs` combines them with `art/defs.svg` in back-to-front order. It mirrors paired layers except the irises, which share a light direction. Each layer is rasterized at double resolution and trimmed to its alpha bounds. The mint edition remaps paint colors in `src/palette.rs` before rasterization.

The control ranges below match `src/rig.rs`. Left and right are Kiko’s own sides. Positions use the same downward-positive Y axis as Ayatsuri’s layered image importer. Pitch and gaze Y are positive looking up.

| Parameter | Range | Default | Effect |
| --- | --- | --- | --- |
| ParamAngleX, ParamAngleY | −30 to 30 | 0 | Yaw and pitch with different travel for the face, fringe, ears and back hair |
| ParamAngleZ | −30 to 30 | 0 | Head roll, eased to 11° at full input to keep the ears in view |
| ParamEyeLOpen, ParamEyeROpen | 0 to 1.25 | 1 | Independent lids, closed-eye artwork below 0.16 and wide eyes above 1 |
| ParamEyeBallX, ParamEyeBallY | −1 to 1 | 0 | Iris travel inside the eye masks |
| ParamBrowLY, ParamBrowRY | −1 to 1 | 0 | Raise or lower each eyebrow and the corresponding ear |
| ParamMouthOpenY | 0 to 1 | 0 | Jaw travel from a toothy resting smile to an open vowel |
| ParamMouthForm | −1 to 1 | 0 | Frown through relaxed smile to wide grin |
| ParamMouthX | −1 to 1 | 0 | Shift the mouth sideways |
| ParamCheek | 0 to 1 | 0 | Extra blush |
| ParamBreath | 0 to 1 | 0 | Shoulder rise and subtle head lift |
| ParamBodyAngleX | −10 to 10 | 0 | Upper body sway anchored at the bottom of the jacket |
| ParamHairSwing | −1 to 1 | 0 | Locks, bangs, clip and pendant follow head motion through physics |

Use head yaw and roll as the physics inputs. Leave ParamHairSwing to the simulation or control it manually with physics disabled.
