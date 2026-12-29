export interface OggLoopPoints {
  loopStart: number;
  loopEnd?: number;
}

const loopPointCache = new Map<string, OggLoopPoints | null>();

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && offset + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array, offset: number, length: number): string {
  const slice = bytes.subarray(offset, Math.min(bytes.length, offset + length));
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(slice);
  }
  let out = '';
  for (let i = 0; i < slice.length; i++) {
    out += String.fromCharCode(slice[i]);
  }
  return out;
}

/**
 * Reconstruct logical Ogg packets from the first few pages of an Ogg Vorbis/Opus stream.
 */
function extractOggPackets(bytes: Uint8Array, maxPackets = 2): Uint8Array[] {
  const packets: Uint8Array[] = [];
  let offset = 0;
  let currentParts: Uint8Array[] = [];

  const flushPacket = () => {
    let total = 0;
    for (const part of currentParts) total += part.length;
    const merged = new Uint8Array(total);
    let pos = 0;
    for (const part of currentParts) {
      merged.set(part, pos);
      pos += part.length;
    }
    packets.push(merged);
    currentParts = [];
  };

  while (offset + 27 <= bytes.length && packets.length < maxPackets) {
    if (asciiAt(bytes, offset, 4) !== 'OggS') {
      break;
    }
    const pageSegments = bytes[offset + 26];
    const segTableEnd = offset + 27 + pageSegments;
    if (segTableEnd > bytes.length) {
      break;
    }

    let bodyOffset = segTableEnd;
    for (let s = 0; s < pageSegments; s++) {
      const segLen = bytes[offset + 27 + s];
      if (bodyOffset + segLen > bytes.length) {
        return packets;
      }
      if (segLen > 0) {
        currentParts.push(bytes.subarray(bodyOffset, bodyOffset + segLen));
      }
      bodyOffset += segLen;
      if (segLen < 255) {
        flushPacket();
        if (packets.length >= maxPackets) {
          return packets;
        }
      }
    }
    offset = bodyOffset;
  }

  return packets;
}

function parseCommentTags(packet: Uint8Array, headerOffset: number): Record<string, string> {
  const tags: Record<string, string> = {};
  let pos = headerOffset;
  if (pos + 4 > packet.length) return tags;
  const vendorLen = readUint32LE(packet, pos);
  pos += 4 + vendorLen;
  if (pos + 4 > packet.length) return tags;
  const userCommentCount = readUint32LE(packet, pos);
  pos += 4;
  for (let i = 0; i < userCommentCount && i < 256; i++) {
    if (pos + 4 > packet.length) break;
    const commentLen = readUint32LE(packet, pos);
    pos += 4;
    if (pos + commentLen > packet.length) break;
    const raw = decodeUtf8(packet, pos, commentLen);
    pos += commentLen;
    const eqIdx = raw.indexOf('=');
    if (eqIdx > 0) {
      const key = raw.slice(0, eqIdx).trim().toUpperCase();
      const val = raw.slice(eqIdx + 1).trim();
      tags[key] = val;
    }
  }
  return tags;
}

/**
 * Parse Vorbis/Opus `LOOPSTART` / `LOOPLENGTH` / `LOOPEND` loop points from an Ogg ArrayBuffer.
 * Pure TypeScript, zero external dependencies.
 */
export function parseOggLoopPointsFromBuffer(buffer: ArrayBuffer): OggLoopPoints | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 32 || asciiAt(bytes, 0, 4) !== 'OggS') {
    return null;
  }

  const packets = extractOggPackets(bytes, 2);
  if (packets.length < 2) {
    return null;
  }

  const pkt0 = packets[0];
  const pkt1 = packets[1];
  let sampleRate = 0;
  let tags: Record<string, string> = {};

  if (pkt0.length >= 16 && pkt0[0] === 0x01 && asciiAt(pkt0, 1, 6) === 'vorbis') {
    sampleRate = readUint32LE(pkt0, 12);
    if (pkt1.length >= 11 && pkt1[0] === 0x03 && asciiAt(pkt1, 1, 6) === 'vorbis') {
      tags = parseCommentTags(pkt1, 7);
    }
  } else if (pkt0.length >= 19 && asciiAt(pkt0, 0, 8) === 'OpusHead') {
    // Opus internal sample clock for granule/loop tags is always 48kHz
    sampleRate = 48000;
    if (pkt1.length >= 12 && asciiAt(pkt1, 0, 8) === 'OpusTags') {
      tags = parseCommentTags(pkt1, 8);
    }
  } else {
    return null;
  }

  if (sampleRate <= 0) return null;

  const startRaw = tags.LOOPSTART;
  if (startRaw === undefined) return null;
  const startSamples = Number(startRaw);
  if (!Number.isFinite(startSamples) || startSamples < 0) return null;

  const lengthSamples = tags.LOOPLENGTH !== undefined ? Number(tags.LOOPLENGTH) : NaN;
  const endSamples = tags.LOOPEND !== undefined ? Number(tags.LOOPEND) : NaN;

  const loopStart = startSamples / sampleRate;
  let loopEnd: number | undefined;
  if (Number.isFinite(lengthSamples) && lengthSamples > 0) {
    loopEnd = (startSamples + lengthSamples) / sampleRate;
  } else if (Number.isFinite(endSamples) && endSamples > startSamples) {
    loopEnd = endSamples / sampleRate;
  }

  return loopEnd !== undefined ? { loopStart, loopEnd } : { loopStart };
}

/**
 * Fetch the first 64KB of an Ogg/Opus file to extract loop points (cached per URL).
 */
export async function fetchOggLoopPoints(url: string): Promise<OggLoopPoints | null> {
  if (!url) return null;
  const lower = url.split(/[?#]/)[0].toLowerCase();
  if (!lower.endsWith('.ogg') && !lower.endsWith('.oga') && !lower.endsWith('.opus')) {
    return null;
  }
  if (loopPointCache.has(url)) {
    return loopPointCache.get(url) ?? null;
  }
  try {
    const res = await fetch(url, { headers: { Range: 'bytes=0-65535' } });
    if (!res.ok) {
      loopPointCache.set(url, null);
      return null;
    }
    const buf = await res.arrayBuffer();
    const parsed = parseOggLoopPointsFromBuffer(buf);
    loopPointCache.set(url, parsed);
    return parsed;
  } catch {
    loopPointCache.set(url, null);
    return null;
  }
}
