//! Each loaded rig owns a WebAssembly instance. Only the compiled module is shared.
//! The host writes input and parameter values into Rust-owned buffers. All other
//! offsets are read-only. Image offsets expire at release_images().
use ayatsuri_core::{Puppet, anim, clip};
use ayatsuri_format::{
    AomPayload, CurveTarget, ExpressionBlend,
    model::{Blend, flags},
};
use ayatsuri_import::{from_exp3, from_moc3, from_motion3, from_physics3};
use serde_json::{Value, json};
use std::{cell::RefCell, collections::HashMap, mem};

thread_local! {
    static STATE: RefCell<Bridge> = RefCell::new(Bridge::default());
}

#[derive(Default)]
struct Bridge {
    input: Vec<u8>,
    message: Vec<u8>,
    bundle: AomPayload,
    player: Option<Player>,
}

#[unsafe(no_mangle)]
pub extern "C" fn reserve_input(len: usize) -> *mut u8 {
    STATE.with_borrow_mut(|s| {
        s.input.resize(len, 0);
        s.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn message_ptr() -> *const u8 {
    STATE.with_borrow(|s| s.message.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn message_len() -> usize {
    STATE.with_borrow(|s| s.message.len())
}

impl Bridge {
    fn import(&mut self, kind: u32, name_len: usize) -> Result<(), String> {
        let (name, bytes) = self
            .input
            .split_at_checked(name_len)
            .ok_or("Invalid name length")?;
        let name = str::from_utf8(name).map_err(|e| e.to_string())?;
        match kind {
            0 => self.bundle = ayatsuri_format::read(bytes).map_err(|e| e.to_string())?,
            1 => self.bundle.model = from_moc3(bytes).map_err(|e| e.to_string())?,
            2 => self.bundle.model.physics = Some(from_physics3(bytes).map_err(|e| e.to_string())?),
            3 => self
                .bundle
                .expressions
                .push(from_exp3(bytes, name).map_err(|e| e.to_string())?),
            4 => self
                .bundle
                .animations
                .push(from_motion3(bytes, name).map_err(|e| e.to_string())?),
            5 => {
                let groups = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
                self.bundle.display.get_or_insert_default().model_groups = Some(groups);
            }
            _ => return Err("Unknown rig file type".into()),
        }
        Ok(())
    }

    fn finish(&mut self) -> Result<(), String> {
        self.input = Vec::new();
        let player = Player::new(&mut self.bundle)?;
        self.bundle.display = None;
        self.message =
            serde_json::to_vec(&player.describe(&self.bundle)).map_err(|e| e.to_string())?;
        self.player = Some(player);
        Ok(())
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn import_file(kind: u32, name_len: usize) -> bool {
    STATE.with_borrow_mut(|s| match s.import(kind, name_len) {
        Ok(()) => true,
        Err(error) => {
            s.message = error.into_bytes();
            false
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn finish() -> bool {
    STATE.with_borrow_mut(|s| match s.finish() {
        Ok(()) => true,
        Err(error) => {
            s.message = error.into_bytes();
            false
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn release_images() {
    STATE.with_borrow_mut(|s| {
        s.bundle.textures.clear();
        s.message = Vec::new();
    });
}

struct Frame {
    dt: f32,
    physics: bool,
    expression: usize,
    motion: usize,
    time: f32,
    looping: bool,
}

struct Player {
    puppet: Puppet,
    params: HashMap<String, usize>,
    parts: HashMap<String, usize>,
    values: Vec<f32>,
    positions: Vec<f32>,
    // Each command holds mesh index, opacity, multiply RGB and screen RGB.
    commands: Vec<[f32; 8]>,
    eyes: Vec<usize>,
    lips: Vec<usize>,
    baked: Vec<Vec<usize>>,
    last_motion: usize,
    layer_opacity: Vec<f32>,
    weights: Vec<f32>,
    physics_active: bool,
}

fn material(blend: Blend, clips: Vec<Vec<u32>>, inverted: bool) -> Value {
    json!({"color": blend.color.code(), "alpha": blend.alpha.code(), "clips": clips, "inverted": inverted})
}

impl Player {
    fn new(bundle: &mut AomPayload) -> Result<Self, String> {
        let model = mem::take(&mut bundle.model);
        let c = &model.canvas;
        if ![c.width, c.height, c.pixels_per_unit]
            .iter()
            .all(|n| n.is_finite() && *n > 0.)
            || !c.origin_x.is_finite()
            || !c.origin_y.is_finite()
        {
            return Err("Invalid model canvas".into());
        }
        if model.art_meshes.iter().all(|m| m.indices.is_empty()) {
            return Err("No drawable meshes in this rig".into());
        }
        for p in &model.parameters {
            if !p.min.is_finite() || !p.max.is_finite() || p.min > p.max || !p.default.is_finite() {
                return Err(format!("Invalid range for parameter {}", p.id));
            }
        }
        for m in &model.art_meshes {
            if (m.vertex_count as usize).checked_mul(2) != Some(m.uvs.len())
                || m.indices.iter().any(|&i| u32::from(i) >= m.vertex_count)
            {
                return Err(format!("Invalid geometry in mesh {}", m.id));
            }
        }
        let params: HashMap<_, _> = model
            .parameters
            .iter()
            .enumerate()
            .map(|(i, p)| (p.id.clone(), i))
            .collect();
        let group = |name: &str, fallback: &[&str]| -> Vec<usize> {
            if let Some((_, _, ids)) = bundle
                .display
                .as_ref()
                .and_then(|d| d.model_groups.as_ref())
                .and_then(|groups| {
                    groups
                        .iter()
                        .find(|(target, n, _)| target == "Parameter" && n == name)
                })
            {
                ids.iter()
                    .filter_map(|id| params.get(id).copied())
                    .collect()
            } else {
                fallback
                    .iter()
                    .filter_map(|&id| params.get(id).copied())
                    .collect()
            }
        };
        Ok(Self {
            eyes: group("EyeBlink", &["ParamEyeLOpen", "ParamEyeROpen"]),
            lips: group("LipSync", &["ParamMouthOpenY"]),
            baked: bundle
                .animations
                .iter()
                .map(|a| {
                    a.physics_baked
                        .iter()
                        .filter_map(|id| params.get(id).copied())
                        .collect()
                })
                .collect(),
            last_motion: usize::MAX,
            params,
            parts: model
                .parts
                .iter()
                .enumerate()
                .map(|(i, p)| (p.id.clone(), i))
                .collect(),
            values: model.parameters.iter().map(|p| p.default).collect(),
            positions: vec![0.; model.art_meshes.iter().map(|m| m.uvs.len()).sum()],
            commands: vec![[0.; 8]; model.art_meshes.len()],
            layer_opacity: vec![1.; model.parts.len()],
            weights: vec![0.; bundle.expressions.len()],
            physics_active: false,
            puppet: Puppet::new(model),
        })
    }

    fn describe(&self, bundle: &AomPayload) -> Value {
        let model = self.puppet.model();
        let meshes: Vec<_> = model
            .art_meshes
            .iter()
            .enumerate()
            .map(|(i, m)| {
                let blend = Blend::of(m.blend, m.flags);
                let mat = material(
                    blend,
                    clip::chain_of(model, i).0,
                    m.flags & flags::INVERTED_MASK != 0,
                );
                json!({
                    "id": m.id, "material": mat, "layers": self.puppet.layers_of(i),
                    "texture": m.texture, "uv": m.uvs.as_ptr() as usize, "floats": m.uvs.len(),
                    "indices": m.indices.as_ptr() as usize, "count": m.indices.len()
                })
            })
            .collect();
        let layers: Vec<_> = model
            .parts
            .iter()
            .map(|p| {
                p.offscreen.as_ref().map(|o| {
                    let clips = if o.masks.is_empty() {
                        vec![]
                    } else {
                        vec![o.masks.clone()]
                    };
                    material(o.blend, clips, o.inverted)
                })
            })
            .collect();
        json!({
            "physics": model.physics.is_some(), "parameters": model.parameters, "canvas": model.canvas, "meshes": meshes, "layers": layers,
            "expressions": bundle.expressions.iter().map(|e| &e.name).collect::<Vec<_>>(),
            "motions": bundle.animations.iter().map(|a| (&a.name,a.duration,a.looped)).collect::<Vec<_>>(),
            "images": bundle.textures.iter().map(|t| (t.as_ptr() as usize,t.len())).collect::<Vec<_>>(),
            "values": self.values.as_ptr() as usize, "positions": self.positions.as_ptr() as usize,
            "commands": self.commands.as_ptr() as usize, "opacity": self.layer_opacity.as_ptr() as usize,
        })
    }

    fn evaluate(&mut self, bundle: &AomPayload, frame: Frame) -> usize {
        let Frame {
            dt,
            physics,
            expression,
            motion,
            time,
            looping,
        } = frame;
        let p = &mut self.puppet;
        for (i, &v) in self.values.iter().enumerate() {
            p.set_value(i, v);
        }
        for i in 0..p.model().parts.len() {
            p.set_part_opacity(i, 1.);
        }
        let mut opacity = 1.;
        if self.last_motion != motion {
            p.hold_physics_params(
                self.baked
                    .get(motion)
                    .map(Vec::as_slice)
                    .unwrap_or_default(),
            );
            self.last_motion = motion;
        }
        if let Some(a) = bundle.animations.get(motion) {
            let mut blink = 1.;
            let mut lip_sync = 0.;
            for curve in &a.curves {
                let Some(v) = anim::sample(a, curve, time) else {
                    continue;
                };
                let fade = |t: f32, seconds: Option<f32>| match seconds {
                    Some(d) if d > 0. => (t / d).clamp(0., 1.),
                    _ => 1.,
                };
                let weight = if looping {
                    1.
                } else {
                    fade(time, curve.fade_in.or(a.fade_in))
                        * fade(a.duration - time, curve.fade_out.or(a.fade_out))
                };
                let mix = |base: f32| base + weight * (v - base);
                match curve.target {
                    CurveTarget::Parameter => {
                        if let Some(&i) = self.params.get(&curve.id) {
                            p.set_value(i, mix(p.value(i)));
                        }
                    }
                    CurveTarget::PartOpacity => {
                        if let Some(&i) = self.parts.get(&curve.id) {
                            p.set_part_opacity(i, mix(1.));
                        }
                    }
                    CurveTarget::Model if curve.id == "Opacity" => opacity = mix(1.),
                    CurveTarget::Model if curve.id == "EyeBlink" => blink = mix(1.),
                    CurveTarget::Model if curve.id == "LipSync" => lip_sync = mix(0.),
                    _ => {}
                }
            }
            for &i in &self.eyes {
                p.set_value(i, p.value(i) * blink);
            }
            for &i in &self.lips {
                p.set_value(i, p.value(i) + lip_sync);
            }
        }
        for (i, (e, w)) in bundle.expressions.iter().zip(&mut self.weights).enumerate() {
            if expression != i && *w == 0. {
                continue;
            }
            let (sign, fade) = if expression == i {
                (1., e.fade_in)
            } else {
                (-1., e.fade_out)
            };
            let duration = fade.unwrap_or(0.15);
            let step = if duration > 0. { dt / duration } else { 1. };
            *w = (*w + sign * step).clamp(0., 1.);
            for item in &e.params {
                let Some(&id) = self.params.get(&item.id) else {
                    continue;
                };
                let base = p.value(id);
                let target = match item.blend {
                    ExpressionBlend::Add => base + item.value,
                    ExpressionBlend::Multiply => base * item.value,
                    ExpressionBlend::Overwrite => item.value,
                };
                p.set_value(id, base + *w * (target - base));
            }
        }
        if physics {
            p.step_physics(dt);
        } else if self.physics_active {
            p.reset_physics();
        }
        self.physics_active = physics;
        p.update();

        // Masks need evaluated positions even when the source isn't visible.
        let mut offset = 0;
        for i in 0..p.model().art_meshes.len() {
            if let Some(g) = p.mesh_geometry(i) {
                let end = offset + g.positions.len();
                self.positions[offset..end].copy_from_slice(g.positions);
                offset = end;
            }
        }
        for (i, v) in self.layer_opacity.iter_mut().enumerate() {
            if let Some(layer) = p.layer(i) {
                *v = layer.opacity;
            }
        }
        let mut count = 0;
        for (cmd, d) in self.commands.iter_mut().zip(p.drawables()) {
            cmd[0] = d.mesh as f32;
            cmd[1] = d.opacity * opacity;
            cmd[2..5].copy_from_slice(&d.color.multiply);
            cmd[5..8].copy_from_slice(&d.color.screen);
            count += 1;
        }
        count
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn frame(
    dt: f32,
    physics: bool,
    expression: usize,
    motion: usize,
    time: f32,
    looping: bool,
) -> usize {
    STATE.with_borrow_mut(|s| {
        let Some(player) = &mut s.player else {
            return 0;
        };
        player.evaluate(
            &s.bundle,
            Frame {
                dt,
                physics,
                expression,
                motion,
                time,
                looping,
            },
        )
    })
}
