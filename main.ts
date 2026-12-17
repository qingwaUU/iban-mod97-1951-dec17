// Six Digits Deferred: Bulk IBAN Mod-97
//
// Reads the single file in /input, validates every line as an IBAN
// (spaces stripped, case folded, length 15..34, pattern
// [A-Z]{2}[0-9]{2}[A-Z0-9]+, rearranged mod-97 == 1) and writes one
// "CC VALID" / "CC INVALID" answer per line to /output/<id>.out.
//
// Speed notes
// -----------
// * One pass over the raw input Buffer. No per-line strings, no split,
//   no regex, no BigInt, no function call per byte or per line.
// * Bytes are classified arithmetically, which benchmarked faster
//   than a 256-entry lookup table on the practice input: a digit is
//   48..57 with value b-48; a letter of either case folds with b|32
//   into 97..122 and its IBAN value is (b&31)+9 (A/a -> 10, Z/z -> 35).
//   Everything else — punctuation, control bytes, every byte of a
//   non-ASCII UTF-8 sequence — falls through to the invalid path,
//   which is exactly right: such a byte can never be part of a valid
//   IBAN, and it can never be one of the two leading ASCII letters.
// * Deferred head: the first four characters (two letters + two check
//   digits) always expand to exactly six decimal digits, so instead of
//   feeding them last we stream only the body (positions 4..) into the
//   running remainder and finish with (body * 10^6 + head) mod 97,
//   where 10^6 mod 97 = 27. One multiply replaces re-scanning the head.
// * Batched reduction: the remainder is only reduced mod 97 once it
//   passes 1e6. That keeps every intermediate inside V8's
//   small-integer range (before a step at most 1e6, after a letter
//   step at most 1e8+35) while still running % only every few
//   characters instead of per character; a much larger threshold
//   benchmarked slower, as the remainder leaves the small-integer
//   fast path. The too-long check (31st body character) rides along
//   in the same branch, so the hot loop carries one predictable
//   comparison instead of two; a line that ends before the next
//   reduction is still length-checked at its LF.
// * Early exit: the moment a line is known invalid (first or second
//   non-space character not an ASCII letter, a non-digit in a check
//   slot, a bad byte in the body, a 31st body character) the rest of
//   the line is skipped with a bare scan for LF. Lines whose first two
//   non-space characters are not both letters answer "XX INVALID"
//   without looking at anything else.
// * Output goes into a preallocated Buffer (allocUnsafe, sized from
//   the input) with a per-line capacity check and doubling growth for
//   empty-line-heavy inputs, where 1 input byte can become 11 output
//   bytes. Each answer is copied from a constant template with one
//   typed-array set() and the two country bytes overwritten; only the
//   used slice is written.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

// --- locate and read the single graded input file -------------------
const name = readdirSync("/input")[0];
const buf = readFileSync("/input/" + name);
const n = buf.length;

// --- output buffer ---------------------------------------------------
// Typical lines shrink (a ~28-byte line answers in 9..11 bytes), so
// input length plus slack almost always suffices; the per-line check
// below grows by doubling when empty lines make output larger.
let out = Buffer.allocUnsafe(n + 1024);
// Answer templates; the two leading bytes are overwritten per line.
const TPL_VALID = new Uint8Array([88, 88, 32, 86, 65, 76, 73, 68, 10]); // "XX VALID\n"
const TPL_INVALID = new Uint8Array([88, 88, 32, 73, 78, 86, 65, 76, 73, 68, 10]); // "XX INVALID\n"
let op = 0; // write cursor into out
let i = 0; // read cursor into buf

