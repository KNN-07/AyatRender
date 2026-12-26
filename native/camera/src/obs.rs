//! Wire format consumed by the Windows OBS Virtual Camera DirectShow filter.
//! See OBS win-dshow/shared-memory-queue.{c,h}. All offsets are local so a
//! modified mapping can never redirect a write beyond the allocated region.

use super::Format;
use std::sync::atomic::{AtomicU32, Ordering};

const HEADER: usize = 96; // 80 bytes padded to 32
const PREFIX: usize = 32;
const STARTING: u32 = 1;
const READY: u32 = 2;
const STOPPING: u32 = 3;

fn offsets(format: Format) -> [usize; 3] {
    let stride = (PREFIX + format.nv12_len()).next_multiple_of(32);
    [HEADER, HEADER + stride, HEADER + 2 * stride]
}

pub(super) fn mapping_size(format: Format) -> usize {
    offsets(format)[2] + (PREFIX + format.nv12_len()).next_multiple_of(32)
}

pub(super) struct Queue {
    base: *mut u8,
    slots: [usize; 3],
    frame_len: usize,
    sequence: u32,
}

impl Queue {
    /// # Safety
    /// The caller owns a fresh, zero-filled, 32-bit-aligned mapping with at
    /// least mapping_size(format) bytes until stop(). Only readers may join.
    pub(super) unsafe fn start(base: *mut u8, format: Format) -> Self {
        let slots = offsets(format);
        let mut header = [0u8; HEADER];
        for (slot, offset) in slots.into_iter().enumerate() {
            let begin = 12 + slot * 4;
            header[begin..begin + 4].copy_from_slice(&(offset as u32).to_le_bytes());
        }
        // Queue type 0 (video), then dimensions and a 100 ns frame interval.
        header[28..32].copy_from_slice(&format.width.to_le_bytes());
        header[32..36].copy_from_slice(&format.height.to_le_bytes());
        header[40..48].copy_from_slice(&(10_000_000u64 / format.fps as u64).to_le_bytes());
        // SAFETY: The mapping contract covers the header and all three slots.
        unsafe { base.copy_from_nonoverlapping(header.as_ptr(), HEADER) };
        let queue = Self {
            base,
            slots,
            frame_len: format.nv12_len(),
            sequence: 0,
        };
        queue.store(8, STARTING);
        queue
    }

    fn store(&self, offset: usize, value: u32) {
        // SAFETY: Offsets 0, 4 and 8 are aligned words within the mapping.
        unsafe { AtomicU32::from_ptr(self.base.add(offset).cast()).store(value, Ordering::Release) }
    }

    pub(super) fn publish(&mut self, bytes: &[u8], timestamp_ns: u64) -> Result<(), String> {
        if bytes.len() != self.frame_len {
            return Err("Incorrect OBS NV12 frame size".into());
        }
        self.sequence = self.sequence.wrapping_add(1);
        self.store(0, self.sequence);
        let slot = self.slots[(self.sequence % 3) as usize];
        // SAFETY: Slots are computed from validated dimensions. The timestamp
        // lies inside the prefix, followed by exactly frame_len payload bytes.
        unsafe {
            let target = self.base.add(slot);
            target.cast::<u64>().write_unaligned(timestamp_ns.to_le());
            target
                .add(PREFIX)
                .copy_from_nonoverlapping(bytes.as_ptr(), bytes.len());
        }
        // Readers see the committed index only after the entire slot is ready.
        self.store(4, self.sequence);
        self.store(8, READY);
        Ok(())
    }

    pub(super) fn stop(&self) {
        self.store(8, STOPPING);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directshow_reader_sees_aligned_frames_and_shutdown() {
        let format = Format::new(258, 262, 24).unwrap();
        let mut memory = vec![0u32; mapping_size(format) / 4];
        // SAFETY: memory is aligned, zeroed and lives for the entire queue.
        let mut queue = unsafe { Queue::start(memory.as_mut_ptr().cast(), format) };
        assert_eq!(
            &memory[..12],
            &[0, 0, 1, 96, 101536, 202976, 0, 258, 262, 0, 416666, 0]
        );
        assert!(queue.publish(&[1], 1).is_err());
        for seq in 1..=5u32 {
            let payload = vec![seq as u8; format.nv12_len()];
            queue.publish(&payload, seq as u64 * 10).unwrap();
            assert_eq!(&memory[..3], &[seq, seq, 2]);
            let offset = memory[3 + (seq % 3) as usize] as usize;
            assert_eq!(memory[offset / 4], seq * 10);
            assert_eq!(memory[offset / 4 + 8], u32::from_le_bytes([seq as u8; 4]));
            // Last two bytes before the slot padding.
            assert_eq!(
                memory[(offset + 32 + payload.len() - 2) / 4],
                u32::from_le_bytes([seq as u8, seq as u8, 0, 0])
            );
        }
        queue.stop();
        assert_eq!(memory[2], 3);
    }
}
