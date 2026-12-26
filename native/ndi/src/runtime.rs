use std::env;
use std::ffi::{CStr, c_void};
use std::path::{Path, PathBuf};

use libloading::Library;

use super::{Create, VideoFrame};

#[cfg(all(windows, target_pointer_width = "64"))]
const LIBRARIES: &[&str] = &["Processing.NDI.Lib.x64.dll"];
#[cfg(all(windows, target_pointer_width = "32"))]
const LIBRARIES: &[&str] = &["Processing.NDI.Lib.x86.dll"];
#[cfg(target_os = "macos")]
const LIBRARIES: &[&str] = &["libndi.dylib", "libndi.6.dylib"];
#[cfg(all(unix, not(target_os = "macos")))]
const LIBRARIES: &[&str] = &["libndi.so.6", "libndi.so"];

fn locate() -> Result<PathBuf, String> {
    if let Some(file) = env::var_os("AYAT_NDI_LIBRARY") {
        let path = PathBuf::from(file);
        if !path.is_absolute() {
            return Err(
                "AYAT_NDI_LIBRARY must be an absolute path to the NDI runtime library".into(),
            );
        }
        return Ok(path);
    }

    let mut dirs = Vec::new();
    if let Some(dir) = env::var_os("NDI_RUNTIME_DIR_V6") {
        dirs.push(PathBuf::from(dir));
    }
    #[cfg(windows)]
    if let Some(root) = env::var_os("ProgramFiles") {
        let runtime = PathBuf::from(root).join(r"NDI\NDI 6 Runtime");
        dirs.push(runtime.join("v6"));
        dirs.push(runtime);
    }
    #[cfg(unix)]
    dirs.push(PathBuf::from("/usr/local/lib"));
    #[cfg(target_os = "linux")]
    for dir in [
        "/usr/lib",
        "/usr/lib64",
        "/usr/lib/x86_64-linux-gnu",
        "/usr/lib/aarch64-linux-gnu",
    ] {
        dirs.push(PathBuf::from(dir));
    }
    for dir in dirs.iter().filter(|dir| dir.is_absolute()) {
        for file in LIBRARIES {
            let path = dir.join(file);
            if path.is_file() {
                return Ok(path);
            }
        }
    }
    Err(format!(
        "NDI Runtime missing. Install NDI 6 from https://ndi.video/ and restart AyatRender, or set AYAT_NDI_LIBRARY to the absolute path of {}.",
        LIBRARIES[0]
    ))
}

fn open_library(path: &Path) -> Result<Library, libloading::Error> {
    // SAFETY: Only an installed runtime or an explicit, trusted user override
    // is supported. Never search the working directory or PATH.
    #[cfg(windows)]
    unsafe {
        use libloading::os::windows::{
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32, Library,
        };
        Library::load_with_flags(
            path,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
        )
        .map(Into::into)
    }
    #[cfg(unix)]
    unsafe {
        use libloading::os::unix::{Library, RTLD_LOCAL, RTLD_NOW};
        Library::open(Some(path), RTLD_NOW | RTLD_LOCAL).map(Into::into)
    }
}

// Caller must supply the exact C function pointer type and keep the library alive.
unsafe fn symbol<T: Copy>(library: &Library, name: &CStr) -> Result<T, String> {
    let value = unsafe { library.get::<Option<T>>(name.to_bytes_with_nul()) }.map_err(|err| {
        format!(
            "Incompatible NDI runtime, missing {} ({err})",
            name.to_string_lossy()
        )
    })?;
    (*value).ok_or_else(|| format!("Null NDI symbol {}", name.to_string_lossy()))
}

pub(super) struct Runtime {
    pub(super) create: unsafe extern "C" fn(*const Create) -> *mut c_void,
    pub(super) send_video: unsafe extern "C" fn(*mut c_void, *const VideoFrame),
    pub(super) destroy_sender: unsafe extern "C" fn(*mut c_void),
    destroy: unsafe extern "C" fn(),
    _library: Library,
}

impl Runtime {
    pub(super) fn load() -> Result<Self, String> {
        let path = locate()?;
        let library = open_library(&path).map_err(|err| {
            format!("Cannot load NDI runtime {} ({err}). Check the path and install NDI 6 for this architecture from https://ndi.video/.", path.display())
        })?;
        // SAFETY: Resolve the public C functions by name, with the types above.
        // Resolve all symbols before initializing. Keep the library loaded until
        // after sender destruction and the matching NDIlib_destroy call.
        unsafe {
            let initialize: unsafe extern "C" fn() -> bool =
                symbol(&library, c"NDIlib_initialize")?;
            let destroy = symbol(&library, c"NDIlib_destroy")?;
            let create = symbol(&library, c"NDIlib_send_create")?;
            let destroy_sender = symbol(&library, c"NDIlib_send_destroy")?;
            let send_video = symbol(&library, c"NDIlib_send_send_video_v2")?;
            if !initialize() {
                return Err("NDI runtime initialization failed. Check CPU support and the installed runtime.".into());
            }
            Ok(Self {
                create,
                send_video,
                destroy_sender,
                destroy,
                _library: library,
            })
        }
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        // SAFETY: Each successful initialization owns one runtime reference.
        unsafe { (self.destroy)() };
    }
}
