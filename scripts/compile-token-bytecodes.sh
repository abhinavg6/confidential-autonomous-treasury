#!/bin/bash
# Recompile the confidential stablecoin (bu_token + contra bundled as
# unpublished) into browser-publishable bytecodes against the CURRENT devnet
# framework, and write them to public/treasury_token_bytecodes.json.
#
# WHY: prebuilt bytecodes are pinned to a Sui framework rev. Devnet resets ~weekly;
# once it advances past that rev, publishing the stale bytecodes fails in-browser
# with `VMVerificationOrDeserializationError`. Re-run this when that happens.
#
# This version is VERBOSE and SAFE: it shows the compiler output, builds to a
# temp file, validates it, and only replaces the real file on success.
#
# Prereq: the `sui` CLI on PATH (ideally the current devnet release). Network access.
#
# Pick the framework the bytecode links against. Default tracks devnet; override:
#   FRAMEWORK_REV=<exact-rev> pnpm compile:token

FRAMEWORK_REV="${FRAMEWORK_REV:-d034d564f84b901efe507ff8f6e4b5c8c0cb53bd}"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(dirname "$SCRIPT_DIR")"                 # helm/
REPO_ROOT="$(cd "$APP_DIR/../confidential-transfers" && pwd)"
CONTRA_TOML="$REPO_ROOT/move/Move.toml"
BU_TOKEN_DIR="$REPO_ROOT/utils/move/test_token"
BU_TOKEN_TOML="$BU_TOKEN_DIR/Move.toml"
OUTPUT="$APP_DIR/public/treasury_token_bytecodes.json"
TMP="$(mktemp)"

echo "── compile-token-bytecodes ─────────────────────────────"
echo "sui:            $(command -v sui || echo 'NOT FOUND')"
sui --version 2>/dev/null || { echo "ERROR: sui CLI not on PATH"; exit 1; }
echo "framework rev:  $FRAMEWORK_REV"
echo "contra Move:    $CONTRA_TOML"
echo "bu_token Move:  $BU_TOKEN_DIR"
echo "output:         $OUTPUT"
echo "current output md5: $(md5 -q "$OUTPUT" 2>/dev/null || md5sum "$OUTPUT" 2>/dev/null | awk '{print $1}')"
echo "────────────────────────────────────────────────────────"

cp "$CONTRA_TOML" "$CONTRA_TOML.bak"
cp "$BU_TOKEN_TOML" "$BU_TOKEN_TOML.bak"
restore() { mv -f "$CONTRA_TOML.bak" "$CONTRA_TOML" 2>/dev/null || true; mv -f "$BU_TOKEN_TOML.bak" "$BU_TOKEN_TOML" 2>/dev/null || true; rm -f "$TMP"; }
trap restore EXIT

cat > "$CONTRA_TOML" << TOML
[package]
name = "contra"
edition = "2024"
implicit-dependencies = false

[dependencies]
std = { git = "https://github.com/MystenLabs/sui.git", subdir = "crates/sui-framework/packages/move-stdlib", rev = "$FRAMEWORK_REV" }
sui = { git = "https://github.com/MystenLabs/sui.git", subdir = "crates/sui-framework/packages/sui-framework", rev = "$FRAMEWORK_REV" }

[environments]
fresh = "00000001"
TOML

cat > "$BU_TOKEN_TOML" << TOML
[package]
name = "bu_token"
edition = "2024"
implicit-dependencies = false

[dependencies]
contra = { local = "../../../move" }
std = { git = "https://github.com/MystenLabs/sui.git", subdir = "crates/sui-framework/packages/move-stdlib", rev = "$FRAMEWORK_REV" }
sui = { git = "https://github.com/MystenLabs/sui.git", subdir = "crates/sui-framework/packages/sui-framework", rev = "$FRAMEWORK_REV" }

[environments]
fresh = "00000001"
TOML

rm -f "$BU_TOKEN_DIR/Move.lock" "$REPO_ROOT/move/Move.lock"

echo "• building (stderr shown below)…"
# Do NOT swallow stderr — we want to see verification/compile errors.
if ! sui move build \
      --dump-bytecode-as-base64 \
      --path "$BU_TOKEN_DIR" \
      -e fresh \
      --with-unpublished-dependencies \
      --no-tree-shaking \
      > "$TMP"; then
  echo ""
  echo "✗ sui move build FAILED — see the error above. The real output file was NOT touched."
  exit 1
fi

# Validate the temp output before replacing the real file.
if ! python3 -c "import json,sys; d=json.load(open('$TMP')); assert len(d.get('modules',[]))>0; print('modules:',len(d['modules']),'deps:',len(d.get('dependencies',[])))"; then
  echo "✗ build produced no usable bytecode JSON — real output NOT touched."
  exit 1
fi

cp "$TMP" "$OUTPUT"
echo "new output md5: $(md5 -q "$OUTPUT" 2>/dev/null || md5sum "$OUTPUT" 2>/dev/null | awk '{print $1}')"
echo "✓ wrote $OUTPUT"
echo "  If the md5 is UNCHANGED from above, this framework rev == the stale one;"
echo "  the fix must come from a different rev (set FRAMEWORK_REV) or a newer sui CLI."
