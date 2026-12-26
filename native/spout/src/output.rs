//! Direct3D 11 implementation of the SpoutDX SendImage path. See README.md.
use super::protocol::{self, INFO_SIZE, SLOT};
use std::ffi::CString;
use windows::{
    Win32::{
        Foundation::{
            ERROR_ALREADY_EXISTS, ERROR_SUCCESS, GetLastError, HANDLE, HMODULE,
            INVALID_HANDLE_VALUE, SetLastError, WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT,
        },
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            Direct3D11::*,
            Dxgi::{
                Common::{DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_SAMPLE_DESC},
                IDXGIResource,
            },
        },
        System::{
            Memory::{
                CreateFileMappingA, FILE_MAP_ALL_ACCESS, MEMORY_MAPPED_VIEW_ADDRESS, MapViewOfFile,
                PAGE_READWRITE, UnmapViewOfFile,
            },
            Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueA},
            Threading::{
                CreateMutexA, CreateSemaphoreA, ReleaseMutex, ReleaseSemaphore, WaitForSingleObject,
            },
        },
    },
    core::{Error, Interface, Owned, PCSTR, s},
};

pub(super) struct Output {
    name: String,
    list: Mapping,
    active: Mapping,
    _info: Mapping,
    access: Owned<HANDLE>,
    count: Owned<HANDLE>,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    texture: ID3D11Texture2D,
    pitch: u32,
}

fn create_device() -> Result<(ID3D11Device, ID3D11DeviceContext), String> {
    let (mut device, mut context) = (None, None);
    // SAFETY: use the default hardware adapter with live device/context out parameters.
    unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
    }
    .map_err(|e| {
        format!("Spout2 needs a Direct3D 11 GPU. Update the Windows graphics driver. {e}")
    })?;
    device
        .zip(context)
        .ok_or_else(|| "No Direct3D 11 device or context available for Spout2.".into())
}

impl Output {
    pub(super) fn open(width: u32, height: u32, name: &str) -> Result<Self, String> {
        let (device, context) = create_device()?;
        let pitch = width * 4;
        let desc = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_R8G8B8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET).0 as u32,
            MiscFlags: D3D11_RESOURCE_MISC_SHARED.0 as u32,
            ..Default::default()
        };
        // Receivers may open the texture during the gap before the first frame.
        let blank = vec![0u8; (height * pitch) as usize];
        let initial = D3D11_SUBRESOURCE_DATA {
            pSysMem: blank.as_ptr().cast(),
            SysMemPitch: pitch,
            SysMemSlicePitch: 0,
        };
        let mut texture = None;
        // SAFETY: the single subresource points to a whole image for the duration of creation.
        unsafe { device.CreateTexture2D(&desc, Some(&initial), Some(&mut texture)) }
            .map_err(|e| format!("Cannot share a Spout2 texture on this GPU. Check the driver or reduce the output size. {e}"))?;
        let texture = texture.ok_or("Direct3D returned no Spout2 texture.")?;
        let resource: IDXGIResource = texture.cast().map_err(win_error)?;
        // SAFETY: the texture is shared and remains alive while advertised. This
        // legacy DXGI handle belongs to the texture and must never be closed.
        let handle = unsafe { resource.GetSharedHandle() }.map_err(win_error)?;
        let bytes = protocol::texture_info(
            handle.0 as usize as u32,
            width,
            height,
            desc.Format.0 as u32,
        );

        let access = mutex(&format!("{name}_SpoutAccessMutex"))?;
        let sem_name = c_name(&format!("{name}_Count_Semaphore"))?;
        // SAFETY: the name is NUL-terminated and the returned handle is owned.
        let count = unsafe {
            Owned::new(
                CreateSemaphoreA(None, 1, i32::MAX, PCSTR(sem_name.as_ptr().cast()))
                    .map_err(win_error)?,
            )
        };
        let mut list = Mapping::new("SpoutSenderNames", sender_capacity()? * SLOT, false)?;
        let mut active = Mapping::new("ActiveSenderName", SLOT, false)?;
        let mut info = Mapping::new(name, INFO_SIZE, true)?;
        info.edit(|dst| {
            dst.copy_from_slice(&bytes);
            Ok(())
        })?;
        // Publish only after the texture, metadata, mutex and semaphore are live.
        list.edit(|names| {
            active.edit(|current| protocol::register(names, current, name.as_bytes()))
        })?;
        Ok(Self {
            name: name.into(),
            list,
            active,
            _info: info,
            access,
            count,
            device,
            context,
            texture,
            pitch,
        })
    }

    pub(super) fn send(&mut self, rgba: &[u8]) -> Result<(), String> {
        let _guard = lock(&self.access)?;
        // SAFETY: Sender::send checked exactly pitch * height live input bytes.
        // The named access mutex protects the entire upload and publication.
        unsafe {
            self.context.UpdateSubresource(
                &self.texture,
                0,
                None,
                rgba.as_ptr().cast(),
                self.pitch,
                0,
            );
            self.context.Flush();
            self.device
                .GetDeviceRemovedReason()
                .map_err(|e| format!("Spout2 GPU disconnected. Restart the output. {e}"))?;
            // SDK receivers read the previous count after decrementing once.
            // Initial count 1, then one increment per successful flush.
            ReleaseSemaphore(*self.count, 1, None).map_err(win_error)
        }
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        let _ = self.list.edit(|names| {
            self.active.edit(|current| {
                protocol::unregister(names, current, self.name.as_bytes());
                Ok(())
            })
        });
        // Close the metadata mapping before the shared texture (field order).
    }
}

