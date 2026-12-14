#!/bin/sh
set -eu

venv="$HOME/.local/share/script-lab/weekly-yt-dlp"
python="$venv/bin/python"
version=2026.12.13.232732.dev0
curl_version=0.17.2b1

if [ ! -x "$python" ]; then
    /usr/bin/python3 -m venv "$venv"
fi

if ! "$python" - "$version" "$curl_version" 2>/dev/null <<'PY'
import sys
from importlib.metadata import version

nightly, curl = sys.argv[1:]
# The wheel may report the equivalent non-normalized "dev" suffix.
installed = version("yt-dlp")
if installed not in (nightly, nightly.removesuffix(".dev0") + "dev") or version("curl-cffi") != curl:
    sys.exit(1)
PY
then
    "$python" -m pip install --disable-pip-version-check --timeout 15 --retries 1 \
        "yt-dlp[default,curl-cffi]==$version" "curl-cffi==$curl_version"
fi