while (i < n) {
  // Guarantee room for the longest possible answer ("XX INVALID\n").
  if (op + 11 > out.length) {
    const bigger = Buffer.allocUnsafe(out.length * 2 + 64);
    out.copy(bigger, 0, 0, op);
    out = bigger;
  }

  let cc1 = 88; // 'X', until two leading letters prove otherwise
  let cc2 = 88; // 'X'
  let valid = false;

  // One line. `break line` jumps straight to emitting the answer;
  // every path either consumes the terminating LF or reaches EOF.
  line: {
    // First non-space byte must be an ASCII letter. The b|32 fold
    // maps A-Z and a-z onto 97..122 and nothing else lands there:
    // digits fold to 80..89, punctuation and non-ASCII bytes fold
    // outside the window. b stays 32 only at EOF after spaces.
    let b = 32;
    while (i < n && b === 32) b = buf[i++];
    if ((b | 32) < 97 || (b | 32) > 122) {
      // Digit, bad byte, LF (empty/spaces-only line) or EOF.
      // Unless the LF is already consumed, skip the rest of the line.
      if (b !== 10) {
        while (i < n && buf[i] !== 10) i++;
        if (i < n) i++; // consume LF
      }
      break line; // XX INVALID
    }
    const v1 = (b & 31) + 9; // IBAN letter value, A/a=10 .. Z/z=35
    cc1 = v1 + 55; // value back to uppercase ASCII

    // Second non-space byte must also be an ASCII letter,
    // otherwise the answer is XX INVALID no matter what follows.
    b = 32;
    while (i < n && b === 32) b = buf[i++];
    if ((b | 32) < 97 || (b | 32) > 122) {
      cc1 = 88;
      cc2 = 88;
      if (b !== 10) {
        while (i < n && buf[i] !== 10) i++;
        if (i < n) i++;
      }
      break line; // XX INVALID
    }
    const v2 = (b & 31) + 9;
    cc2 = v2 + 55;

    // Two check digits. A letter (or anything non-digit) here makes
    // the line invalid but keeps the country code.
    b = 32;
    while (i < n && b === 32) b = buf[i++];
    if (b < 48 || b > 57) {
      if (b !== 10) {
        while (i < n && buf[i] !== 10) i++;
        if (i < n) i++;
      }
      break line; // CC INVALID
    }
    const d1 = b - 48;

    b = 32;
    while (i < n && b === 32) b = buf[i++];
    if (b < 48 || b > 57) {
      if (b !== 10) {
        while (i < n && buf[i] !== 10) i++;
        if (i < n) i++;
      }
      break line; // CC INVALID
    }

    // The deferred head: two letters (two decimal digits each) and
    // the two check digits form a six-digit number, e.g. GB82 ->
    // 161182. It is folded in once, after the body is streamed.
    const head = ((v1 * 100 + v2) * 10 + d1) * 10 + (b - 48);

    // Body: positions 4.. of the stripped line. Valid total length
    // 15..34 means 11..30 body characters; a 31st settles it.
    let r = 0; // running remainder, reduced only past 1e6
    let body = 0;
    while (i < n) {
      b = buf[i++];
      if (b >= 48 && b <= 57) {
        r = r * 10 + b - 48; // digit: one decimal digit
        body++;
      } else if ((b | 32) >= 97 && (b | 32) <= 122) {
        r = r * 100 + (b & 31) + 9; // letter: two decimal digits
        body++;
      } else if (b === 32) {
        continue; // space anywhere is simply stripped
      } else if (b === 10) {
        // End of line: length window plus the deferred-head finish.
        valid = body >= 11 && body <= 30 && (r * 27 + head) % 97 === 1;
        break line;
      } else {
        // Bad byte inside the body: invalid, skip to LF.
        while (i < n && buf[i] !== 10) i++;
        if (i < n) i++;
        break line; // CC INVALID
      }
      if (r > 1000000) {
        // Batched reduction (see header). The too-long check rides
        // along here: it fires within a few characters of the 31st
        // body character on any line whose remainder keeps growing,
        // and the LF length check covers every other case.
        r %= 97;
        if (body > 30) {
          while (i < n && buf[i] !== 10) i++;
          if (i < n) i++;
          break line; // CC INVALID
        }
      }
    }
    // EOF without a final LF (outside the stated format, but cheap
    // to answer the same way as an LF-terminated line).
    valid = body >= 11 && body <= 30 && (r * 27 + head) % 97 === 1;
  }

  // Emit the answer: one template copy, then the country bytes.
  if (valid) {
    out.set(TPL_VALID, op);
    out[op] = cc1;
    out[op + 1] = cc2;
    op += 9;
  } else {
    out.set(TPL_INVALID, op);
    out[op] = cc1;
    out[op + 1] = cc2;
    op += 11;
  }
}

// --- write the answer file -------------------------------------------
const id = name.endsWith(".in") ? name.slice(0, -3) : name;
const outPath = "/output/" + id + ".out";
try {
  writeFileSync(outPath, out.subarray(0, op));
} catch {
  // /output may not exist yet; creating it is off the happy path.
  mkdirSync("/output", { recursive: true });
  writeFileSync(outPath, out.subarray(0, op));
}
