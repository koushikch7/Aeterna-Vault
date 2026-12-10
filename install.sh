#!/usr/bin/env bash
# =============================================================================
# Aeterna Vault — One-Command Hands-Free Quick Installer
#
# Automates Node.js preflight, dependency installation, database configuration
# (PostgreSQL / Cloud SQL or MySQL 8.0+ / Oracle HeatWave MySQL), 100K+ scale
# schema & index initialization, production build, and live health verification.
#
# Examples:
#   ./install.sh                                          # Guided interactive install
#   ./install.sh --yes                                    # Hands-free using existing .env or env vars
#   MYSQL_PASSWORD="..." ./install.sh --yes \
#     --dialect=mysql --host=10.0.1.25 --port=3306 \
#     --database=aeterna_vault --user=aeterna_app         # Hands-free OCI HeatWave MySQL install
#   ./install.sh --yes --build --test                     # Full CI / production bootstrap
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

RUN_INSTALL=1
RUN_BUILD=0
RUN_TEST=0
RUN_START=0
DRY_RUN=0
SETUP_ARGS=()

print_usage() {
  cat <<'EOF'
Aeterna Vault — One-Command Hands-Free Quick Installer

Usage:
  ./install.sh [options]

Installer Options:
  -y, --yes, --non-interactive   Hands-free mode (zero prompts; reads flags, env vars, or .env)
  --dialect=postgresql|mysql     Database engine (default: existing .env or postgresql)
  --host=<host>                  Database hostname or Unix socket
  --port=<port>                  MySQL port (default: 3306)
  --database=<name>              Database name (default: aeterna_vault)
  --user=<user>                  Database application user
  --ssl-mode=<mode>              MySQL TLS mode (REQUIRED | VERIFY_CA | VERIFY_IDENTITY | DISABLED)
  --ssl-ca=<path>                Optional CA certificate PEM path
  --app-url=<url>                Public application URL (default: http://localhost:3000)
  --server-port=<port>           Express server port (default: 3000)
  --skip-install                 Skip npm install (useful if node_modules is already installed)
  --skip-schema                  Skip database schema migration
  --skip-verify                  Skip live database verification
  --build                        Build production bundle (`npm run build`)
  --test                         Run full unit test suite (`npm test`)
  --start                        Start production server after install (`NODE_ENV=production npm start`)
  --reconfigure                  Override first-time setup lock (.aeterna-setup.lock) on an existing install
  --dry-run                      Validate setup without writing .env or mutating the database
  -h, --help                     Show this help message

Security tip: Export MYSQL_PASSWORD or SQL_PASSWORD in your environment before running
`./install.sh --yes` so passwords never appear in command history.
EOF
}

for arg in "$@"; do
  case "$arg" in
    -h|--help)
      print_usage
      exit 0
      ;;
    --skip-install)
      RUN_INSTALL=0
      ;;
    --build)
      RUN_BUILD=1
      ;;
    --test)
      RUN_TEST=1
      ;;
    --start)
      RUN_START=1
      RUN_BUILD=1
      ;;
    --dry-run)
      DRY_RUN=1
      SETUP_ARGS+=("--dry-run")
      ;;
    *)
      SETUP_ARGS+=("$arg")
      ;;
  esac
done

echo ""
echo "=== Aeterna Vault — Quick Hands-Free Installer ==="
echo ""

# 1. Verify Node.js >= 20.19
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 20.19 LTS) is required. Install from https://nodejs.org/" >&2
  exit 1
fi

NODE_VER="$(node -p 'process.versions.node')"
NODE_OK="$(node -e 'const [maj, min] = process.versions.node.split(".").map(Number); console.log(maj > 20 || (maj === 20 && min >= 19) ? "1" : "0")')"
if [ "$NODE_OK" != "1" ]; then
  echo "Error: Found Node.js v${NODE_VER}, but v20.19.0 or newer is required." >&2
  exit 1
fi
echo "[1/5] Node.js v${NODE_VER} verified."

# 2. Install npm dependencies
if [ "$RUN_INSTALL" = "1" ] && [ "$DRY_RUN" = "0" ]; then
  echo "[2/5] Installing application dependencies..."
  if [ -f "package-lock.json" ]; then
    npm ci --no-audit --no-fund
  else
    npm install --no-audit --no-fund
  fi
else
  echo "[2/5] Skipping npm install."
fi

# 3. Configure environment & apply 100K+ scale schema
echo "[3/5] Running database setup & 100K+ scale schema initialization..."
node scripts/setup.mjs "${SETUP_ARGS[@]}"

# 4. Run preflight doctor (unless dry-run)
if [ "$DRY_RUN" = "0" ]; then
  echo "[4/5] Running preflight diagnostics (npm run doctor)..."
  node scripts/doctor.mjs
else
  echo "[4/5] Dry run complete — skipped live doctor check."
fi

# 5. Optional test & production build
if [ "$RUN_TEST" = "1" ]; then
  echo "[5/5] Running unit test suite..."
  npm test
fi

if [ "$RUN_BUILD" = "1" ] && [ "$DRY_RUN" = "0" ]; then
  echo "[5/5] Building production frontend bundle..."
  npm run build
fi

if [ "$RUN_START" = "1" ] && [ "$DRY_RUN" = "0" ]; then
  echo ""
  echo "Starting Aeterna Vault in production mode..."
  exec env NODE_ENV=production npm start
fi

echo ""
echo "Aeterna Vault installation complete!"
echo "  Start dev server:   npm run dev"
echo "  Production build:   npm run build && NODE_ENV=production npm start"
echo "  Health check:       npm run doctor"
echo ""
