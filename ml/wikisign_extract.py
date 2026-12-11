"""Builds avatar clips from the recovered Wikisign LSC videos.

    uv run --project server python -I ml/wikisign_extract.py

Same as `ml/build_clips.py wikisign`; kept under this name because the plan refers to it.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_clips import main  # noqa: E402

if __name__ == "__main__":
    sys.argv.insert(1, "wikisign")
    main()
