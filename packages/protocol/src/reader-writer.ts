function encodeUtf8(input: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (code <= 0x7f) {
      out.push(code);
    } else if (code <= 0x7ff) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(out);
}

function decodeUtf8(bytes: Uint8Array): string {
  let result = '';
  let i = 0;
  while (i < bytes.byteLength) {
    const b0 = bytes[i++];
    if (b0 === undefined) break;
    if ((b0 & 0x80) === 0) {
      result += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      const b1 = bytes[i++];
      if (b1 === undefined || (b1 & 0xc0) !== 0x80) {
        throw new ProtocolDecodeError('INVALID_UTF8', 'Bad continuation.');
      }
      result += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      if (b1 === undefined || b2 === undefined || (b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) {
        throw new ProtocolDecodeError('INVALID_UTF8', 'Bad continuation.');
      }
      result += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      if (
        b1 === undefined ||
        b2 === undefined ||
        b3 === undefined ||
        (b1 & 0xc0) !== 0x80 ||
        (b2 & 0xc0) !== 0x80 ||
        (b3 & 0xc0) !== 0x80
      ) {
        throw new ProtocolDecodeError('INVALID_UTF8', 'Bad continuation.');
      }
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) - 0x10000;
      result += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      throw new ProtocolDecodeError('INVALID_UTF8', 'Invalid UTF-8 lead byte.');
    }
  }
  return result;
}

export class ProtocolDecodeError extends Error {
  readonly reason: string;

  constructor(reason: string, message?: string) {
    super(message ?? reason);
    this.name = 'ProtocolDecodeError';
    this.reason = reason;
  }
}

export class BinaryWriter {
  private buffer: ArrayBuffer;
  private view: DataView;
  private bytes: Uint8Array;
  private offset = 0;

  constructor(initialCapacity = 512) {
    this.buffer = new ArrayBuffer(initialCapacity);
    this.view = new DataView(this.buffer);
    this.bytes = new Uint8Array(this.buffer);
  }

  get length(): number {
    return this.offset;
  }

  reset(): void {
    this.offset = 0;
  }

  private ensureCapacity(extraBytes: number): void {
    const needed = this.offset + extraBytes;
    if (needed <= this.buffer.byteLength) {
      return;
    }
    let nextSize = this.buffer.byteLength;
    while (nextSize < needed) {
      nextSize *= 2;
    }
    const nextBuffer = new ArrayBuffer(nextSize);
    const nextBytes = new Uint8Array(nextBuffer);
    nextBytes.set(this.bytes.subarray(0, this.offset));
    this.buffer = nextBuffer;
    this.view = new DataView(nextBuffer);
    this.bytes = nextBytes;
  }

  writeUint8(value: number): void {
    this.ensureCapacity(1);
    this.view.setUint8(this.offset, value & 0xff);
    this.offset += 1;
  }

  writeInt8(value: number): void {
    this.ensureCapacity(1);
    const clamped = Math.max(-128, Math.min(127, Math.round(value)));
    this.view.setInt8(this.offset, clamped);
    this.offset += 1;
  }

  writeUint16(value: number): void {
    this.ensureCapacity(2);
    const clamped = Math.max(0, Math.min(0xffff, Math.round(value)));
    this.view.setUint16(this.offset, clamped, false);
    this.offset += 2;
  }

  writeInt16(value: number): void {
    this.ensureCapacity(2);
    const clamped = Math.max(-32768, Math.min(32767, Math.round(value)));
    this.view.setInt16(this.offset, clamped, false);
    this.offset += 2;
  }

  writeUint32(value: number): void {
    this.ensureCapacity(4);
    const clamped = Math.max(0, Math.min(0xffffffff, Math.round(value)));
    this.view.setUint32(this.offset, clamped, false);
    this.offset += 4;
  }

  writeString(value: string, maxBytes = 255): void {
    const encoded = encodeUtf8(value);
    const len = Math.min(encoded.byteLength, maxBytes, 255);
    this.ensureCapacity(1 + len);
    this.view.setUint8(this.offset, len);
    this.offset += 1;
    this.bytes.set(encoded.subarray(0, len), this.offset);
    this.offset += len;
  }

  setUint8At(index: number, value: number): void {
    this.view.setUint8(index, value & 0xff);
  }

  setUint16At(index: number, value: number): void {
    this.view.setUint16(index, value & 0xffff, false);
  }

  rawBytes(): Uint8Array {
    return this.bytes.subarray(0, this.offset);
  }

  toUint8Array(): Uint8Array {
    return this.bytes.slice(0, this.offset);
  }
}

export class BinaryReader {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  private offset = 0;

  constructor(input: Uint8Array) {
    this.bytes = input;
    this.view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  }

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.bytes.byteLength - this.offset;
  }

  private ensureAvailable(count: number): void {
    if (this.offset + count > this.bytes.byteLength) {
      throw new ProtocolDecodeError(
        'TRUNCATED_BUFFER',
        `Expected ${count} bytes at offset ${this.offset}, but only ${this.remaining} remain.`,
      );
    }
  }

  readUint8(): number {
    this.ensureAvailable(1);
    const val = this.view.getUint8(this.offset);
    this.offset += 1;
    return val;
  }

  readInt8(): number {
    this.ensureAvailable(1);
    const val = this.view.getInt8(this.offset);
    this.offset += 1;
    return val;
  }

  readUint16(): number {
    this.ensureAvailable(2);
    const val = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return val;
  }

  readInt16(): number {
    this.ensureAvailable(2);
    const val = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return val;
  }

  readUint32(): number {
    this.ensureCapacityForU32();
    const val = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return val;
  }

  private ensureCapacityForU32(): void {
    this.ensureAvailable(4);
  }

  readString(): string {
    const len = this.readUint8();
    this.ensureAvailable(len);
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return decodeUtf8(slice);
  }

  assertConsumed(): void {
    if (this.offset !== this.bytes.byteLength) {
      throw new ProtocolDecodeError(
        'TRAILING_BYTES',
        `Unexpected ${this.remaining} trailing bytes after decoding payload.`,
      );
    }
  }
}
