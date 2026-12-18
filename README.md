# Pair-Digit IBAN Mod-97

[![make.fun bounty](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)
[![rank](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/qingwaUU/iban-mod97-1951-dec17/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)
[![reward](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/qingwaUU/iban-mod97-1951-dec17/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)

A bulk IBAN checksum validator built for speed: it checks roughly a
hundred thousand IBAN-shaped lines in one pass over the raw input
bytes. It reads the single file in `/input`, validates every line
(spaces stripped, case folded, stripped length 15–34, pattern
`[A-Z]{2}[0-9]{2}[A-Z0-9]+`, rearranged mod-97 equal to 1), and
writes one `CC VALID` / `CC INVALID` answer per line to
`/output/<id>.out`, where `CC` is the two leading letters — or `XX`
when the first two non-space characters are not both ASCII letters.

## How it works

- **Single pass over the raw input Buffer.** No per-line strings, no
  `split`, no regex, no `BigInt`, and no function call per byte.
  Bytes are classified arithmetically: a digit is 48–57 with value
  `b-48`; a letter of either case folds with `b|32` into 97–122 and
  its IBAN value is `(b&31)+9`. Everything else, including every
  byte of a non-ASCII UTF-8 sequence, takes the invalid path.
- **Fast head, slow fallback.** Most lines open with
  letter,letter,digit,digit and no spaces, so those four bytes are
  consumed directly. Anything else skips spaces character by
  character and applies the `XX`/`CC` rules position by position,
  with the two check-digit slots required to be digits.
- **Pair-digit step.** IBAN bodies are mostly digits, so when a
  digit is followed by another digit both are consumed in one step
  (`r = r*100 + pair`) instead of two. Letters already expand to
  two decimal digits, so they take the same `r*100` shape. This is
  the main gain over the previous version.
- **Deferred head.** The first four characters always expand to
  exactly six decimal digits, so instead of moving them to the end
  and re-scanning, only the body is streamed into the running
  remainder and the head is folded in once at the end:
  `(body * 27 + head) % 97`, because 10^6 mod 97 = 27.
- **Batched mod reduction.** The remainder is reduced mod 97 only
  after it passes 10,000,000, keeping every intermediate in V8's
  small-integer range while the `%` operator runs only every few
  characters instead of per character. Body length is derived at
  end-of-line from cursor, body start, and the space count, rather
  than counted character by character.
- **Native invalid skip.** As soon as a line is known invalid — a
  non-letter among the first two non-space characters, a non-digit
  in a check slot, or a bad byte in the body — the rest of the line
  is skipped with the native `buf.indexOf(10, i)` scan.
- **Direct output writes.** Each answer is written byte by byte
  into a preallocated `allocUnsafe` buffer sized from the input
  (9 bytes for `VALID`, 11 for `INVALID`, country bytes overwritten
  in place), with a per-line capacity check and doubling growth for
  empty-line-heavy inputs, where one input byte can become eleven
  output bytes. Only the used slice is written, in a single
  `writeFileSync`; a missing `/output` directory is created and the
  write retried.

## Running it

Requires Node 22 (type stripping runs the `.ts` file directly);
standard library only, no network.

```sh
mkdir -p /input /output
cp your-lines.in /input/
node main.ts
cat /output/your-lines.out
```

Example: the line `GB82 WEST 1234 5698 7654 32` answers `GB VALID`,
`DE89 3704 0044 0532 0130 01` answers `DE INVALID`, and `12345`
answers `XX INVALID`.

## License

MIT — see [LICENSE](LICENSE).
