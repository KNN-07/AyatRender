use ayat_ndi::Sender;

#[test]
fn rejects_bad_settings_before_loading() {
    for n in [0, 254, 257, 3842, u32::MAX] {
        for (w, h) in [(n, 256), (3840, n)] {
            let err = Sender::open(w, h, 24, "Ayat").err().unwrap();
            assert!(err.contains("width"));
        }
    }
    for fps in [0, 25, 59, 61, u32::MAX] {
        let err = Sender::open(256, 3840, fps, "Ayat").err().unwrap();
        assert!(err.contains("frame rate"));
    }
    for name in ["", "  ", "a\0b", "a\nb", "OBS/1", &"x".repeat(254)] {
        let err = Sender::open(256, 3840, 60, name).err().unwrap();
        assert!(err.contains("name"));
    }
}

// Run each loader scenario in a fresh process. No unsafe mutation of the test
// runner's environment, and an explicit library path disables system discovery.
#[cfg(unix)]
#[test]
fn dynamic_runtime() {
    use std::{env, process::Command};

    if let Ok(case) = env::var("AYAT_NDI_TEST_CASE") {
        assert!(env::var_os("AYAT_NDI_LIBRARY").is_some());
        let name = if case == "create" { "fail" } else { "Ayat ✶" };
        let result = Sender::open(320, 256, 30, name);
        if case == "send" {
            let mut sender = result.unwrap();
            let mut pixels = vec![0; 320 * 256 * 4];
            assert!(sender.send(&pixels[1..]).is_err());
            pixels.push(0);
            assert!(sender.send(&pixels).is_err());
            pixels.pop();
            pixels[..4].copy_from_slice(&[251, 121, 4, 63]);
            pixels[1280] = 55;
            *pixels.last_mut().unwrap() = 42;
            sender.send(&pixels).unwrap();
            sender.send(&pixels).unwrap();
        } else {
            let expected = match case.as_str() {
                "relative" => "absolute path",
                "missing" => "Cannot load NDI runtime",
                "incompatible" => "NDIlib_send_send_video_v2",
                "init" => "initialization failed",
                "create" => "could not create",
                _ => panic!("unknown scenario"),
            };
            let message = result.err().unwrap();
            assert!(message.contains(expected), "{message}");
        }
        return;
    }

    let dir = tempfile::tempdir().unwrap();
    let full = dir.path().join("mock.so");
    let incomplete = dir.path().join("incomplete.so");
    let missing = dir.path().join("missing.so");
    for lib in [&full, &incomplete] {
        let mut compiler = Command::new("cc");
        compiler.arg(if cfg!(target_os = "macos") {
            "-dynamiclib"
        } else {
            "-shared"
        });
        if lib == &incomplete {
            compiler.arg("-DOMIT_SEND");
        }
        assert!(
            compiler
                .args(["-fPIC", "tests/mock.c", "-o"])
                .arg(lib)
                .status()
                .unwrap()
                .success()
        );
    }

    for (case, lib, trace) in [
        ("relative", std::path::Path::new("mock.so"), ""),
        ("missing", missing.as_path(), ""),
        ("incompatible", &incomplete, ""),
        ("init", &full, "init "),
        ("create", &full, "init create destroy "),
        ("send", &full, "init create video video close destroy "),
    ] {
        let mut cmd = Command::new(env::current_exe().unwrap());
        cmd.args(["--exact", "dynamic_runtime", "--nocapture"])
            .env("AYAT_NDI_TEST_CASE", case)
            .env("AYAT_NDI_LIBRARY", lib)
            .env_remove("MOCK_INIT_FAIL");
        if case == "init" {
            cmd.env("MOCK_INIT_FAIL", "1");
        }
        let output = cmd.output().unwrap();
        assert!(output.status.success(), "{case}: {output:?}");
        assert_eq!(String::from_utf8_lossy(&output.stderr), trace, "{case}");
    }
}
