// Pair-Digit IBAN Mod-97
//
// Single pass over the raw input Buffer: no per-line strings, split, regex,
// or BigInt. Spaces (0x20 only) stripped, letters case-folded; valid iff
// stripped form is 15..34 chars, matches [A-Z]{2}[0-9]{2}[A-Z0-9]+, and
// rearranged value (first four to end, A=10..Z=35) is 1 mod 97. Answers
// "CC VALID" / "CC INVALID", CC = first two non-space letters uppercased,
// or "XX" if not both ASCII letters; non-ASCII is never a letter/digit.
// Arithmetic classification, fast head + space-skipping slow path,
// deferred head fold ((r*27+head)%97; 10^6 mod 97 = 27), pair-digit
// body steps, batched reduction past 10,000,000, native indexOf skips,
// direct byte writes into a preallocated doubling buffer.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

const name = readdirSync("/input")[0];
const id = name.endsWith(".in") ? name.slice(0, -3) : name;
const buf = readFileSync("/input/" + name);
const n = buf.length;
let out = Buffer.allocUnsafe(n + 1024);
let outPos = 0;
let i = 0;

while (i < n) {
  if (outPos + 11 > out.length) {
    const grown = Buffer.allocUnsafe(out.length * 2);
    out.copy(grown, 0, 0, outPos);
    out = grown;
  }
  let cc1 = 88, cc2 = 88, valid = false; // 'X', 'X'

  line: {
    let v1, v2, d1, d2;
    // Fast head: letter, letter, digit, digit with no spaces.
    if (i + 4 <= n) {
      const b0 = buf[i], b1 = buf[i + 1], b2 = buf[i + 2], b3 = buf[i + 3];
      const f0 = b0 | 32, f1 = b1 | 32;
      if (f0 >= 97 && f0 <= 122 && f1 >= 97 && f1 <= 122 &&
          b2 >= 48 && b2 <= 57 && b3 >= 48 && b3 <= 57) {
        v1 = (b0 & 31) + 9; v2 = (b1 & 31) + 9;
        d1 = b2 - 48; d2 = b3 - 48;
        cc1 = v1 + 55; cc2 = v2 + 55;
        i += 4;
      }
    }
    // Slow head: per slot skip spaces, then letter/letter/digit/digit.
    // b stays 32 only at EOF; b = 10 is an empty/short line. Either
    // way a missing second letter means XX, a missing check digit
    // keeps CC; both are INVALID.
    if (v1 === undefined) {
      for (let k = 0; k < 4; k++) {
        let b = 32;
        while (i < n && b === 32) b = buf[i++];
        if (b === 10 || b === 32) {
          if (k < 2) cc1 = 88;
          break line;
        }
        if (k < 2) {
          const f = b | 32;
          if (f < 97 || f > 122) {
            cc1 = 88;
            const j = buf.indexOf(10, i);
            i = j < 0 ? n : j + 1;
            break line;
          }
          const v = (b & 31) + 9;
          if (k === 0) { v1 = v; cc1 = v + 55; } else { v2 = v; cc2 = v + 55; }
        } else if (b < 48 || b > 57) {
          const j = buf.indexOf(10, i);
          i = j < 0 ? n : j + 1;
          break line;
        } else if (k === 2) d1 = b - 48;
        else d2 = b - 48;
      }
    }

    const head = ((v1 * 100 + v2) * 10 + d1) * 10 + d2;
    const bodyStart = i;
    let r = 0, spaces = 0;
    while (i < n) {
      const b = buf[i++];
      if (b >= 48 && b <= 57) {
        const c = buf[i]; // undefined past EOF: comparisons fail
        if (c >= 48 && c <= 57) { r = r * 100 + (b - 48) * 10 + (c - 48); i++; }
        else r = r * 10 + b - 48;
      } else if (b === 32) {
        spaces++;
        continue;
      } else {
        const f = b | 32;
        if (f >= 97 && f <= 122) r = r * 100 + (b & 31) + 9;
        else if (b === 10) {
          const bodyLen = i - 1 - bodyStart - spaces;
          valid = bodyLen >= 11 && bodyLen <= 30 && (r * 27 + head) % 97 === 1;
          break line;
        } else {
          const j = buf.indexOf(10, i);
          i = j < 0 ? n : j + 1;
          break line;
        }
      }
      if (r > 10000000) r %= 97;
    }
    // EOF without a trailing LF: judge the partial line as-is.
    const bodyLen = i - bodyStart - spaces;
    valid = bodyLen >= 11 && bodyLen <= 30 && (r * 27 + head) % 97 === 1;
  }

  out[outPos] = cc1;
  out[outPos + 1] = cc2;
  out[outPos + 2] = 32;
  if (valid) {
    out[outPos + 3] = 86; out[outPos + 4] = 65; out[outPos + 5] = 76;
    out[outPos + 6] = 73; out[outPos + 7] = 68; out[outPos + 8] = 10;
    outPos += 9;
  } else {
    out[outPos + 3] = 73; out[outPos + 4] = 78; out[outPos + 5] = 86;
    out[outPos + 6] = 65; out[outPos + 7] = 76; out[outPos + 8] = 73;
    out[outPos + 9] = 68; out[outPos + 10] = 10;
    outPos += 11;
  }
}

try {
  writeFileSync("/output/" + id + ".out", out.subarray(0, outPos));
} catch {
  mkdirSync("/output", { recursive: true });
  writeFileSync("/output/" + id + ".out", out.subarray(0, outPos));
}
