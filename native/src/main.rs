//! One process per destination. The desktop sends at most one unacknowledged
//! frame to each child, so a slow receiver cannot build up a queue.
use std::io::{self, Read, Write};
use std::process::ExitCode;

struct Config {
    kind: String,
    width: u32,
    height: u32,
    fps: u32,
    name: String,
}

fn parse(args: &[String]) -> Result<Config, String> {
    let [kind, width, height, fps, name] = args else {
        return Err("Expected destination, width, height, frame rate and name.".into());
    };
    if !matches!(kind.as_str(), "camera" | "ndi" | "spout") {
        return Err("Unknown output.".into());
    }
    let dimension = |s: &str| match s.parse::<u32>() {
        Ok(n @ 256..=3840) if n % 2 == 0 => Ok(n),
        _ => Err("Choose even dimensions between 256 and 3840 pixels."),
    };
    let fps = match fps.parse::<u32>() {
        Ok(rate @ (24 | 30 | 60)) => rate,
        _ => return Err("Choose 24, 30 or 60 fps.".into()),
    };
    if name.trim().is_empty() || name.len() > 96 || name.chars().any(char::is_control) {
        return Err("Choose a short, non-empty output name.".into());
    }
    Ok(Config {
        kind: kind.clone(),
        width: dimension(width)?,
        height: dimension(height)?,
        fps,
        name: name.trim().to_owned(),
    })
}

fn pump(
    mut input: impl Read,
    mut output: impl Write,
    bytes: usize,
    mut send: impl FnMut(&[u8]) -> Result<(), String>,
) -> Result<(), String> {
    let mut frame = vec![0; bytes];
    let mut notify = |message: &[u8]| {
        output
            .write_all(message)
            .and_then(|_| output.flush())
            .map_err(|e| e.to_string())
    };
    notify(b"AYAT/1 READY\n")?;
    loop {
        match input.read(&mut frame[..1]) {
            Ok(0) => return Ok(()), // Normal stop, between frames.
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.to_string()),
        }
        input
            .read_exact(&mut frame[1..])
            .map_err(|e| format!("Incomplete video frame. {e}"))?;
        send(&frame)?;
        notify(b"AYAT/1 SENT\n")?;
    }
}

fn run(config: Config) -> Result<(), String> {
    let Config {
        kind,
        width,
        height,
        fps,
        name,
    } = config;
    let bytes = width as usize * height as usize * 4;
    let deliver = |sender: &mut dyn FnMut(&[u8]) -> Result<(), String>| {
        pump(io::stdin().lock(), io::stdout().lock(), bytes, sender)
    };
    match kind.as_str() {
        "camera" => {
            let mut sender = ayat_camera::Sender::open(width, height, fps, &name)?;
            deliver(&mut |frame| sender.send(frame))
        }
        "ndi" => {
            let mut sender = ayat_ndi::Sender::open(width, height, fps, &name)?;
            deliver(&mut |frame| sender.send(frame))
        }
        "spout" => {
            let mut sender = ayat_spout::Sender::open(width, height, fps, &name)?;
            deliver(&mut |frame| sender.send(frame))
        }
        _ => Err("Unknown output.".into()),
    }
}

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args().skip(1).collect();
    match parse(&args).and_then(run) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{}", message.replace(['\r', '\n'], " "));
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_dimensions_before_allocating() {
        let mut args = ["camera", "1920", "1080", "30", "auto"].map(String::from);
        assert!(parse(&args).is_ok());
        for bad in ["0", "257", "3842", "4294967295", "auto"] {
            args[1] = bad.into();
            assert!(parse(&args).is_err());
        }
        args[1] = "1280".into();
        args[4] = "untrusted\nname".into();
        assert!(parse(&args).is_err());
    }

    #[test]
    fn acknowledges_only_complete_delivered_frames() {
        let mut replies = Vec::new();
        let mut seen = Vec::new();
        let result = pump(&b"abcdefghi"[..], &mut replies, 4, |frame| {
            seen.push(frame.to_vec());
            Ok(())
        });
        assert!(result.is_err());
        assert_eq!(seen, [b"abcd", b"efgh"]);
        assert_eq!(replies, b"AYAT/1 READY\nAYAT/1 SENT\nAYAT/1 SENT\n");
        assert!(pump(io::empty(), io::sink(), 4, |_| panic!()).is_ok());
    }

    #[test]
    fn reports_backend_failures_without_acknowledging() {
        let mut replies = Vec::new();
        let result = pump(
            &b"rgba"[..],
            &mut replies,
            4,
            |_| Err("disconnected".into()),
        );
        assert_eq!(result.unwrap_err(), "disconnected");
        assert_eq!(replies, b"AYAT/1 READY\n");
    }
}
