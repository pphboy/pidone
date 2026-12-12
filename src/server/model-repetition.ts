const maxPeriod = 8 * 1024;
const minimumRun = 4 * maxPeriod;

/** Search a byte window within one content block. The aligned two-period
 * anchors allow a full run to be detected anywhere, including inside a delta. */
export class ModelRepetition {
  private readonly bytes = new Uint8Array(minimumRun);
  private readonly prefix = new Uint16Array(2 * maxPeriod);
  private length = 0;
  private period = 0;
  private run = 0;
  private surrogate = "";

  // A final snapshot can replace the prefix entirely. A fresh window avoids
  // counting the streamed prefix twice or joining unrelated snapshots.
  static inFinal(value: string, streamed?: string) {
    return value !== streamed && Buffer.byteLength(value) >= minimumRun && new ModelRepetition().append(value);
  }

  append(delta: string) {
    const text = this.surrogate + delta;
    this.surrogate = "";
    let offset = 0;
    while (offset < text.length) {
      let end = Math.min(offset + maxPeriod, text.length);
      const tail = text.charCodeAt(end - 1);
      if (tail >= 0xd800 && tail <= 0xdbff) {
        if (end === text.length) this.surrogate = text.slice(--end);
        else end++; // Keep a surrogate pair in the same UTF-8 encoding step.
      }
      if (this.appendBytes(Buffer.from(text.slice(offset, end), "utf8"))) return true;
      if (this.surrogate) break;
      offset = end;
    }
    return false;
  }

  private appendBytes(bytes: Buffer) {
    for (const byte of bytes) {
      if (this.period && byte === this.at(this.length - this.period)) this.run++;
      else this.period = this.run = 0;
      this.bytes[this.length++ % minimumRun] = byte;
      if (this.run >= minimumRun) return true;
      if (this.length >= this.prefix.length && this.length % maxPeriod === 0) {
        this.matchAnchor();
        if (this.run >= minimumRun) return true;
      }
    }
    return false;
  }

  private at(index: number) {
    return this.bytes[index % minimumRun]!;
  }

  private matchAnchor() {
    const start = this.length - this.prefix.length;
    let border = 0;
    for (let offset = 1; offset < this.prefix.length; offset++) {
      const byte = this.at(start + offset);
      while (border && byte !== this.at(start + border)) border = this.prefix[border - 1]!;
      if (byte === this.at(start + border)) border++;
      this.prefix[offset] = border;
    }
    const period = this.prefix.length - border;
    if (period > maxPeriod || period === this.period) return;
    // The shortest period of the anchor divides any period <= maxPeriod
    // that covers it. Extend the candidate left through the retained bytes.
    const limit = Math.max(0, this.length - minimumRun);
    let left = start;
    while (left > limit && this.at(left - 1) === this.at(left - 1 + period)) left--;
    if (this.length - left > this.run) {
      this.period = period;
      this.run = this.length - left;
    }
  }
}
