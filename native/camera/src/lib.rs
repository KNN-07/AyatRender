//! Publish straight RGBA frames to an existing virtual webcam.
//! The producer drives cadence. Dropping the sender releases the camera.

use yuv::{BufferStoreMut, YuvBiPlanarImageMut, YuvConversionMode, YuvRange, YuvStandardMatrix};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as platform;

#[cfg(any(windows, test))]
mod obs;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as platform;

#[cfg(any(target_os = "macos", all(test, unix)))]
mod macos;
#[cfg(target_os = "macos")]
use macos as platform;

#[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
mod platform {
    pub enum Output {}
    impl Output {
        pub fn open(_: super::Format, _: &str) -> Result<Self, String> {
            Err("Virtual camera output requires Linux, Windows or macOS".into())
        }
        pub fn send(&mut self, _: &[u8]) -> Result<(), String> {
            match *self {}
        }
    }
}

#[derive(Clone, Copy)]
struct Format {
    width: u32,
    height: u32,
    fps: u32,
}

impl Format {
    fn new(width: u32, height: u32, fps: u32) -> Result<Self, String> {
        if ![width, height]
            .into_iter()
            .all(|n| (256..=3840).contains(&n) && n % 2 == 0)
        {
            return Err(
                "Camera width and height must each be even and between 256 and 3840".into(),
            );
        }
        if !matches!(fps, 24 | 30 | 60) {
            return Err("Camera frame rate must be 24, 30 or 60 fps".into());
        }
        Ok(Self { width, height, fps })
    }

    fn pixels(self) -> usize {
        (self.width * self.height) as usize
    }

    fn nv12_len(self) -> usize {
        self.pixels() * 3 / 2
    }
}

#[cfg(any(windows, target_os = "macos", test))]
fn check_obs_name(name: &str) -> Result<(), String> {
    if ["auto", "obs", "OBS Virtual Camera"]
        .iter()
        .any(|s| name.eq_ignore_ascii_case(s))
    {
        Ok(())
    } else {
        Err("Select auto or OBS Virtual Camera for virtual camera output".into())
    }
}

pub struct Sender {
    output: platform::Output,
    frame: Frame,
}

impl Sender {
    /// Open an existing virtual camera. Use "auto" or a platform-specific device name.
    pub fn open(width: u32, height: u32, fps: u32, name: &str) -> Result<Self, String> {
        let format = Format::new(width, height, fps)?;
        let output = platform::Output::open(format, name.trim())?;
        Ok(Self {
            output,
            frame: Frame::new(format),
        })
    }

    /// Send one tightly packed, top-down, straight-alpha RGBA8 frame over black.
    /// A backpressured consumer may miss frames.
    pub fn send(&mut self, rgba: &[u8]) -> Result<(), String> {
        self.output.send(self.frame.convert(rgba)?)
    }
}

struct Frame {
    format: Format,
    composite: Vec<u8>,
    nv12: Vec<u8>,
}

impl Frame {
    fn new(format: Format) -> Self {
        Self {
            format,
            composite: Vec::new(),
            nv12: vec![0; format.nv12_len()],
        }
    }

    fn convert(&mut self, rgba: &[u8]) -> Result<&[u8], String> {
        let expected = self.format.pixels() * 4;
        if rgba.len() != expected {
            return Err(format!(
                "Expected {expected} RGBA bytes, got {}",
                rgba.len()
            ));
        }
        let (pixels, _) = rgba.as_chunks::<4>();
        let source = if pixels.iter().all(|p| p[3] == 255) {
            rgba
        } else {
            self.composite.resize(expected, 0);
            let (output, _) = self.composite.as_chunks_mut::<4>();
            for (src, dst) in pixels.iter().zip(output) {
                for i in 0..3 {
                    dst[i] = ((src[i] as u16 * src[3] as u16 + 127) / 255) as u8;
                }
            }
            &self.composite
        };

        let Format { width, height, .. } = self.format;
        let (y, uv) = self.nv12.split_at_mut(self.format.pixels());
        let mut image = YuvBiPlanarImageMut {
            y_plane: BufferStoreMut::Borrowed(y),
            y_stride: width,
            uv_plane: BufferStoreMut::Borrowed(uv),
            uv_stride: width,
            width,
            height,
        };
        yuv::rgba_to_yuv_nv12(
            &mut image,
            source,
            width * 4,
            YuvRange::Limited,
            YuvStandardMatrix::Bt601,
            YuvConversionMode::Balanced,
        )
        .map_err(|e| format!("Camera color conversion failed: {e}"))?;
        Ok(&self.nv12)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unsupported_inputs_before_device_access() {
        for (w, h, fps) in [
            (255, 256, 24),
            (256, 257, 30),
            (3842, 3840, 60),
            (256, 256, 25),
            (0, u32::MAX, 0),
        ] {
            assert!(Format::new(w, h, fps).is_err());
        }
        for fps in [24, 30, 60] {
            assert!(Format::new(256, 3840, fps).is_ok());
        }
        assert!(check_obs_name("OBS Virtual Camera").is_ok());
        assert!(check_obs_name("Built-in Webcam").is_err());
    }

    #[test]
    fn converts_top_down_rgba_with_black_matte_and_uv_in_nv12_order() {
        let mut frame = Frame::new(Format {
            width: 2,
            height: 2,
            fps: 30,
        });
        assert!(frame.convert(&[0; 15]).is_err());
        assert!(frame.convert(&[0; 17]).is_err());
        let pixels = [
            255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 128, 255, 255, 255, 255,
        ];
        assert_eq!(
            frame.convert(&pixels).unwrap(),
            [16, 16, 126, 235, 128, 128]
        );
        let red = [255, 0, 0, 255].repeat(4);
        let nv12 = frame.convert(&red).unwrap();
        assert!(nv12[0].abs_diff(81) <= 1);
        assert!(nv12[4].abs_diff(90) <= 1);
        assert!(nv12[5].abs_diff(240) <= 1);
    }
}
