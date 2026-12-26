/** Expands a drop into files, walking folders and keeping each file's relative path. */
export async function dropModelFiles(data: DataTransfer): Promise<File[]> {
  // Entries must be read synchronously: the DataTransfer is emptied once the drop event returns.
  const loose = [...data.files]
  const entries = [...data.items].map(i => i.webkitGetAsEntry?.()).filter(e => !!e)
  if (!entries.some(e => e.isDirectory)) return loose
  const walk = async (entry: FileSystemEntry): Promise<File[]> => {
    if (entry.isFile) {
      const file = await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))
      Object.defineProperty(file, 'webkitRelativePath', { value: entry.fullPath.replace(/^\//, '') })
      return [file]
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const found: File[] = []
    // readEntries returns batches of at most 100, then an empty one.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))
      if (!batch.length) return found
      for (const child of batch) found.push(...await walk(child))
    }
  }
  return (await Promise.all(entries.map(walk))).flat()
}
