// All artwork uses the 900 x 1050 SVG coordinate system, y down. Keyforms
// are converted to model coordinates only after all the posing is done.
use ayatsuri_format::model::*;
use std::array;

#[derive(Clone, Copy, PartialEq)]
#[repr(usize)]
enum Control {
    Yaw,
    Pitch,
    Roll,
    OpenL,
    OpenR,
    GazeX,
    GazeY,
    Talk,
    Smile,
    BrowL,
    BrowR,
    Breath,
    Body,
    Hair,
    Blush,
    MouthX,
}
use Control::*;

const PARAMS: [(&str, f32, f32, f32); 16] = [
    ("AngleX", -30., 0., 30.),
    ("AngleY", -30., 0., 30.),
    ("AngleZ", -30., 0., 30.),
    ("EyeLOpen", 0., 1., 1.25),
    ("EyeROpen", 0., 1., 1.25),
    ("EyeBallX", -1., 0., 1.),
    ("EyeBallY", -1., 0., 1.),
    ("MouthOpenY", 0., 0., 1.),
    ("MouthForm", -1., 0., 1.),
    ("BrowLY", -1., 0., 1.),
    ("BrowRY", -1., 0., 1.),
    ("Breath", 0., 0., 1.),
    ("BodyAngleX", -10., 0., 10.),
    ("HairSwing", -1., 0., 1.),
    ("Cheek", 0., 0., 1.),
    ("MouthX", -1., 0., 1.),
];

fn binding(controls: &[Control]) -> Binding {
    let axes = controls
        .iter()
        .map(|&c| {
            let (_, min, _, max) = PARAMS[c as usize];
            let keys = match c {
                OpenL | OpenR => vec![0., 0.16, 0.24, 1., 1.25],
                Smile => vec![-1., -0.55, -0.35, 0., 1.],
                GazeX | GazeY | MouthX | Hair | Body | Talk | Blush | Breath => vec![min, max],
                _ => vec![min, 0., max],
            };
            BindingAxis {
                parameter: c as u32,
                keys,
            }
        })
        .collect();
    Binding {
        axes,
        ..Default::default()
    }
}

// The first axis advances fastest in an AOM keyform array.
fn poses(binding: &Binding) -> impl Iterator<Item = [f32; PARAMS.len()]> + '_ {
    let count: usize = binding.axes.iter().map(|a| a.keys.len()).product();
    (0..count).map(move |mut i| {
        let mut p = array::from_fn(|n| PARAMS[n].2);
        for a in &binding.axes {
            p[a.parameter as usize] = a.keys[i % a.keys.len()];
            i /= a.keys.len();
        }
        p
    })
}

