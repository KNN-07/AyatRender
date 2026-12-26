//! Byte layouts from SpoutSenderNames.h. Preserve other applications' names as
//! bytes because they may have been stored using a different ANSI code page.

pub const SLOT: usize = 256;
pub const INFO_SIZE: usize = 280;

pub fn texture_info(handle: u32, width: u32, height: u32, format: u32) -> [u8; INFO_SIZE] {
    let mut info = [0; INFO_SIZE];
    for (field, value) in info
        .as_chunks_mut::<4>()
        .0
        .iter_mut()
        .zip([handle, width, height, format])
    {
        field.copy_from_slice(&value.to_le_bytes());
    }
    // Usage, optional host path and partner ID remain zero for GPU sharing.
    info
}

fn read_name(slot: &[u8]) -> &[u8] {
    slot.split(|&b| b == 0).next().unwrap_or_default()
}

fn write_name(slot: &mut [u8], name: &[u8]) {
    slot.fill(0);
    slot[..name.len()].copy_from_slice(name);
}

/// The caller has already acquired exclusive ownership of the per-sender map.
/// An existing directory entry for this name therefore survived a sender crash.
pub fn register(list: &mut [u8], active: &mut [u8], name: &[u8]) -> Result<(), String> {
    let mut slots = list.as_chunks_mut::<SLOT>().0.iter_mut();
    let slot = slots.find(|s| s[0] == 0 || read_name(*s) == name).ok_or(
        "Spout2 sender list is full. Close an unused sender or raise Max Senders in SpoutSettings.",
    )?;
    if slot[0] == 0 {
        write_name(slot, name);
        // Spout readers stop at the first empty slot. Later slots can be stale.
        if let Some(next) = slots.next() {
            next[0] = 0;
        }
    }
    write_name(active, name);
    Ok(())
}

pub fn unregister(list: &mut [u8], active: &mut [u8], name: &[u8]) {
    let (slots, _) = list.as_chunks_mut::<SLOT>();
    let used = slots.iter().take_while(|s| s[0] != 0).count();
    if let Some(index) = slots[..used].iter().position(|s| read_name(s) == name) {
        slots.copy_within(index + 1..used, index);
        slots[used - 1].fill(0);
    }
    if read_name(active) == name {
        active.copy_from_slice(&slots[0]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texture_record_matches_spout_shared_texture_info_on_both_pointer_sizes() {
        let info = texture_info(0x12345678, 1920, 1080, 28);
        assert_eq!(info.len(), 280);
        assert_eq!(
            &info[..16],
            &[120, 86, 52, 18, 128, 7, 0, 0, 56, 4, 0, 0, 28, 0, 0, 0]
        );
        assert!(info[16..].iter().all(|&b| b == 0));
    }

    #[test]
    fn registration_and_removal_keep_other_senders_and_user_selection() {
        let mut list = [0; 3 * SLOT];
        let mut active = [0; SLOT];
        for name in [b"A", b"B", b"C"] {
            register(&mut list, &mut active, name).unwrap();
        }
        assert!(register(&mut list, &mut active, b"D").is_err());
        unregister(&mut list, &mut active, b"B");
        assert_eq!(read_name(&list[SLOT..]), b"C");
        assert_eq!(read_name(&active), b"C");
        unregister(&mut list, &mut active, b"C");
        assert_eq!(read_name(&active), b"A");
        unregister(&mut list, &mut active, b"A");
        assert_eq!(active, [0; SLOT]);
        assert!(list.iter().all(|&n| n == 0));
    }

    #[test]
    fn reuse_stale_name_without_resurrecting_old_entries() {
        let mut list = [0; 3 * SLOT];
        let mut active = [0; SLOT];
        list[SLOT] = 42;
        register(&mut list, &mut active, b"Spout").unwrap();
        register(&mut list, &mut active, b"Spout").unwrap();
        assert_eq!(list[SLOT], 0);
        assert_eq!(read_name(&active), b"Spout");
    }
}
