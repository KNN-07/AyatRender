use super::{Format, check_obs_name, obs};
use std::ffi::OsString;
use std::io;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::{FromRawHandle, OwnedHandle};
use std::path::Path;
use std::ptr::{null, null_mut};
use std::time::Instant;
use windows_sys::Win32::Foundation::{
    ERROR_ALREADY_EXISTS, ERROR_SUCCESS, GetLastError, INVALID_HANDLE_VALUE, SetLastError,
};
use windows_sys::Win32::System::Memory::{
    CreateFileMappingW, FILE_MAP_WRITE, MEMORY_MAPPED_VIEW_ADDRESS, MapViewOfFile, PAGE_READWRITE,
    UnmapViewOfFile,
};
use windows_sys::Win32::System::Registry::{HKEY_CLASSES_ROOT, RRF_RT_REG_SZ, RegGetValueW};
use windows_sys::core::w;

fn check_driver() -> Result<(), String> {
    let mut path = vec![0u16; 32768];
    let mut size = (path.len() * 2) as u32;
    // SAFETY: Read the default string value into a writable UTF-16 buffer.
    let result = unsafe {
        RegGetValueW(
            HKEY_CLASSES_ROOT,
            w!(r"CLSID\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}\InprocServer32"),
            null(),
            RRF_RT_REG_SZ,
            null_mut(),
            path.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if result != ERROR_SUCCESS {
        return Err(format!(
            "OBS Virtual Camera is unavailable. Install or repair OBS Studio with its virtual camera component. ({})",
            io::Error::from_raw_os_error(result as i32)
        ));
    }
    let end = path.iter().position(|&c| c == 0).unwrap_or(path.len());
    let dll = OsString::from_wide(&path[..end]);
    if !Path::new(&dll).is_file() {
        return Err("OBS Virtual Camera registration points to a missing file. Repair the OBS Studio installation.".into());
    }
    Ok(())
}

pub(super) struct Output {
    queue: obs::Queue,
    start: Instant,
    view: MEMORY_MAPPED_VIEW_ADDRESS,
    _mapping: OwnedHandle,
}

impl Output {
    pub(super) fn open(format: Format, name: &str) -> Result<Self, String> {
        check_obs_name(name)?;
        check_driver()?;
        let size = obs::mapping_size(format);
        // SAFETY: A pagefile-backed object, default security and a static name.
        // GetLastError must immediately follow creation, even on success.
        let (raw, error) = unsafe {
            SetLastError(ERROR_SUCCESS);
            let handle = CreateFileMappingW(
                INVALID_HANDLE_VALUE,
                null(),
                PAGE_READWRITE,
                0,
                size as u32,
                w!("OBSVirtualCamVideo"),
            );
            (handle, GetLastError())
        };
        if raw.is_null() {
            return Err(format!(
                "Cannot create OBS Virtual Camera stream: {}",
                io::Error::from_raw_os_error(error as i32)
            ));
        }
        // SAFETY: We own the non-null handle returned by CreateFileMappingW.
        let mapping = unsafe { OwnedHandle::from_raw_handle(raw) };
        if error == ERROR_ALREADY_EXISTS {
            return Err("OBS Virtual Camera is busy. Stop the virtual camera in OBS or another producer, then retry.".into());
        }
        // SAFETY: Map exactly the newly created region. Never open an existing
        // mapping for writing, even if another producer raced us to creation.
        let view = unsafe { MapViewOfFile(raw, FILE_MAP_WRITE, 0, 0, size) };
        if view.Value.is_null() {
            return Err(format!(
                "Cannot map OBS Virtual Camera stream: {}",
                io::Error::last_os_error()
            ));
        }
        // SAFETY: New, zeroed and page-aligned. Drop stops the queue before unmapping.
        let queue = unsafe { obs::Queue::start(view.Value.cast(), format) };
        Ok(Self {
            queue,
            start: Instant::now(),
            view,
            _mapping: mapping,
        })
    }

    pub(super) fn send(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.queue
            .publish(bytes, self.start.elapsed().as_nanos() as u64)
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        self.queue.stop();
        // SAFETY: This view belongs to this output and will never be used again.
        unsafe { UnmapViewOfFile(self.view) };
    }
}
