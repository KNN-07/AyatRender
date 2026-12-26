//! A moving, invisible mask clips a full-canvas quad. Both formats must
//! produce the same pixels, including after a motion or expression.
use ayatsuri_format::{AomPayload, model::*};
use ayatsuri_import::{ExportVersion, from_exp3, from_motion3, from_physics3, to_moc3};
use std::fs;

fn main() {
    let mut bundle = AomPayload::default();
    let m = &mut bundle.model;
    m.canvas = Canvas {
        width: 100.,
        height: 100.,
        origin_x: 0.,
        origin_y: 0.,
        pixels_per_unit: 100.,
    };
    m.parameters.push(Parameter {
        id: "X".into(),
        min: 0.,
        max: 1.,
        default: 0.,
        repeat: false,
        decimals: 3,
        blend_shape: false,
    });
    m.parameters.push(Parameter {
        id: "Drive".into(),
        min: -1.,
        ..m.parameters[0].clone()
    });
    let quad = ArtMesh {
        id: "Page".into(),
        parent_part: None,
        parent_deformer: None,
        visible: true,
        enabled: true,
        texture: 0,
        flags: flags::DOUBLE_SIDED,
        blend: Blend::NORMAL,
        vertex_count: 4,
        uvs: vec![0., 0., 1., 0., 1., 1., 0., 1.],
        indices: vec![0, 1, 2, 0, 2, 3],
        masks: vec![0],
        binding: Binding::default(),
        opacities: vec![1.],
        draw_orders: vec![500.],
        positions: vec![0., 0., 1., 0., 1., 1., 0., 1.],
        blend_shapes: vec![],
        clip_group: None,
        clip_inherit: false,
        multiply: vec![],
        screen: vec![],
        skin: None,
    };
    let mut mask = quad.clone();
    mask.id = "Mask".into();
    mask.masks.clear();
    mask.binding.axes.push(BindingAxis {
        parameter: 0,
        keys: vec![0., 1.],
    });
    mask.positions = vec![
        0., 0., 0.4, 0., 0.4, 0.5, 0., 0.5, 0.6, 0., 1., 0., 1., 0.5, 0.6, 0.5,
    ];
    mask.opacities = vec![0., 0.];
    mask.draw_orders = vec![400., 400.];
    m.art_meshes = vec![mask, quad];
    // Opaque 1x1 PNG.
    let png = vec![
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 4,
        0, 0, 0, 181, 28, 12, 2, 0, 0, 0, 11, 73, 68, 65, 84, 120, 218, 99, 100, 248, 15, 0, 1, 5,
        1, 1, 39, 24, 227, 102, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ];
    let exp = br#"{"FadeInTime":0,"FadeOutTime":0,"Parameters":[{"Id":"X","Value":1,"Blend":"Overwrite"}]}"#;
    let motion = br#"{"Meta":{"Duration":1},"Curves":[{"Target":"Parameter","Id":"X","Segments":[0,0,0,1,1]}]}"#;
    fs::create_dir_all("target/fixture").unwrap();
    fs::write(
        "target/fixture/rig.moc3",
        to_moc3(m, ExportVersion::DEFAULT).unwrap(),
    )
    .unwrap();
    fs::write("target/fixture/pixel.png", &png).unwrap();
    fs::write("target/fixture/slide.motion3.json", motion).unwrap();
    fs::write("target/fixture/right.exp3.json", exp).unwrap();
    let physics = br#"{"PhysicsSettings":[{
        "Input":[{"Source":{"Id":"Drive"},"Weight":100,"Type":"X"}],
        "Output":[{"Destination":{"Id":"X"},"Weight":100,"Scale":1,"VertexIndex":1,"Type":"X"}],
        "Vertices":[{},{"Position":{"X":0,"Y":1},"Radius":1,"Delay":1,"Mobility":0.8,"Acceleration":1}]
    }]}"#;
    fs::write("target/fixture/rig.physics3.json", physics).unwrap();
    m.physics = Some(from_physics3(physics).unwrap());
    // The AOM exercises an offscreen layer and backdrop-aware color blending too.
    m.parts.push(Part {
        id: "Layer".into(),
        parent_part: None,
        visible: true,
        enabled: true,
        binding: Binding::default(),
        draw_orders: vec![500.],
        blend_shapes: vec![],
        offscreen: Some(Offscreen {
            masks: vec![],
            inverted: false,
            opacities: vec![1.],
            blend: Blend {
                color: ColorBlend::Screen,
                alpha: AlphaBlend::Over,
            },
        }),
    });
    m.art_meshes[1].parent_part = Some(0);
    bundle.textures.push(png.into());
    bundle
        .animations
        .push(from_motion3(motion, "slide").unwrap());
    bundle.expressions.push(from_exp3(exp, "Right").unwrap());
    fs::write(
        "target/fixture/rig.aom",
        ayatsuri_format::write(&bundle).unwrap(),
    )
    .unwrap();
}