fn win_error(error: Error) -> String {
    format!(
        "Spout2 shared resource error. Close conflicting senders and restart the output. {error}"
    )
}

fn c_name(name: &str) -> Result<CString, String> {
    CString::new(name).map_err(|_| "Invalid Spout2 name.".into())
}

fn sender_capacity() -> Result<usize, String> {
    let mut count = 0u32;
    let mut size = size_of::<u32>() as u32;
    // SAFETY: the output DWORD and its size are valid through this call.
    let status = unsafe {
        RegGetValueA(
            HKEY_CURRENT_USER,
            s!("Software\\Leading Edge\\Spout"),
            s!("MaxSenders"),
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut count).cast()),
            Some(&mut size),
        )
    };
    if status != ERROR_SUCCESS {
        return Ok(64); // SpoutSenderNames default when the registry value is absent.
    }
    match count {
        1..=4096 => Ok(count as usize),
        _ => Err(
            "Select 1 to 4096 maximum senders in SpoutSettings and restart Spout applications."
                .into(),
        ),
    }
}

fn mutex(name: &str) -> Result<Owned<HANDLE>, String> {
    let name = c_name(name)?;
    // SAFETY: name is live for the call and ownership passes to Owned.
    unsafe {
        Ok(Owned::new(
            CreateMutexA(None, false, PCSTR(name.as_ptr().cast())).map_err(win_error)?,
        ))
    }
}

struct Guard<'a>(&'a Owned<HANDLE>);

fn lock(mutex: &Owned<HANDLE>) -> Result<Guard<'_>, String> {
    // SAFETY: the guard borrows the live mutex and releases it on this thread.
    match unsafe { WaitForSingleObject(**mutex, 67) } {
        WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Guard(mutex)),
        WAIT_TIMEOUT => {
            Err("Spout2 is busy. Close stalled Spout applications and restart the output.".into())
        }
        _ => Err(win_error(Error::from_thread())),
    }
}

impl Drop for Guard<'_> {
    fn drop(&mut self) {
        // SAFETY: the thread owns this mutex following a successful wait.
        let _ = unsafe { ReleaseMutex(**self.0) };
    }
}

struct Mapping {
    _mapping: Owned<HANDLE>,
    mutex: Owned<HANDLE>,
    view: MEMORY_MAPPED_VIEW_ADDRESS,
    len: usize,
}

