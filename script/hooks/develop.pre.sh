# shellcheck shell=bash
# The card bundle is not committed; build it once so the development instance can serve it.
if [[ ! -f custom_components/mos/www/mos-card.js ]]; then
    log_info "Building the MOS NAS Card (frontend/)"
    (cd frontend && { [[ -d node_modules ]] || npm ci --silent; } && npm run --silent rollup)
fi
