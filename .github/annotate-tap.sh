#!/usr/bin/env bash
# Turn failing tests in node:test TAP output into GitHub annotations: one per failure, with the
# test's name and its error line. Used by .github/workflows/ci.yml after a failed test step.
log="$1"
awk '
  /^ *not ok / { name = $0; sub(/^ *not ok [0-9]+ - /, "", name); next }
  name != "" && /^ *error:/ { err = $0; sub(/^ *error: */, "", err); printf "::error title=Test failed: %s::%s\n", substr(name, 1, 120), substr(err, 1, 600); name = "" }
' "$log" | head -n 20
grep -E '^# (pass|fail)' "$log" | tail -n 2