impl Mapping {
    fn new(name: &str, len: usize, exclusive: bool) -> Result<Self, String> {
        let mutex = mutex(&format!("{name}_mutex"))?;
        let key = c_name(name)?;
        // SAFETY: a page-file-backed mapping with bounded length, a live name
        // and a single owner for the returned handle and view.
        unsafe {
            SetLastError(ERROR_SUCCESS);
            let mapping = Owned::new(
                CreateFileMappingA(
                    INVALID_HANDLE_VALUE,
                    None,
                    PAGE_READWRITE,
                    0,
                    len as u32,
                    PCSTR(key.as_ptr().cast()),
                )
                .map_err(win_error)?,
            );
            if exclusive && GetLastError() == ERROR_ALREADY_EXISTS {
                return Err(format!(
                    "Spout2 name '{name}' is in use. Choose a different name or close the other sender."
                ));
            }
            // An existing directory can be smaller if MaxSenders changed.
            // Request the exact size so Windows rejects an undersized section.
            let view = MapViewOfFile(*mapping, FILE_MAP_ALL_ACCESS, 0, 0, len);
            if view.Value.is_null() {
                return Err(win_error(Error::from_thread()));
            }
            Ok(Self {
                _mapping: mapping,
                mutex,
                view,
                len,
            })
        }
    }

    fn edit<T>(&mut self, edit: impl FnOnce(&mut [u8]) -> Result<T, String>) -> Result<T, String> {
        let _guard = lock(&self.mutex)?;
        // SAFETY: the live writable view spans len bytes. Spout applications
        // synchronize with this mapping's mutex. No slice escapes the guard.
        edit(unsafe { std::slice::from_raw_parts_mut(self.view.Value.cast(), self.len) })
    }
}

impl Drop for Mapping {
    fn drop(&mut self) {
        // SAFETY: this is the unique owner of the live mapped view.
        let _ = unsafe { UnmapViewOfFile(self.view) };
    }
}

#[cfg(test)]
#[test]
#[ignore = "requires Windows with a Direct3D 11 GPU and modifies the active Spout sender"]
fn shared_texture_round_trip() {
    use crate::Sender;

    let name = format!("AyatRender test {}", std::process::id());
    let mut sender = Sender::open(258, 256, 30, &name).unwrap();
    assert!(
        Sender::open(258, 256, 30, &name)
            .err()
            .unwrap()
            .contains("in use")
    );
    let mut pixels = vec![0u8; 258 * 256 * 4];
    pixels[..4].copy_from_slice(&[255, 17, 8, 128]);
    pixels[255 * 258 * 4..][..4].copy_from_slice(&[4, 10, 225, 0]);
    assert!(sender.send(&pixels[1..]).is_err());
    sender.send(&pixels).unwrap();

    // Reopen the advertised handle on another device as a receiver would.
    let handle = Mapping::new(&name, INFO_SIZE, false)
        .unwrap()
        .edit(|bytes| Ok(u32::from_le_bytes(bytes[..4].try_into().unwrap())))
        .unwrap();
    let (device, context) = create_device().unwrap();
    let access = mutex(&format!("{name}_SpoutAccessMutex")).unwrap();
    let guard = lock(&access).unwrap();
    let mut shared: Option<ID3D11Texture2D> = None;
    // SAFETY: the sender owns the texture throughout. The staging resource
    // matches its dimensions and format, and the mapped rows respect RowPitch.
    unsafe {
        device
            .OpenSharedResource(HANDLE(handle as usize as *mut _), &mut shared)
            .unwrap();
        let shared = shared.unwrap();
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        shared.GetDesc(&mut desc);
        assert_eq!(
            (desc.Width, desc.Height, desc.Format),
            (258, 256, DXGI_FORMAT_R8G8B8A8_UNORM)
        );
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        desc.BindFlags = 0;
        desc.MiscFlags = 0;
        let mut staging = None;
        device
            .CreateTexture2D(&desc, None, Some(&mut staging))
            .unwrap();
        let staging = staging.unwrap();
        context.CopyResource(&staging, &shared);
        let mut data = D3D11_MAPPED_SUBRESOURCE::default();
        context
            .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut data))
            .unwrap();
        for (y, expected) in pixels.as_chunks::<{ 258 * 4 }>().0.iter().enumerate() {
            let row = data.pData.cast::<u8>().add(y * data.RowPitch as usize);
            assert_eq!(std::slice::from_raw_parts(row, expected.len()), expected);
        }
        context.Unmap(&staging, 0);
    }
    drop(guard);
    drop(sender);
    // Closing the last sender handle must release the original name.
    Sender::open(258, 256, 30, &name).unwrap();
}
