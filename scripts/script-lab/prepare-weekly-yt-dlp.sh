#!/bin/sh
set -eu

venv="$HOME/.local/share/script-lab/weekly-yt-dlp"
python="$venv/bin/python"
version=2026.12.13.232732.dev0
curl_version=0.17.2b1

if [ ! -x "$python" ]; then
    /usr/bin/python3 -m venv "$venv"
fi

if ! "$python" -c 'from importlib.metadata import version; import sys; sys.exit(not (version("yt-dlp") == sys.argv[1] and version("curl-cffi") == sys.argv[2]))' "$version" "$curl_version" 2>/dev/null; then
    "$python" -m pip install --disable-pip-version-check --timeout 15 --retries 1 \
        "yt-dlp[default,curl-cffi]==$version" "curl-cffi==$curl_version"
fi
