use ayatsuri_core::Puppet;
use resvg::tiny_skia::Pixmap;
use std::{fs, path::Path};

fn load(id: &str) -> Puppet {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../public/puppets");
    let bytes = fs::read(folder.join(format!("{id}.aom"))).unwrap();
    let bundle = ayatsuri_format::read(&bytes).unwrap();
    let thumb = Pixmap::load_png(folder.join(format!("{id}.png"))).unwrap();
    let canvas = bundle.model.canvas;
    assert_eq!(
        (thumb.width(), thumb.height()),
        (canvas.width as u32, canvas.height as u32)
    );
    assert_eq!(thumb.pixels()[0].alpha(), 0);
    for m in &bundle.model.art_meshes {
        Pixmap::decode_png(&bundle.textures[m.texture as usize]).unwrap();
        assert!(m.uvs.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!(m.indices.iter().all(|&i| (i as u32) < m.vertex_count));
    }
    let mut puppet = Puppet::new(bundle.model);
    puppet.update();
    puppet
}

fn frame(puppet: &Puppet) -> Vec<f32> {
    let mut result = vec![];
    for d in puppet.drawables() {
        assert!((0.0..=1.00001).contains(&d.opacity));
        result.push(d.opacity);
        result.extend_from_slice(d.positions);
        for tri in d.indices.as_chunks::<3>().0 {
            let point = |i: usize| {
                let j = tri[i] as usize * 2;
                (d.positions[j], d.positions[j + 1])
            };
            let (x, y) = point(0);
            let (a, b) = point(1);
            let (c, d) = point(2);
            assert!(
                (a - x) * (d - y) > (c - x) * (b - y),
                "folded or collapsed triangle"
            );
        }
    }
    result
}

#[test]
fn controls_deform_the_exported_meshes() {
    for id in ["kiko", "kiko-mint"] {
        let mut puppet = load(id);
        let neutral = frame(&puppet);
        let params = puppet.model().parameters.clone();
        for (i, p) in params.iter().enumerate() {
            for end in [p.min, p.max] {
                if end == p.default {
                    continue;
                }
                puppet.set_value(i, end);
                puppet.update();
                let posed = frame(&puppet);
                assert!(
                    posed
                        .iter()
                        .zip(&neutral)
                        .any(|(a, b)| (a - b).abs() > 0.0001),
                    "inactive {}",
                    p.id
                );
            }
            puppet.set_value(i, p.default);
        }
        for bits in 0..64 {
            for (i, p) in params.iter().enumerate() {
                puppet.set_value(
                    i,
                    if bits & (1 << (i % 6)) == 0 {
                        p.min
                    } else {
                        p.max
                    },
                );
            }
            puppet.update();
            frame(&puppet);
        }
    }
}

#[test]
fn tilt_drives_hair_physics() {
    let mut puppet = load("kiko");
    let index = |id: &str| {
        puppet
            .model()
            .parameters
            .iter()
            .position(|p| p.id == id)
            .unwrap()
    };
    let (tilt, hair) = (index("ParamAngleZ"), index("ParamHairSwing"));
    assert!(puppet.has_physics());
    puppet.step_physics(0.1);
    puppet.set_value(tilt, 28.);
    let mut peak = 0_f32;
    for _ in 0..90 {
        puppet.step_physics(1. / 60.);
        puppet.update();
        peak = peak.max(puppet.value(hair).abs());
    }
    assert!(peak > 0.01, "unresponsive physics");
}

#[test]
fn wink_keeps_the_other_eye_open() {
    let mut puppet = load("kiko");
    let left = puppet
        .model()
        .parameters
        .iter()
        .position(|p| p.id == "ParamEyeLOpen")
        .unwrap();
    puppet.set_value(left, 0.);
    puppet.update();
    let opacity = |name: &str| {
        puppet
            .drawables()
            .find(|d| puppet.model().art_meshes[d.mesh].id == name)
            .unwrap()
            .opacity
    };
    for (name, expected) in [
        ("winkL", 1.),
        ("winkR", 0.),
        ("irisL", 0.),
        ("irisR", 1.),
        ("lashL", 0.),
        ("lashR", 1.),
    ] {
        assert!((opacity(name) - expected).abs() < 0.001, "{name}");
    }
}