const UNIT: f32 = 450.;
const PIVOT: f32 = 585.;
pub fn model() -> Model {
    let mut m = Model::new();
    m.canvas = Canvas {
        width: 900.,
        height: 1050.,
        origin_x: 450.,
        origin_y: 525.,
        pixels_per_unit: UNIT,
    };
    m.parameters = PARAMS
        .iter()
        .map(|&(name, min, default, max)| Parameter {
            id: format!("Param{name}"),
            min,
            max,
            default,
            repeat: false,
            decimals: 4,
            blend_shape: false,
        })
        .collect();
    let binding = binding(&[Roll, Breath, Body]);
    let mut rot = RotationData {
        base_angle: 0.,
        angles: vec![],
        origins_x: vec![],
        origins_y: vec![],
        scales: vec![],
        opacities: vec![],
        reflect_x: vec![],
        reflect_y: vec![],
    };
    for p in poses(&binding) {
        let roll = p[Roll as usize] / 30.;
        rot.angles.push(roll * 11.);
        rot.origins_x
            .push((p[Body as usize] * 2. - roll * 22.) / UNIT);
        rot.origins_y
            .push((PIVOT - 525. - p[Breath as usize] * 5. + roll.abs() * 24.) / UNIT);
        rot.scales.push(1. - 0.05 * roll.abs());
        rot.opacities.push(1.);
        rot.reflect_x.push(false);
        rot.reflect_y.push(false);
    }
    m.deformers.push(Deformer {
        id: "Head".into(),
        parent_part: None,
        parent_deformer: None,
        visible: true,
        enabled: true,
        binding,
        kind: DeformerKind::Rotation(rot),
        multiply: vec![],
        screen: vec![],
        blend_shapes: vec![],
    });
    let range = PhysicsRange {
        min: -12.,
        default: 0.,
        max: 12.,
    };
    m.physics = Some(PhysicsRig {
        fps: 60.,
        gravity_y: -1.,
        groups: vec![PhysicsGroup {
            id: "Bob".into(),
            name: "Hair and pendant".into(),
            norm_angle: range,
            norm_position: range,
            inputs: vec![
                PhysicsInput {
                    param: "ParamAngleZ".into(),
                    weight: 70.,
                    kind: PhysicsIo::Angle,
                    reflect: false,
                },
                PhysicsInput {
                    param: "ParamAngleX".into(),
                    weight: 30.,
                    kind: PhysicsIo::X,
                    reflect: false,
                },
            ],
            nodes: [0., 9.]
                .map(|y| PhysicsNode {
                    x: 0.,
                    y,
                    mobility: 0.86,
                    delay: 0.86,
                    acceleration: 1.5,
                    radius: y,
                })
                .to_vec(),
            outputs: vec![PhysicsOutput {
                param: "ParamHairSwing".into(),
                vertex: 1,
                scale: 4.,
                weight: 100.,
                kind: PhysicsIo::Angle,
                reflect: false,
            }],
        }],
        ..Default::default()
    });
    m
}
pub fn mesh(m: &Model, name: &str, bounds: [f32; 4]) -> ArtMesh {
    let [left, top, width, height] = bounds;
    let part = name.trim_end_matches(['L', 'R']);
    let side = if name.ends_with('L') { 1. } else { -1. };
    let eye = if side > 0. { OpenL } else { OpenR };
    let brow = if side > 0. { BrowL } else { BrowR };
    let body = matches!(part, "coat" | "patch" | "torso" | "bell");
    let mut axes = if body {
        vec![Body, Breath]
    } else {
        vec![Yaw, Pitch]
    };
    match part {
        "wink" | "white" | "lash" => axes.push(eye),
        "iris" => axes.extend([eye, GazeX, GazeY]),
        "face" => axes.push(Talk),
        "brow" => axes.push(brow),
        "smile" | "frown" => axes.extend([Smile, Talk, MouthX]),
        "blush" => axes.push(Blush),
        "back" | "crown" | "pin" | "streak" | "locks" | "bell" => axes.push(Hair),
        "ear" | "cuff" => axes.push(brow),
        _ => {}
    }
    let binding = binding(&axes);
    let mut positions = Vec::new();
    let mut opacities = Vec::new();
    let mut uvs = Vec::new();
    let mut indices = Vec::new();
    let (cols, rows) = match part {
        "smile" | "frown" => (10, 4),
        "face" | "crown" | "back" | "torso" => (16, 14),
        "locks" | "coat" | "streak" => (8, 14),
        _ => (6, 5),
    };
    for j in 0..=rows {
        for i in 0..=cols {
            uvs.extend([i as f32 / cols as f32, j as f32 / rows as f32]);
            if i < cols && j < rows {
                let a = j * (cols + 1) + i;
                let b = a + cols + 1;
                indices.extend([a, a + 1, b + 1, a, b + 1, b]);
            }
        }
    }
    for p in poses(&binding) {
        let value = |c: Control| p[c as usize];
        let yaw = value(Yaw) / 30.;
        let pitch = value(Pitch) / 30.;
        let blink = value(eye);
        let smile = value(Smile);
        let jaw = value(Talk);
        let swing = value(Hair);
        let visible = ((blink - 0.16) / 0.08).clamp(0., 1.);
        let sad = ((-smile - 0.35) * 5.).clamp(0., 1.) * (1. - jaw);
        opacities.push(match part {
            "wink" => 1. - visible,
            "white" | "iris" | "lash" => visible,
            "frown" => sad,
            "smile" => 1. - sad,
            "blush" => value(Blush),
            _ => 1.,
        });
        for uv in uvs.as_chunks::<2>().0 {
            let x = left + uv[0] * width;
            let y = top + uv[1] * height;
            let dx = x - 450.;
            let mut px = dx;
            let mut py = y;
            if body {
                let strength = ((1050. - y) / 370.).clamp(0., 1.);
                px += value(Body) * 2. * strength;
                py -= value(Breath) * strength * (7. + dx.abs() / 50.);
                if part == "bell" {
                    px += swing * 10. * ((y - 774.) / 84.).clamp(0., 1.)
                }
                positions.extend([px / UNIT, (py - 525.) / UNIT]);
                continue;
            }
            let depth = (1. - (dx / 345.).powi(2)).clamp(0., 1.);
            let fringe = ((y - 180.) / 270.).clamp(0., 1.);
            let tips = ((y - 360.) / 300.).clamp(0., 1.);
            let (turn, nod) = match part {
                "back" => (-3., -5.),
                "ear" | "cuff" => (4., -6.),
                "crown" | "pin" => (7. + fringe * depth * 26., 4. + fringe * 17.),
                "locks" | "streak" => (7. + 12. * depth, 10.),
                _ => (10. + 27. * depth, 23. + depth * 4.),
            };
            px += turn * yaw;
            py -= nod * pitch;
            match part {
                "ear" | "cuff" => {
                    let lift = ((250. - y) / 230.).clamp(0., 1.);
                    px -= side * value(brow) * 18. * lift;
                    py -= value(brow) * 8. * lift;
                }
                "back" | "locks" | "streak" => px += tips * swing * 17.,
                "crown" | "pin" => px += fringe * swing * 9.,
                "brow" => {
                    let inside = (1. - (dx.abs() - 55.) / 125.).clamp(0., 1.);
                    py -= value(brow) * (7. + 24. * inside);
                }
                "white" | "lash" | "iris" => {
                    let gaze = if part == "iris" { 1. } else { 0. };
                    px += gaze * value(GazeX) * 16.;
                    // The eyelids clip a round iris. Keep the pupil round during
                    // a blink, even when the visible opening gets very small.
                    let opening = if part == "iris" { 1. } else { blink.max(0.16) };
                    py += (y - 461.) * (opening - 1.) - gaze * value(GazeY) * opening * 10.;
                }
                "smile" | "frown" => {
                    let w = if smile < 0. {
                        1. + 0.39 * smile
                    } else {
                        1. + 0.17 * smile
                    };
                    let rounded = jaw * (1. - smile.max(0.));
                    px += dx * (w - 1. - rounded * 0.24) + 12. * value(MouthX);
                    if part == "smile" {
                        let corner = (dx / 55.).powi(2);
                        // Relax the cupid's bow as the vowel rounds.
                        let lip = (1. - dx.abs() / 24.).max(0.) * ((604. - y) / 19.).clamp(0., 1.);
                        py += (y - 587.) * (jaw * 0.89 + smile.min(0.) * 0.8)
                            + (rounded * 22. - smile * 9.) * corner
                            + 9. * rounded * lip
                            - jaw * 4.;
                    }
                }
                "face" => py += jaw * 9. * ((y - 535.) / 100.).clamp(0., 1.),
                _ => {}
            }
            positions.extend([px / UNIT, (py - PIVOT) / UNIT]);
        }
    }
    let index = m.art_meshes.len() as u32;
    let masks = if part == "iris" {
        let white = name.replace("iris", "white");
        vec![m.art_meshes.iter().position(|a| a.id == white).unwrap() as u32]
    } else {
        vec![]
    };
    ArtMesh {
        id: name.into(),
        parent_part: None,
        parent_deformer: (!body).then_some(0),
        visible: true,
        enabled: true,
        texture: index,
        flags: flags::DOUBLE_SIDED,
        blend: Blend::default(),
        vertex_count: (uvs.len() / 2) as u32,
        uvs,
        indices,
        masks,
        clip_group: None,
        clip_inherit: false,
        binding,
        draw_orders: vec![400. + index as f32; opacities.len()],
        opacities,
        positions,
        blend_shapes: vec![],
        multiply: vec![],
        screen: vec![],
        skin: None,
    }
}
