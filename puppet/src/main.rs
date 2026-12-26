mod palette;
mod rig;
use resvg::{
    tiny_skia::{Pixmap, Transform},
    usvg,
};
use std::fs;

fn layers() -> Vec<(String, String)> {
    let mut all = Vec::new();
    for name in [
        "torso", "coat", "patch", "bell", "ear", "cuff", "back", "face", "blush", "brow", "white",
        "iris", "lash", "wink", "smile", "frown", "locks", "streak", "crown", "pin",
    ] {
        let svg = fs::read_to_string(format!("art/{name}.svg")).unwrap();
        if matches!(
            name,
            "coat" | "ear" | "brow" | "white" | "iris" | "lash" | "wink" | "locks"
        ) {
            let mirror = if name == "iris" {
                "translate(226 0)"
            } else {
                "translate(900 0) scale(-1 1)"
            };
            all.push((format!("{name}R"), svg.clone()));
            all.push((
                format!("{name}L"),
                format!(r#"<g transform="{mirror}">{svg}</g>"#),
            ));
        } else {
            all.push((name.to_owned(), svg));
        }
    }
    all
}
fn render(art: &str, scale: f32, mint: bool) -> Pixmap {
    let defs = include_str!("../art/defs.svg");
    let svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1050">{defs}<g stroke-linejoin="round" stroke-linecap="round">{art}</g></svg>"#
    );
    let svg = if mint { palette::mint(&svg) } else { svg };
    let tree = usvg::Tree::from_str(&svg, &Default::default()).unwrap();
    let mut pix = Pixmap::new((900. * scale) as u32, (1050. * scale) as u32).unwrap();
    resvg::render(
        &tree,
        Transform::from_scale(scale, scale),
        &mut pix.as_mut(),
    );
    pix
}
fn texture(svg: &str, mint: bool) -> ([f32; 4], Vec<u8>) {
    const SCALE: f32 = 2.;
    let pix = render(svg, SCALE, mint);
    let w = pix.width() as i32;
    let h = pix.height() as i32;
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
    for (i, pixel) in pix.pixels().iter().enumerate() {
        if pixel.alpha() == 0 {
            continue;
        }
        let x = i as i32 % w;
        let y = i as i32 / w;
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    assert!(x0 <= x1 && y0 <= y1, "empty layer");
    let bounds = [
        (x0 - 4).max(0),
        (y0 - 4).max(0),
        (x1 + 5).min(w),
        (y1 + 5).min(h),
    ];
    let rect =
        resvg::tiny_skia::IntRect::from_ltrb(bounds[0], bounds[1], bounds[2], bounds[3]).unwrap();
    let cropped = pix.clone_rect(rect).unwrap();
    let size = [
        rect.x(),
        rect.y(),
        rect.width() as i32,
        rect.height() as i32,
    ];
    (
        size.map(|n| n as f32 / SCALE),
        cropped.encode_png().unwrap(),
    )
}

fn main() {
    std::env::set_current_dir(env!("CARGO_MANIFEST_DIR")).unwrap();
    fs::create_dir_all("../public/puppets").unwrap();
    build("kiko", "Kiko", false);
    build("kiko-mint", "Kiko Mint", true);
}

fn build(id: &str, title: &str, mint: bool) {
    let all = layers();
    let art = all
        .iter()
        .filter(|(n, _)| !n.starts_with("wink") && n != "blush" && n != "frown")
        .map(|(_, s)| s.as_str())
        .collect::<String>();
    render(&art, 1., mint)
        .save_png(format!("../public/puppets/{id}.png"))
        .unwrap();
    let mut bundle = ayatsuri_format::AomPayload {
        model: rig::model(),
        meta: ayatsuri_format::Meta {
            name: title.into(),
            author: "AyatRender".into(),
            tool: "Kiko".into(),
            ..Default::default()
        },
        ..Default::default()
    };
    for (name, svg) in all {
        let (bounds, png) = texture(&svg, mint);
        bundle
            .model
            .art_meshes
            .push(rig::mesh(&bundle.model, &name, bounds));
        bundle.textures.push(png.into());
    }
    let out = ayatsuri_format::write(&bundle).unwrap();
    let decoded = ayatsuri_format::read(&out).unwrap();
    let mut puppet = ayatsuri_core::Puppet::new(decoded.model);
    puppet.update();
    println!(
        "{} bytes, {} drawables",
        out.len(),
        puppet.drawables().count()
    );
    fs::write(format!("../public/puppets/{id}.aom"), out).unwrap();
}
