//! Synchronous, video-only NDI® output using a separately installed runtime.

mod runtime;

use std::ffi::{CString, c_char, c_void};
use std::ptr::{NonNull, null};

use runtime::Runtime;

// Public NDIlib_send_create_t and NDIlib_video_frame_v2_t C layouts.
// Only the uncompressed (line_stride_in_bytes) arm of the stride union is used.
#[repr(C)]
struct Create {
    name: *const c_char,
    groups: *const c_char,
    clock_video: bool,
    clock_audio: bool,
}

#[repr(C)]
struct VideoFrame {
    width: i32,
    height: i32,
    fourcc: u32,
    rate_n: i32,
    rate_d: i32,
    aspect: f32,
    format: i32,
    timecode: i64,
    data: *const u8,
    stride: i32,
    metadata: *const c_char,
    timestamp: i64,
}

#[cfg(target_pointer_width = "64")]
const _: () = {
    use std::mem::{offset_of, size_of};
    assert!(size_of::<Create>() == 24);
    assert!(offset_of!(Create, clock_video) == 16);
    assert!(size_of::<VideoFrame>() == 72);
    assert!(offset_of!(VideoFrame, timecode) == 32);
    assert!(offset_of!(VideoFrame, data) == 40);
    assert!(offset_of!(VideoFrame, stride) == 48);
    assert!(offset_of!(VideoFrame, metadata) == 56);
    assert!(offset_of!(VideoFrame, timestamp) == 64);
};

/// A network-visible video source. Dropping it closes the source.
pub struct Sender {
    runtime: Runtime,
    handle: NonNull<c_void>,
    _name: CString,
    width: i32,
    height: i32,
    fps: i32,
}

impl Sender {
    /// Start advertising a source in the runtime's default discovery groups.
    pub fn open(width: u32, height: u32, fps: u32, name: &str) -> Result<Self, String> {
        if [width, height]
            .iter()
            .any(|n| !(256..=3840).contains(n) || n % 2 != 0)
        {
            return Err("NDI width and height must both be even and within 256..=3840".into());
        }
        if !matches!(fps, 24 | 30 | 60) {
            return Err("NDI frame rate must be 24, 30 or 60 fps".into());
        }
        if name.trim().is_empty() || name.chars().count() > 253 || name.contains(char::is_control) {
            return Err(
                "NDI source name must contain 1–253 characters without control characters".into(),
            );
        }
        if name.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|']) {
            return Err(r#"NDI source name cannot contain \ / : * ? " < > |"#.into());
        }
        let name = CString::new(name).map_err(|_| "Invalid NDI source name")?;
        let runtime = Runtime::load()?;
        let settings = Create {
            name: name.as_ptr(),
            groups: null(),
            clock_video: true,
            clock_audio: false,
        };
        // SAFETY: The initialized runtime and UTF-8 name outlive the sender.
        let handle = NonNull::new(unsafe { (runtime.create)(&settings) })
            .ok_or_else(|| format!("NDI could not create the source {}", name.to_string_lossy()))?;
        Ok(Self {
            runtime,
            handle,
            _name: name,
            width: width as i32,
            height: height as i32,
            fps: fps as i32,
        })
    }

    /// Submit a packed top-to-bottom RGBA8 frame with straight alpha.
    /// May block for frame pacing. The buffer can be reused on return.
    pub fn send(&mut self, rgba: &[u8]) -> Result<(), String> {
        let stride = self.width * 4;
        let expected = (stride * self.height) as usize;
        if rgba.len() != expected {
            return Err(format!(
                "NDI expected {expected} RGBA bytes, received {}",
                rgba.len()
            ));
        }
        let frame = VideoFrame {
            width: self.width,
            height: self.height,
            fourcc: u32::from_le_bytes(*b"RGBA"),
            rate_n: self.fps,
            rate_d: 1,
            aspect: self.width as f32 / self.height as f32,
            format: 1,          // NDIlib_frame_format_type_progressive
            timecode: i64::MAX, // NDIlib_send_timecode_synthesize
            data: rgba.as_ptr(),
            stride,
            metadata: null(),
            timestamp: 0, // Set by receivers.
        };
        // SAFETY: This is the synchronous sender. It reads the validated frame
        // during this call only. The handle remains live until Drop.
        unsafe { (self.runtime.send_video)(self.handle.as_ptr(), &frame) };
        Ok(())
    }
}

impl Drop for Sender {
    fn drop(&mut self) {
        // SAFETY: We own this non-null handle. Runtime and name drop afterwards.
        unsafe { (self.runtime.destroy_sender)(self.handle.as_ptr()) };
    }
}
