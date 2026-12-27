#!/bin/zsh
cd -- "${0:A:h}" || exit 1
if [[ -x .venv/bin/python ]]; then
  python="$PWD/.venv/bin/python"
elif [[ -x "$HOME/miniconda3/envs/torch-mps/bin/python" ]]; then
  python="$HOME/miniconda3/envs/torch-mps/bin/python"
else
  python=python3
fi
exec "$python" -I -B server.py
