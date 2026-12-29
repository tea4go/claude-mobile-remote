#!/usr/bin/env bash
set -euo pipefail

REPO="${REMOTE_CLI_REPO:-tea4go/claude-mobile-remote}"
VERSION="${REMOTE_CLI_VERSION:-latest}"
INSTALL_DIR="${REMOTE_CLI_INSTALL_DIR:-$HOME/.local/bin}"
BINARY_NAME="remote-cli"
FROM_SOURCE=0

for arg in "$@"; do
  case "$arg" in
    --from-source) FROM_SOURCE=1 ;;
    -h|--help)
      cat <<'EOF'
Usage: install.sh [--from-source]

Environment variables:
  REMOTE_CLI_REPO         GitHub repository (default: tea4go/claude-mobile-remote)
  REMOTE_CLI_VERSION      Release tag or "latest" (default: latest)
  REMOTE_CLI_INSTALL_DIR  Target directory (default: ~/.local/bin)
EOF
      exit 0
      ;;
  esac
done

mkdir -p "$INSTALL_DIR"

if [[ "$FROM_SOURCE" -eq 1 ]]; then
  if ! command -v go >/dev/null 2>&1; then
    echo "Error: Go toolchain not found in PATH." >&2
    exit 1
  fi
  echo "Building ${BINARY_NAME} from local source..."
  GOFLAGS=-buildvcs=false go build -o "${INSTALL_DIR}/${BINARY_NAME}" ./cmd/claude-mobile-remote
else
  OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
  ARCH="$(uname -m)"
  case "$OS" in
    darwin|linux) ;;
    *) echo "Error: Unsupported OS: $OS" >&2; exit 1 ;;
  esac
  case "$ARCH" in
    x86_64|amd64) ARCH="amd64" ;;
    arm64|aarch64) ARCH="arm64" ;;
    *) echo "Error: Unsupported architecture: $ARCH" >&2; exit 1 ;;
  esac

  ASSET="${BINARY_NAME}_${OS}_${ARCH}.tar.gz"
  if [[ "$VERSION" == "latest" ]]; then
    URL="https://github.com/${REPO}/releases/latest/download/${ASSET}"
  else
    URL="https://github.com/${REPO}/releases/download/${VERSION}/${ASSET}"
  fi

  TMPDIR_PATH="$(mktemp -d)"
  trap 'rm -rf "$TMPDIR_PATH"' EXIT

  echo "Downloading ${URL}..."
  curl -fsSL "$URL" -o "${TMPDIR_PATH}/${ASSET}"
  tar -xzf "${TMPDIR_PATH}/${ASSET}" -C "$TMPDIR_PATH"
  install -m 0755 "${TMPDIR_PATH}/${BINARY_NAME}" "${INSTALL_DIR}/${BINARY_NAME}"
fi

echo "Installed ${BINARY_NAME} to ${INSTALL_DIR}/${BINARY_NAME}"
if [[ ":$PATH:" != *":${INSTALL_DIR}:"* ]]; then
  echo ""
  echo "Note: ${INSTALL_DIR} is not in your PATH. Add this to your shell profile:"
  echo "  export PATH=\"${INSTALL_DIR}:\$PATH\""
fi

echo ""
echo "Next steps:"
echo "  ${BINARY_NAME} doctor"
echo "  ${BINARY_NAME} start          # background daemon (no auto-start on boot)"
echo "  ${BINARY_NAME} pair           # show QR code"
echo "  # Or run foreground only: ${BINARY_NAME} serve"
echo "  # Optional auto-start on boot: ${BINARY_NAME} service install"
