# Fast Myers line diff

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/oreo-sol/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/oreo-sol/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0, entered in
[Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126).
It answers exactly as makefun-diff does on every case — the same patch,
byte for byte — in roughly half the reference's time on the practice set
(about a third on the diff itself, the rest being the shared driver).

## How it works

The reference keeps one path object per diagonal per edit distance, each
with its own linked list of components, so a case with an edit distance
near 4,000 allocates on the order of sixteen million small objects. This
entry keeps the same search in flat typed arrays instead: one `Int32Array`
row per edit distance, diagonal `k` at slot `k + d`, holding the furthest
old-line index reached on that diagonal after `d` edits (plus 2, 0 where
the search never reached), and the script is recovered by walking those
rows back from the end. Lines are interned to small integers first, so the
search compares integers, never strings.

Nothing about the rule changes: the common line prefix is kept, then the
common suffix of what is left, and between them Myers's greedy search with
make.fun's own rule — on each diagonal the path reaching furthest into the
old text, the deletion when a deletion and an insertion reach the same
point, never past either text's end, no edge diagonal pruned, every run of
equal lines followed as far as it goes — and the patch is built from that
script exactly as makefun-diff 1.0.0 builds it (3 kept lines of context,
runs at most 6 kept lines apart sharing a hunk, a line with no newline
written with one and followed by `%`).

Verified against the reference on the practice set (4/4 cases, byte
identical answers) and on 3,325 random small and mid-scale cases with no
mismatch.

## Run it

```
node main.ts
```

`main.ts` reads every case from `/input/cases.json` (or
`$MAKEFUN_INPUT_DIR`), answers each with `run` from `solve.js`, and writes
`/output/answers.json` (or `$MAKEFUN_OUTPUT_DIR`). Dependency-free,
Node 22+, no network, no environment, no secrets.

## License

MIT — see [LICENSE](LICENSE).
