# Open Book

If you were asked to answer notes, test a trading idea or work through what is waiting: read `study_review/AGENTS.md` and follow it. Studies go in `studies/<study_id>/`.

If you were asked to change the program itself: it is plain Python (`study_review/`) with plain JavaScript (`study_review/static/`), no build step. Run `python -m pytest` after a change. `data/` holds the owner's notes and keys: never read `data/config.json`, never commit `data/`.
