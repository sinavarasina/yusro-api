#!/bin/sh
set -eu

project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project_dir"

lan_ip=${LAN_IP:-}
if [ -z "$lan_ip" ]; then
  lan_ip=$(
    ip route get 1.1.1.1 2>/dev/null |
      awk '{ for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit } }'
  )
fi

case "$lan_ip" in
  ''|*[!0-9.]*)
    echo "Unable to determine a LAN IPv4 address. Set LAN_IP explicitly." >&2
    exit 1
    ;;
esac

if ! printf '%s\n' "$lan_ip" | awk -F. '
  NF != 4 { exit 1 }
  {
    for (i = 1; i <= 4; i++) {
      if ($i !~ /^[0-9]+$/ || $i > 255) {
        exit 1
      }
    }
  }
'; then
  echo "LAN_IP must be an IPv4 address: $lan_ip" >&2
  exit 1
fi

override_file=.compose.lan.generated.yml
cleanup() {
  rm -f "$override_file"
}
trap cleanup EXIT HUP INT TERM

cat > "$override_file" <<EOF_OVERRIDE
services:
  api:
    environment:
      APP_ORIGIN: "http://$lan_ip:8787"
      S3_PUBLIC_BASE_URL: "http://$lan_ip:9000"
      S3_CLIENT_BASE_URL: "http://$lan_ip:9000"
EOF_OVERRIDE

printf 'YUSRO API: http://%s:8787\n' "$lan_ip"
printf 'Lesson audio: http://%s:9000\n' "$lan_ip"

container_engine=${CONTAINER_ENGINE:-${ENGINE:-podman}}
"$container_engine" compose -f compose.dev.yml -f "$override_file" up "$@"
