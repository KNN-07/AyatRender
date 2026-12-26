use super::Format;
use std::fs::{self, File};
use std::io::{self, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{FileTypeExt, OpenOptionsExt};

const VIRTUAL_DEVICES: &str = "/sys/devices/virtual/video4linux";
const NO_CAMERA: &str = "No virtual camera found. Configure a v4l2loopback device with write access, then choose auto or /dev/videoN.";
const VIDEO_OUTPUT: u32 = 2;
const CAP_OUTPUT: u32 = 0x0000_0002;
const CAP_READWRITE: u32 = 0x0100_0000;
const CAP_DEVICE_CAPS: u32 = 0x8000_0000;
const NV12: u32 = u32::from_le_bytes(*b"NV12");

// Linux UAPI <linux/videodev2.h>. Keep the 200-byte unions at their ABI
// alignments (v4l2_format includes a pointer, v4l2_streamparm does not).
#[derive(Default)]
#[repr(C)]
struct Capability {
    driver: [u8; 16],
    card: [u8; 32],
    bus: [u8; 32],
    version: u32,
    capabilities: u32,
    device_caps: u32,
    reserved: [u32; 3],
}

#[repr(C)]
struct VideoFormat {
    kind: u32,
    #[cfg(target_pointer_width = "64")]
    padding: u32,
    width: u32,
    height: u32,
    fourcc: u32,
    field: u32,
    stride: u32,
    size: u32,
    colorspace: u32,
    rest: [u32; 43],
}

#[repr(C)]
struct StreamParams {
    kind: u32,
    capability: u32,
    mode: u32,
    numerator: u32,
    denominator: u32,
    rest: [u32; 46],
}

enum Request<'a> {
    Query(&'a mut Capability),
    SetFormat(&'a mut VideoFormat),
    SetParams(&'a mut StreamParams),
}

fn ioctl(file: &File, request: Request<'_>) -> io::Result<()> {
    let fd = file.as_raw_fd();
    let v = u32::from(b'V');
    // SAFETY: Each ioctl number encodes the size and direction corresponding
    // to its writable, initialized repr(C) argument. No pointers are retained.
    let result = unsafe {
        match request {
            Request::Query(c) => libc::ioctl(fd, libc::_IOR::<Capability>(v, 0), c),
            Request::SetFormat(f) => libc::ioctl(fd, libc::_IOWR::<VideoFormat>(v, 5), f),
            Request::SetParams(p) => libc::ioctl(fd, libc::_IOWR::<StreamParams>(v, 22), p),
        }
    };
    if result < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

fn configure(
    format: Format,
    mut request: impl FnMut(Request) -> io::Result<()>,
) -> Result<(), String> {
    let mut info = Capability::default();
    request(Request::Query(&mut info)).map_err(|e| format!("Cannot identify video driver: {e}"))?;
    let driver = info.driver.split(|b| *b == 0).next().unwrap();
    if driver != b"v4l2 loopback" && driver != b"v4l2loopback" {
        return Err("Refusing to write to a device other than v4l2loopback".into());
    }
    let caps = if info.capabilities & CAP_DEVICE_CAPS != 0 {
        info.device_caps
    } else {
        info.capabilities
    };
    if caps & CAP_OUTPUT == 0 || caps & CAP_READWRITE == 0 {
        return Err(
            "v4l2loopback output unavailable. Stop any other virtual camera producer.".into(),
        );
    }
    let Format { width, height, fps } = format;
    let mut video = VideoFormat {
        kind: VIDEO_OUTPUT,
        #[cfg(target_pointer_width = "64")]
        padding: 0,
        width,
        height,
        fourcc: NV12,
        field: 1, // V4L2_FIELD_NONE
        stride: width,
        size: format.nv12_len() as u32,
        colorspace: 1, // V4L2_COLORSPACE_SMPTE170M (limited-range BT.601)
        rest: [0; 43],
    };
    request(Request::SetFormat(&mut video)).map_err(|e| {
        format!("Cannot select {width}x{height} NV12. Close other camera producers or clients: {e}")
    })?;
    if (
        video.width,
        video.height,
        video.fourcc,
        video.stride,
        video.size,
    ) != (width, height, NV12, width, format.nv12_len() as u32)
    {
        return Err(format!(
            "Device did not accept packed {width}x{height} NV12. Check its size limits and keep_format setting."
        ));
    }
    let mut params = StreamParams {
        kind: VIDEO_OUTPUT,
        capability: 0,
        mode: 0,
        numerator: 1,
        denominator: fps,
        rest: [0; 46],
    };
    request(Request::SetParams(&mut params)).map_err(|e| format!("Cannot set {fps} fps: {e}"))?;
    if params.numerator == 0 || params.numerator.checked_mul(fps) != Some(params.denominator) {
        return Err(format!("Device did not accept {fps} fps"));
    }
    Ok(())
}

fn index(name: &str) -> Option<u32> {
    let digits = name.strip_prefix("video")?;
    let number = digits.parse::<u32>().ok()?;
    (number.to_string() == digits).then_some(number)
}

pub(super) struct Output(File);

impl Output {
    pub(super) fn open(format: Format, name: &str) -> Result<Self, String> {
        let mut candidates = if name.eq_ignore_ascii_case("auto") {
            let entries = fs::read_dir(VIRTUAL_DEVICES).map_err(|_| NO_CAMERA.to_string())?;
            entries
                .flatten()
                .filter_map(|e| index(e.file_name().to_str()?))
                .collect::<Vec<_>>()
        } else {
            let number = name
                .strip_prefix("/dev/")
                .and_then(index)
                .ok_or("Select auto or a v4l2loopback path such as /dev/video2")?;
            vec![number]
        };
        candidates.sort_unstable();
        let mut errors = Vec::new();
        for number in candidates {
            let path = format!("/dev/video{number}");
            match Self::open_device(format, &path) {
                Ok(output) => return Ok(output),
                Err(e) => errors.push(format!("{path}: {e}")),
            }
        }
        if errors.is_empty() {
            Err(NO_CAMERA.into())
        } else {
            Err(errors.join(" | "))
        }
    }

    fn open_device(format: Format, path: &str) -> Result<Self, String> {
        let file = File::options()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_NOCTTY)
            .open(path)
            .map_err(|e| format!("Check v4l2loopback and read/write permissions: {e}"))?;
        if !file
            .metadata()
            .map_err(|e| e.to_string())?
            .file_type()
            .is_char_device()
        {
            return Err("Expected a v4l2loopback character device".into());
        }
        configure(format, |req| ioctl(&file, req))?;
        Ok(Self(file))
    }

    pub(super) fn send(&mut self, bytes: &[u8]) -> Result<(), String> {
        write_frame(&mut self.0, bytes)
    }
}

fn write_frame(writer: &mut impl Write, frame: &[u8]) -> Result<(), String> {
    // A write is a frame boundary. Never submit a short write's tail separately.
    match writer.write(frame) {
        Ok(n) if n == frame.len() => Ok(()),
        Ok(n) => Err(format!(
            "v4l2loopback accepted only {n} of {} bytes",
            frame.len()
        )),
        Err(e) if e.kind() == io::ErrorKind::WouldBlock => Ok(()),
        Err(e) => Err(format!("v4l2loopback frame failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_layout_matches_linux_uapi() {
        assert_eq!(size_of::<Capability>(), 104);
        assert_eq!(size_of::<VideoFormat>(), 200 + size_of::<usize>());
        assert_eq!(size_of::<StreamParams>(), 204);
        assert_eq!(std::mem::offset_of!(StreamParams, numerator), 12);
        assert_eq!(std::mem::offset_of!(VideoFormat, width), size_of::<usize>());
    }

    #[test]
    fn real_query_ioctl_rejects_a_non_video_descriptor() {
        let file = File::open("/dev/null").unwrap();
        let error =
            configure(Format::new(256, 256, 30).unwrap(), |req| ioctl(&file, req)).unwrap_err();
        assert!(error.contains("Cannot identify video driver"));
    }

    #[test]
    fn sender_transmits_only_complete_frames_and_closes_on_drop() {
        use std::io::Read;
        use std::os::fd::OwnedFd;
        use std::os::unix::net::UnixStream;

        let format = Format::new(256, 256, 30).unwrap();
        let (socket, mut receiver) = UnixStream::pair().unwrap();
        let reader = std::thread::spawn(move || {
            let mut data = Vec::new();
            receiver.read_to_end(&mut data).unwrap();
            data
        });
        let mut sender = crate::Sender {
            output: Output(File::from(OwnedFd::from(socket))),
            frame: crate::Frame::new(format),
        };
        assert!(sender.send(&[0; 4]).is_err());
        sender.send(&vec![0; format.pixels() * 4]).unwrap();
        drop(sender);
        let bytes = reader.join().unwrap();
        assert_eq!(bytes.len(), format.nv12_len());
        assert!(bytes[..format.pixels()].iter().all(|&y| y == 16));
        assert!(bytes[format.pixels()..].iter().all(|&uv| uv == 128));
    }

    #[test]
    fn only_canonical_device_paths_are_accepted() {
        assert_eq!(index("video123"), Some(123));
        for name in [
            "/dev/null",
            "/dev/video2/../null",
            "/dev/video+1",
            "/dev/video00",
            "video3",
            "",
        ] {
            assert!(Output::open(Format::new(256, 256, 30).unwrap(), name).is_err());
        }
    }

    #[test]
    fn no_configuration_before_driver_and_capability_checks() {
        for (driver, caps) in [
            ("uvcvideo", CAP_OUTPUT | CAP_READWRITE),
            ("v4l2 loopbackX", CAP_OUTPUT | CAP_READWRITE),
            ("v4l2 loopback", CAP_READWRITE),
            ("v4l2 loopback", CAP_OUTPUT),
        ] {
            let result = configure(Format::new(640, 480, 30).unwrap(), |request| {
                let Request::Query(c) = request else {
                    panic!("attempted device mutation")
                };
                c.driver[..driver.len()].copy_from_slice(driver.as_bytes());
                c.card[..13].copy_from_slice(b"v4l2 loopback");
                c.capabilities = CAP_DEVICE_CAPS | CAP_OUTPUT | CAP_READWRITE;
                c.device_caps = caps;
                Ok(())
            });
            assert!(result.is_err());
        }
    }

    #[test]
    fn negotiates_exact_layout_and_rate_or_rejects_driver_changes() {
        for failure in [None, Some("size"), Some("fps"), Some("busy")] {
            let mut calls = 0;
            let result = configure(Format::new(642, 480, 60).unwrap(), |request| {
                calls += 1;
                match request {
                    Request::Query(c) => {
                        c.driver[..13].copy_from_slice(b"v4l2 loopback");
                        c.capabilities = CAP_OUTPUT | CAP_READWRITE;
                    }
                    Request::SetFormat(f) => {
                        assert_eq!(calls, 2);
                        assert_eq!(
                            (f.kind, f.width, f.height, f.stride, f.size),
                            (2, 642, 480, 642, 462240)
                        );
                        assert_eq!(f.fourcc.to_le_bytes(), *b"NV12");
                        if failure == Some("size") {
                            f.stride += 2;
                        }
                        if failure == Some("busy") {
                            return Err(io::Error::from_raw_os_error(libc::EBUSY));
                        }
                    }
                    Request::SetParams(p) => {
                        assert_eq!(calls, 3);
                        assert_eq!((p.kind, p.numerator, p.denominator), (2, 1, 60));
                        if failure == Some("fps") {
                            p.denominator = 30;
                        }
                    }
                }
                Ok(())
            });
            assert_eq!(result.is_ok(), failure.is_none());
            assert_eq!(
                calls,
                if matches!(failure, Some("busy" | "size")) {
                    2
                } else {
                    3
                }
            );
        }
    }

    #[test]
    fn frame_write_preserves_boundaries_and_drops_backpressured_frames() {
        struct Blocked;
        impl Write for Blocked {
            fn write(&mut self, _: &[u8]) -> io::Result<usize> {
                Err(io::ErrorKind::WouldBlock.into())
            }
            fn flush(&mut self) -> io::Result<()> {
                unreachable!()
            }
        }
        write_frame(&mut Blocked, &[1, 2]).unwrap();
        let mut short = [0; 1];
        assert!(write_frame(&mut short.as_mut_slice(), &[1, 2]).is_err());
        let mut full = Vec::new();
        write_frame(&mut full, &[1, 2]).unwrap();
        assert_eq!(full, [1, 2]);
    }
}
