//! Optional macOS adapter. Only the external interpreter imports pyvirtualcam.
//! A private socket keeps its startup handshake off the desktop protocol.

use super::{Format, check_obs_name};
use std::io::{self, BufRead, BufReader, Write};
use std::net::Shutdown;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const HELPER: &str = r#"
import sys
try:
    import numpy as np
    import pyvirtualcam as vc
    w, h, fps = map(int, sys.argv[1:])
    with vc.Camera(width=w, height=h, fps=fps, backend='obs', fmt=vc.PixelFormat.NV12) as camera:
        print('READY', flush=True)
        size = w * h * 3 // 2
        while True:
            frame = sys.stdin.buffer.read(size)
            if len(frame) != size:
                break
            camera.send(np.frombuffer(frame, dtype=np.uint8))
            print('SENT', flush=True)
except Exception as error:
    print(str(error).replace('\n', ' '), flush=True)
    sys.exit(1)
"#;
const SETUP: &str = "Enable OBS Virtual Camera once in OBS, then stop it. Set AYAT_CAMERA_PYTHON to a Python 3 environment with pyvirtualcam and NumPy.";

pub(super) struct Output {
    child: Child,
    socket: BufReader<UnixStream>,
}

impl Output {
    pub(super) fn open(format: Format, name: &str) -> Result<Self, String> {
        check_obs_name(name)?;
        let python = std::env::var_os("AYAT_CAMERA_PYTHON").unwrap_or_else(|| "python3".into());
        Self::launch(format, Command::new(python), HELPER)
            .map_err(|e| format!("macOS webcam: {e}. {SETUP}"))
    }

    fn launch(format: Format, mut command: Command, script: &str) -> io::Result<Self> {
        let (socket, remote) = UnixStream::pair()?;
        socket.set_read_timeout(Some(Duration::from_secs(8)))?;
        socket.set_write_timeout(Some(Duration::from_millis(100)))?;
        let child = command
            .args(["-I", "-c", script])
            .args([format.width, format.height, format.fps].map(|n| n.to_string()))
            .stdin(Stdio::from(OwnedFd::from(remote.try_clone()?)))
            .stdout(Stdio::from(OwnedFd::from(remote)))
            .spawn()?;
        drop(command);
        let mut output = Self {
            child,
            socket: BufReader::new(socket),
        };
        output.expect_reply("READY")?;
        output
            .socket
            .get_ref()
            .set_read_timeout(Some(Duration::from_millis(150)))?;
        Ok(output)
    }

    fn expect_reply(&mut self, expected: &str) -> io::Result<()> {
        let mut reply = String::new();
        self.socket.read_line(&mut reply)?;
        match reply.trim() {
            value if value == expected => Ok(()),
            "" => Err(io::Error::other("Camera helper exited unexpectedly")),
            error => Err(io::Error::other(error.to_owned())),
        }
    }

    pub(super) fn send(&mut self, frame: &[u8]) -> Result<(), String> {
        let result = self
            .socket
            .get_mut()
            .write_all(frame)
            .and_then(|_| self.expect_reply("SENT"));
        if let Err(error) = result {
            // A timeout may split a frame. Never reuse a desynchronized stream.
            let _ = self.socket.get_ref().shutdown(Shutdown::Both);
            return Err(format!(
                "OBS camera helper stopped or stalled: {error}. {SETUP}"
            ));
        }
        Ok(())
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        let _ = self.socket.get_ref().shutdown(Shutdown::Write);
        let deadline = Instant::now() + Duration::from_millis(350);
        while Instant::now() < deadline {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => std::thread::sleep(Duration::from_millis(5)),
                Err(_) => break,
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_arbitrary_camera_names_before_launch() {
        assert!(Output::open(Format::new(640, 480, 30).unwrap(), "FaceTime").is_err());
    }

    #[test]
    #[ignore = "requires a local Python 3 interpreter, no packages or camera required"]
    fn helper_opens_obs_and_transmits_a_whole_frame() {
        let fake = r#"
import sys
class Camera:
    def __init__(self, **opts):
        assert opts == dict(width=256, height=256, fps=24, backend='obs', fmt=12)
    def __enter__(self): return self
    def __exit__(self, *args): pass
    def send(self, data):
        assert data == b'Z' * 98304, 'bad frame'
class PixelFormat:
    NV12 = 12
uint8 = 'uint8'
def frombuffer(frame, dtype):
    assert dtype == uint8
    return frame
sys.modules['numpy'] = sys.modules['pyvirtualcam'] = sys.modules[__name__]
"#;
        let format = Format::new(256, 256, 24).unwrap();
        let mut output =
            Output::launch(format, Command::new("python3"), &format!("{fake}{HELPER}")).unwrap();
        output.send(&vec![b'Z'; format.nv12_len()]).unwrap();
        let error = output.send(&vec![0; format.nv12_len()]).unwrap_err();
        assert!(error.contains("bad frame"));
        drop(output);
        let fail = Output::launch(format, Command::new("python3"), "print('no driver')");
        assert_eq!(fail.err().unwrap().to_string(), "no driver");
    }
}
