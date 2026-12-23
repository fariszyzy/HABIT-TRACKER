import type { AnkiDb } from './ankiDb';
import { batchName, eventManifest, requiredMedia } from './ankiDrive';

const encoder = new TextEncoder();
const zipMax = 0xffffffff;

function crc32(data: Uint8Array) {
  let crc = -1;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

export async function storedZip(files: ReadonlyMap<string, Blob>) {
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  let position = 0;
  let centralSize = 0;
  if (files.size >= 0xffff) throw new Error('ملفات كثيرة جداً للتصدير.');
  for (const [path, file] of files) {
    const name = encoder.encode(path);
    if (name.byteLength >= 0xffff || file.size >= zipMax || position + file.size + name.length + 30 >= zipMax) {
      throw new Error('التصدير أكبر من حد ZIP.');
    }
    const data = await file.arrayBuffer();
    const crc = crc32(new Uint8Array(data));
    const local = new DataView(new ArrayBuffer(30));
    const directory = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    directory.setUint32(0, 0x02014b50, true);
    directory.setUint16(4, 20, true);
    local.setUint16(4, 20, true);
    directory.setUint16(6, 20, true);
    local.setUint16(6, 0x800, true);
    directory.setUint16(8, 0x800, true);
    // Minimum DOS date (1980-01-01).
    local.setUint16(12, 33, true);
    directory.setUint16(14, 33, true);
    local.setUint32(14, crc, true);
    directory.setUint32(16, crc, true);
    local.setUint32(18, file.size, true);
    local.setUint32(22, file.size, true);
    directory.setUint32(20, file.size, true);
    directory.setUint32(24, file.size, true);
    local.setUint16(26, name.length, true);
    directory.setUint16(28, name.length, true);
    directory.setUint32(42, position, true);
    parts.push(local.buffer, name, file);
    central.push(directory.buffer, name);
    position += 30 + name.length + file.size;
    centralSize += 46 + name.length;
  }
  if (position + centralSize + 22 >= zipMax) throw new Error('التصدير أكبر من حد ZIP.');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.size, true);
  end.setUint16(10, files.size, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, position, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

export async function emergencyExport(db: AnkiDb, profile: string, zip: boolean) {
  const [queue, device] = await Promise.all([db.queue(profile), db.deviceId()]);
  const files = new Map<string, Blob>();
  const batches = [];
  for (const row of queue) {
    const event = row.event;
    const localMedia = zip ? await requiredMedia(db, event) : undefined;
    const media = localMedia ?? event.media_refs.map(ref => ({
      ref, sha256: ref.sha256,
    }));
    const manifest = eventManifest(event, device, media, row.status === 'backed-up-awaiting-merge' ? row.drive?.mediaFileIds : {});
    const name = batchName(event, device);
    batches.push({ filename: name, status: row.status, batch: manifest });
    if (localMedia) {
      files.set(name, new Blob([JSON.stringify(manifest, null, 2)]));
      for (const item of localMedia) {
        files.set('media/' + item.ref.id + '/' + item.ref.name, item.file.blob);
      }
    }
  }
  const summary = new Blob([JSON.stringify({ schema_version: 1, profile_id: profile, batches }, null, 2)], {
    type: 'application/json',
  });
  if (!zip) return summary;
  files.set('pending-manifest.json', summary);
  return storedZip(files);
}

export function downloadExport(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
