# BidSpace MVP

Локальный прототип аукционной платформы (FastAPI + SQLite + WebSocket + React/TypeScript).

## Запуск на Windows (PowerShell)

### 1. Бэкенд
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
cat <<'EOF' > ~/Desktop/bidspace/README.md
# BidSpace MVP

Локальный прототип аукционной платформы (FastAPI + SQLite + WebSocket + React/TypeScript).

## Запуск на Windows (PowerShell)

Бэкенд:
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

Фронтенд (второе окно):
cd frontend
npm install
npm run dev

Открыть: http://localhost:5173 (API docs: http://localhost:8000/docs).

## Запуск на macOS

Бэкенд:
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --reload-exclude ".venv/*" --port 8000

Фронтенд (второе окно):
cd frontend
npm install
npm run dev
