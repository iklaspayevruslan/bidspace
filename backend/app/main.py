from datetime import datetime, timezone
from pathlib import Path
import sqlite3
from typing import Dict, List, Optional

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DB_PATH = Path(__file__).resolve().parent.parent / "bidspace.db"

app = FastAPI(title="BidSpace API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class BidCreate(BaseModel):
    bidder_label: str = Field(..., min_length=2, max_length=64)
    amount: float = Field(..., gt=0)


class LotCreate(BaseModel):
    session_id: int = 1
    title: str = Field(..., min_length=3, max_length=120)
    description: str = ""
    starting_price: float = Field(..., gt=0)
    min_step: float = Field(default=1000.0, gt=0)
    image_url: Optional[str] = None


class LotStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(pending_review|approved|rejected)$")
    expert_comment: str = ""


class ConnectionManager:
    def __init__(self) -> None:
        self.active_connections: Dict[int, List[WebSocket]] = {}

    async def connect(self, session_id: int, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.setdefault(session_id, []).append(websocket)

    def disconnect(self, session_id: int, websocket: WebSocket) -> None:
        conns = self.active_connections.get(session_id, [])
        if websocket in conns:
            conns.remove(websocket)

    async def broadcast(self, session_id: int, payload: dict) -> None:
        for ws in list(self.active_connections.get(session_id, [])):
            try:
                await ws.send_json(payload)
            except Exception:
                self.disconnect(session_id, ws)


manager = ConnectionManager()


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS subscriptions (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                price_monthly REAL NOT NULL,
                commission_percent REAL NOT NULL,
                free_shipping INTEGER NOT NULL DEFAULT 0,
                perks TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS auction_sessions (
                id INTEGER PRIMARY KEY,
                title TEXT NOT NULL,
                start_time TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active'
            );
            CREATE TABLE IF NOT EXISTS lots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL,
                order_num INTEGER NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                starting_price REAL NOT NULL,
                current_price REAL NOT NULL,
                min_step REAL NOT NULL DEFAULT 2000.0,
                status TEXT NOT NULL DEFAULT 'approved',
                expert_comment TEXT NOT NULL DEFAULT '',
                image_url TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS bids (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                lot_id INTEGER NOT NULL,
                bidder_label TEXT NOT NULL,
                amount REAL NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )

        if conn.execute("SELECT COUNT(*) AS c FROM subscriptions").fetchone()["c"] == 0:
            conn.executemany(
                """
                INSERT INTO subscriptions (id, name, price_monthly, commission_percent, free_shipping, perks)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                [
                    (1, "Standard", 0, 5.0, 0, "Доступ к открытым сессиям и базовой истории ставок"),
                    (2, "Gold", 49, 2.5, 0, "Сниженная комиссия, приоритетный показ лотов и уведомления"),
                    (3, "Black", 149, 1.0, 1, "Минимальная комиссия, бесплатная доставка и личный эксперт"),
                ],
            )

        if conn.execute("SELECT COUNT(*) AS c FROM auction_sessions").fetchone()["c"] == 0:
            conn.execute(
                "INSERT INTO auction_sessions (id, title, start_time, status) VALUES (?, ?, ?, ?)",
                (1, "Сессия №42: Редкие часы и коллекционные активы", "2026-12-20T19:00:00Z", "active"),
            )

        if conn.execute("SELECT COUNT(*) AS c FROM lots").fetchone()["c"] == 0:
            conn.executemany(
                """
                INSERT INTO lots (
                    id, session_id, order_num, title, description,
                    starting_price, current_price, min_step, status, expert_comment, image_url
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        101,
                        1,
                        1,
                        "Patek Philippe Grand Complications",
                        "Верифицированный хронограф, полный комплект документов и коробка.",
                        100000.0,
                        120000.0,
                        2000.0,
                        "approved",
                        "Подлинность подтверждена экспертом №7.",
                        "https://images.unsplash.com/photo-1523170335258-f5ed11844a49?w=1200",
                    ),
                    (
                        102,
                        1,
                        2,
                        "Арабский скакун — линия Endurance",
                        "Племенной паспорт, родословная и свежий ветеринарный сертификат.",
                        75000.0,
                        75000.0,
                        2500.0,
                        "approved",
                        "Проверен комиссией и допущен к торгам.",
                        "https://images.unsplash.com/photo-1553284965-8300e5436a0a?w=1200",
                    ),
                ],
            )
            conn.execute(
                "INSERT INTO bids (lot_id, bidder_label, amount, created_at) VALUES (?, ?, ?, ?)",
                (101, "Collector #402", 120000.0, datetime.now(timezone.utc).isoformat()),
            )


@app.on_event("startup")
def on_startup() -> None:
    init_db()


@app.get("/api/subscriptions")
def get_subscriptions():
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM subscriptions ORDER BY id ASC").fetchall()
    return {"subscriptions": [dict(r) for r in rows]}


@app.get("/api/sessions/{session_id}")
def get_session(session_id: int):
    with get_conn() as conn:
        session = conn.execute(
            "SELECT * FROM auction_sessions WHERE id = ?", (session_id,)
        ).fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="Session not found")
        lots = conn.execute(
            "SELECT * FROM lots WHERE session_id = ? ORDER BY order_num ASC", (session_id,)
        ).fetchall()
    return {"session": dict(session), "lots": [dict(r) for r in lots]}


@app.post("/api/lots")
async def create_lot(payload: LotCreate):
    default_img = "https://images.unsplash.com/photo-1547996160-81dfa63595aa?w=1200"
    with get_conn() as conn:
        max_order = conn.execute(
            "SELECT COALESCE(MAX(order_num), 0) AS m FROM lots WHERE session_id = ?",
            (payload.session_id,),
        ).fetchone()["m"]
        cur = conn.execute(
            """
            INSERT INTO lots (
                session_id, order_num, title, description,
                starting_price, current_price, min_step, status, expert_comment, image_url
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_review', 'Ожидает проверки экспертом.', ?)
            """,
            (
                payload.session_id,
                int(max_order) + 1,
                payload.title.strip(),
                payload.description.strip(),
                payload.starting_price,
                payload.starting_price,
                payload.min_step,
                (payload.image_url or "").strip() or default_img,
            ),
        )
        new_lot = dict(conn.execute("SELECT * FROM lots WHERE id = ?", (cur.lastrowid,)).fetchone())

    await manager.broadcast(payload.session_id, {"type": "lot_created", "lot": new_lot})
    return {"lot": new_lot}


@app.get("/api/lots/{lot_id}/bids")
def get_bids(lot_id: int):
    with get_conn() as conn:
        lot = conn.execute("SELECT * FROM lots WHERE id = ?", (lot_id,)).fetchone()
        if not lot:
            raise HTTPException(status_code=404, detail="Lot not found")
        bids = conn.execute(
            "SELECT * FROM bids WHERE lot_id = ? ORDER BY id DESC", (lot_id,)
        ).fetchall()
    return {"lot": dict(lot), "bids": [dict(r) for r in bids]}


@app.post("/api/lots/{lot_id}/bids")
async def create_bid(lot_id: int, bid: BidCreate):
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        lot = conn.execute("SELECT * FROM lots WHERE id = ?", (lot_id,)).fetchone()
        if not lot:
            raise HTTPException(status_code=404, detail="Lot not found")
        if lot["status"] != "approved":
            raise HTTPException(status_code=400, detail="Ставки доступны только для одобренных лотов")
        min_required = float(lot["current_price"]) + float(lot["min_step"])
        if bid.amount < min_required:
            raise HTTPException(status_code=400, detail=f"Ставка должна быть не меньше {min_required}")
        conn.execute("UPDATE lots SET current_price = ? WHERE id = ?", (bid.amount, lot_id))
        cur = conn.execute(
            "INSERT INTO bids (lot_id, bidder_label, amount, created_at) VALUES (?, ?, ?, ?)",
            (lot_id, bid.bidder_label, bid.amount, now_iso),
        )
        bid_id = cur.lastrowid
        updated_lot = dict(conn.execute("SELECT * FROM lots WHERE id = ?", (lot_id,)).fetchone())

    entry = {
        "id": bid_id,
        "lot_id": lot_id,
        "bidder_label": bid.bidder_label,
        "amount": bid.amount,
        "created_at": now_iso,
    }
    await manager.broadcast(
        int(updated_lot["session_id"]),
        {"type": "bid_placed", "lot": updated_lot, "bid": entry},
    )
    return {"lot": updated_lot, "bid": entry}


@app.patch("/api/lots/{lot_id}/moderation")
async def moderate_lot(lot_id: int, update: LotStatusUpdate):
    with get_conn() as conn:
        lot = conn.execute("SELECT * FROM lots WHERE id = ?", (lot_id,)).fetchone()
        if not lot:
            raise HTTPException(status_code=404, detail="Lot not found")
        conn.execute(
            "UPDATE lots SET status = ?, expert_comment = ? WHERE id = ?",
            (update.status, update.expert_comment, lot_id),
        )
        updated = dict(conn.execute("SELECT * FROM lots WHERE id = ?", (lot_id,)).fetchone())

    await manager.broadcast(
        int(updated["session_id"]),
        {"type": "lot_updated", "lot": updated},
    )
    return updated


@app.websocket("/ws/sessions/{session_id}")
async def session_ws(session_id: int, websocket: WebSocket):
    await manager.connect(session_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(session_id, websocket)
