.PHONY: setup server web test e2e e2e-recognize train check-data

# First-time setup: Python and Node dependencies plus the MediaPipe models.
setup:
	cd server && uv sync
	cd web && npm install && npm run fetch-models

# Run each one in its own terminal.
server:
	cd server && uv run uvicorn app.main:app --port 8000

web:
	cd web && npm run dev

test:
	cd server && uv run pytest -q
	cd web && npm run typecheck && npm test

e2e:
	cd web && npm run e2e

# Lane A: record with the simulated signer, train, recognise live in the conversation page.
e2e-recognize:
	cd web && node e2e/recognize.mjs

# Lane A: dataset report only (counts, takes to review). Then train and evaluate into assets/model/.
check-data:
	uv run --project server python ml/train.py --check

train:
	uv run --project server python ml/train.py
