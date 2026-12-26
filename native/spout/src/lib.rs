//! Send tightly packed, top-down RGBA8 frames to local Spout2 receivers.

#[cfg(windows)]
mod output;
#[cfg(any(windows, test))]
mod protocol;

#[cfg(not(windows))]
const UNSUPPORTED: &str =
    "Spout2 needs Windows and a Direct3D 11 GPU. Choose another output on this platform.";

/// One fixed-size sender. Dropping it unregisters the name and releases the GPU resources.
pub struct Sender {
    #[cfg(windows)]
    output: output::Output,
    bytes: usize,
}

impl Sender {
    /// The caller paces frames at the requested rate. Spout measures actual delivery.
    pub fn open(width: u32, height: u32, fps: u32, name: &str) -> Result<Self, String> {
        let dimension = |n: u32| (256..=3840).contains(&n) && n.is_multiple_of(2);
        if !dimension(width) || !dimension(height) {
            return Err("Spout2 needs even dimensions between 256 and 3840 pixels.".into());
        }
        if !matches!(fps, 24 | 30 | 60) {
            return Err("Select 24, 30 or 60 fps for Spout2.".into());
        }
        if name.trim().is_empty()
            || name.len() > 96
            || name.chars().any(char::is_control)
            || name.contains('\\')
            || matches!(name, "SpoutSenderNames" | "ActiveSenderName")
        {
            return Err("Choose a non-empty Spout2 name of up to 96 bytes without backslashes, control characters or reserved names.".into());
        }
        #[cfg(windows)]
        return Ok(Self {
            output: output::Output::open(width, height, name)?,
            bytes: (width * height * 4) as usize,
        });
        #[cfg(not(windows))]
        Err(UNSUPPORTED.into())
    }

    /// Upload a complete image with straight alpha. The input can be reused on return.
    pub fn send(&mut self, rgba: &[u8]) -> Result<(), String> {
        if rgba.len() != self.bytes {
            return Err(format!(
                "Expected {} bytes of RGBA for Spout2, received {}.",
                self.bytes,
                rgba.len()
            ));
        }
        #[cfg(windows)]
        return self.output.send(rgba);
        #[cfg(not(windows))]
        Err(UNSUPPORTED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_configuration_before_opening_devices() {
        for n in [0, 254, 257, 3842, u32::MAX] {
            assert!(
                Sender::open(n, 256, 30, "Test")
                    .err()
                    .unwrap()
                    .contains("even")
            );
            assert!(
                Sender::open(256, n, 30, "Test")
                    .err()
                    .unwrap()
                    .contains("even")
            );
        }
        assert!(
            Sender::open(256, 256, 25, "Test")
                .err()
                .unwrap()
                .contains("fps")
        );
        for name in [
            " ",
            "a\0b",
            "a\\b",
            "ActiveSenderName",
            "SpoutSenderNames",
            &"x".repeat(97),
        ] {
            assert!(
                Sender::open(256, 256, 30, name)
                    .err()
                    .unwrap()
                    .contains("name")
            );
        }
    }

    #[cfg(not(windows))]
    #[test]
    fn valid_settings_report_unsupported_platform_and_bad_frames_are_rejected() {
        for fps in [24, 30, 60] {
            assert_eq!(
                Sender::open(256, 3840, fps, "Test").err().unwrap(),
                UNSUPPORTED
            );
        }
        let mut sender = Sender { bytes: 4 };
        for len in [0, 3, 5] {
            assert!(sender.send(&vec![0; len]).unwrap_err().contains("4 bytes"));
        }
        assert_eq!(sender.send(&[0; 4]).unwrap_err(), UNSUPPORTED);
    }
}
