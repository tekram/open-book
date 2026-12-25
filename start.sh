#!/bin/sh
# Starts Open Book. The first run installs what it needs into .venv.
cd "$(dirname "$0")" || exit 1
PY=""
for p in python3 python; do
  if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then PY="$p"; break; fi
done
if [ -z "$PY" ]; then echo "Python 3.10 or newer is needed. Get it at https://www.python.org/downloads/ and start this again."; exit 1; fi
if [ ! -f .venv/ready ] || [ requirements.txt -nt .venv/ready ]; then
  echo "Installing. This takes a minute or two the first time..."
  "$PY" -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt && touch .venv/ready || { echo "The installation did not finish. The reason is above."; exit 1; }
fi
exec .venv/bin/python -m study_review
