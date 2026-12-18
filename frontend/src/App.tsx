import React, { useEffect, useMemo, useRef, useState } from "react";

type Tab = "live" | "create" | "moderation" | "plans";
type Role = "buyer" | "seller" | "expert";

interface Lot {
  id: number;
  session_id: number;
  order_num: number;
  title: string;
  description: string;
  starting_price: number;
  current_price: number;
  min_step: number;
  status: "pending_review" | "approved" | "rejected";
  expert_comment: string;
  image_url: string;
}

interface Bid {
  id: number;
  lot_id: number;
  bidder_label: string;
  amount: number;
  created_at: string;
}

interface SubscriptionTier {
  id: number;
  name: string;
  price_monthly: number;
  commission_percent: number;
  free_shipping: number;
  perks: string;
}

const API_BASE = "http://localhost:8000";
const WS_BASE = "ws://localhost:8000";
const SESSION_ID = 1;

const STATUS_META: Record<Lot["status"], { label: string; color: string; bg: string }> = {
  approved: { label: "Одобрен", color: "#5CE1A6", bg: "#143024" },
  pending_review: { label: "На проверке", color: "#F5C451", bg: "#332A12" },
  rejected: { label: "Отклонён", color: "#FF7B7B", bg: "#361818" },
};

export default function App() {
  const [tab, setTab] = useState<Tab>("live");
  const [role, setRole] = useState<Role>("buyer");
  const [sessionTitle, setSessionTitle] = useState("BidSpace Live Session");
  const [lots, setLots] = useState<Lot[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionTier[]>([]);
  const [activeTierId, setActiveTierId] = useState<number>(2);
  const [activeLotId, setActiveLotId] = useState<number>(101);
  const [bids, setBids] = useState<Bid[]>([]);
  const [bidderLabel, setBidderLabel] = useState("VIP #108");
  const [customBid, setCustomBid] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Форма создания лота
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newPrice, setNewPrice] = useState("50000");
  const [newStep, setNewStep] = useState("2000");
  const [newImg, setNewImg] = useState("");

  // Комментарии модерации по id лота
  const [modComments, setModComments] = useState<Record<number, string>>({});
  const wsRef = useRef<WebSocket | null>(null);

  const activeLot = useMemo(
    () => lots.find((l) => l.id === activeLotId) ?? lots[0] ?? null,
    [lots, activeLotId]
  );

  const activeTier = useMemo(
    () => subscriptions.find((s) => s.id === activeTierId) ?? subscriptions[0] ?? null,
    [subscriptions, activeTierId]
  );

  async function loadInitial() {
    const [sessRes, subRes] = await Promise.all([
      fetch(`${API_BASE}/api/sessions/${SESSION_ID}`),
      fetch(`${API_BASE}/api/subscriptions`),
    ]);
    const sessData = await sessRes.json();
    const subData = await subRes.json();
    setSessionTitle(sessData.session.title);
    setLots(sessData.lots);
    setSubscriptions(subData.subscriptions || []);
    const comments: Record<number, string> = {};
    for (const l of sessData.lots as Lot[]) comments[l.id] = l.expert_comment;
    setModComments(comments);
    if (sessData.lots.length && !sessData.lots.some((l: Lot) => l.id === activeLotId)) {
      setActiveLotId(sessData.lots[0].id);
    }
  }

  async function loadBids(lotId: number) {
    const res = await fetch(`${API_BASE}/api/lots/${lotId}/bids`);
    if (!res.ok) return;
    const data = await res.json();
    setBids(data.bids);
  }

  useEffect(() => {
    loadInitial();
  }, []);

  useEffect(() => {
    if (activeLotId) loadBids(activeLotId);
  }, [activeLotId]);

  useEffect(() => {
    const ws = new WebSocket(`${WS_BASE}/ws/sessions/${SESSION_ID}`);
    wsRef.current = ws;
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === "bid_placed") {
        setLots((prev) => prev.map((lot) => (lot.id === msg.lot.id ? msg.lot : lot)));
        if (msg.bid.lot_id === activeLotId) {
          setBids((prev) => [msg.bid, ...prev]);
        }
      } else if (msg.type === "lot_created") {
        setLots((prev) => (prev.some((l) => l.id === msg.lot.id) ? prev : [...prev, msg.lot]));
        setModComments((prev) => ({ ...prev, [msg.lot.id]: msg.lot.expert_comment }));
      } else if (msg.type === "lot_updated") {
        setLots((prev) => prev.map((lot) => (lot.id === msg.lot.id ? msg.lot : lot)));
        setModComments((prev) => ({ ...prev, [msg.lot.id]: msg.lot.expert_comment }));
      }
    };
    return () => ws.close();
  }, [activeLotId]);

  function flashNotice(text: string) {
    setNotice(text);
    setTimeout(() => setNotice(null), 3000);
  }

  async function placeBid(amount: number) {
    if (!activeLot) return;
    setError(null);
    const res = await fetch(`${API_BASE}/api/lots/${activeLot.id}/bids`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bidder_label: bidderLabel, amount }),
    });
    if (!res.ok) {
      const err = await res.json();
      setError(err.detail ?? "Ошибка ставки");
    } else {
      setCustomBid("");
      flashNotice(`Ставка $${amount.toLocaleString()} принята`);
    }
  }

  async function handleCreateLot(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch(`${API_BASE}/api/lots`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: SESSION_ID,
        title: newTitle,
        description: newDesc,
        starting_price: Number(newPrice),
        min_step: Number(newStep),
        image_url: newImg || undefined,
      }),
    });
    if (!res.ok) {
      const err = await res.json();
      setError(err.detail ?? "Не удалось создать лот");
      return;
    }
    const data = await res.json();
    setNewTitle("");
    setNewDesc("");
    setNewImg("");
    setActiveLotId(data.lot.id);
    flashNotice("Лот отправлен на модерацию эксперту");
    setTab("moderation");
  }

  async function updateModeration(lotId: number, status: Lot["status"]) {
    setError(null);
    const res = await fetch(`${API_BASE}/api/lots/${lotId}/moderation`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status,
        expert_comment: modComments[lotId] ?? "",
      }),
    });
    if (!res.ok) {
      const err = await res.json();
      setError(err.detail ?? "Ошибка модерации");
      return;
    }
    flashNotice(`Статус лота #${lotId} обновлён: ${STATUS_META[status].label}`);
  }

  const nextMinBid = activeLot ? activeLot.current_price + activeLot.min_step : 0;
  const estCommission =
    activeLot && activeTier ? (activeLot.current_price * activeTier.commission_percent) / 100 : 0;

  return (
    <div style={{ minHeight: "100vh", background: "#121212", color: "#F5F3EE", padding: 24, fontFamily: "Inter, sans-serif" }}>
      <header style={{ display: "flex", flexWrap: "wrap", gap: 16, justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #2C2A25", paddingBottom: 16 }}>
        <div>
          <div style={{ color: "#D4AF37", fontWeight: 700, letterSpacing: 2, fontSize: 13 }}>BIDSPACE · FULL MVP</div>
          <h1 style={{ margin: "4px 0 0", fontSize: 22 }}>{sessionTitle}</h1>
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
            style={{ background: "#1C1B18", color: "#F5F3EE", border: "1px solid #3A362C", padding: "8px 12px", borderRadius: 8 }}
          >
            <option value="buyer">Роль: Покупатель</option>
            <option value="seller">Роль: Продавец</option>
            <option value="expert">Роль: Эксперт</option>
          </select>

          <input
            value={bidderLabel}
            onChange={(e) => setBidderLabel(e.target.value)}
            placeholder="Ваш ID участника"
            style={{ background: "#1C1B18", color: "#F5F3EE", border: "1px solid #D4AF37", padding: "8px 12px", borderRadius: 8, width: 160 }}
          />
        </div>
      </header>

      <nav style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
        {[
          { id: "live", label: "Живые торги" },
          { id: "create", label: "Создать лот" },
          { id: "moderation", label: "Модерация эксперта" },
          { id: "plans", label: "Подписки и комиссия" },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => {
              setError(null);
              setTab(item.id as Tab);
            }}
            style={{
              padding: "10px 16px",
              borderRadius: 8,
              border: tab === item.id ? "1px solid #D4AF37" : "1px solid #2E2E2E",
              background: tab === item.id ? "#D4AF37" : "#1B1B1B",
              color: tab === item.id ? "#121212" : "#F5F3EE",
              fontWeight: tab === item.id ? 700 : 500,
              cursor: "pointer",
            }}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {notice && (
        <div style={{ marginTop: 14, padding: "10px 14px", borderRadius: 8, background: "#143024", color: "#5CE1A6", border: "1px solid #225941" }}>
          {notice}
        </div>
      )}
      {error && (
        <div style={{ marginTop: 14, padding: "10px 14px", borderRadius: 8, background: "#361818", color: "#FF7B7B", border: "1px solid #632828" }}>
          {error}
        </div>
      )}

      {tab === "live" && (
        <>
          <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
            {lots.map((lot) => {
              const meta = STATUS_META[lot.status];
              return (
                <button
                  key={lot.id}
                  onClick={() => setActiveLotId(lot.id)}
                  style={{
                    padding: "10px 14px",
                    borderRadius: 8,
                    border: lot.id === activeLot?.id ? "1px solid #D4AF37" : "1px solid #333",
                    background: lot.id === activeLot?.id ? "#2A2414" : "#1A1A1A",
                    color: "#F5F3EE",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <span>Лот №{lot.order_num}: {lot.title}</span>
                  <span style={{ fontSize: 11, padding: "2px 6px", borderRadius: 6, color: meta.color, background: meta.bg }}>
                    {meta.label}
                  </span>
                </button>
              );
            })}
          </div>

          {activeLot && (
            <main style={{ display: "grid", gridTemplateColumns: "1.35fr 1fr", gap: 24, marginTop: 20 }}>
              <section style={{ background: "#181818", borderRadius: 12, padding: 16, border: "1px solid #2A2A2A" }}>
                <img src={activeLot.image_url} alt={activeLot.title} style={{ width: "100%", height: 340, objectFit: "cover", borderRadius: 8 }} />
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
                  <h2 style={{ margin: 0 }}>{activeLot.title}</h2>
                  <span style={{ fontSize: 12, padding: "4px 10px", borderRadius: 99, color: STATUS_META[activeLot.status].color, background: STATUS_META[activeLot.status].bg }}>
                    {STATUS_META[activeLot.status].label}
                  </span>
                </div>
                <p style={{ color: "#B8B4AA" }}>{activeLot.description}</p>
                <p style={{ color: "#D4AF37", fontSize: 14 }}>Экспертиза: {activeLot.expert_comment}</p>
              </section>

              <section style={{ background: "#181818", borderRadius: 12, padding: 20, border: "1px solid #2A2A2A", display: "flex", flexDirection: "column", gap: 14 }}>
                <div>
                  <div style={{ color: "#9C988E", fontSize: 13 }}>Текущая ставка</div>
                  <div style={{ fontSize: 36, fontWeight: 700, color: "#D4AF37" }}>
                    ${activeLot.current_price.toLocaleString()}
                  </div>
                  {activeTier && (
                    <div style={{ fontSize: 12, color: "#9C988E", marginTop: 4 }}>
                      Комиссия ({activeTier.name}, {activeTier.commission_percent}%): ${estCommission.toLocaleString()}
                    </div>
                  )}
                </div>

                <button
                  onClick={() => placeBid(nextMinBid)}
                  disabled={activeLot.status !== "approved"}
                  style={{
                    padding: "14px 18px",
                    background: activeLot.status === "approved" ? "#D4AF37" : "#3A3A3A",
                    color: activeLot.status === "approved" ? "#121212" : "#888",
                    fontWeight: 700,
                    border: "none",
                    borderRadius: 10,
                    cursor: activeLot.status === "approved" ? "pointer" : "not-allowed",
                    fontSize: 16,
                  }}
                >
                  {activeLot.status === "approved"
                    ? `Быстрая ставка ($${nextMinBid.toLocaleString()})`
                    : "Лот ещё не одобрен экспертом"}
                </button>

                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type="number"
                    value={customBid}
                    onChange={(e) => setCustomBid(e.target.value)}
                    placeholder={`Своя ставка от $${nextMinBid.toLocaleString()}`}
                    style={{ flex: 1, background: "#121212", color: "#F5F3EE", border: "1px solid #333", padding: "10px 12px", borderRadius: 8 }}
                  />
                  <button
                    onClick={() => placeBid(Number(customBid))}
                    disabled={activeLot.status !== "approved" || !customBid}
                    style={{ padding: "10px 14px", background: "#2A2414", color: "#D4AF37", border: "1px solid #D4AF37", borderRadius: 8, cursor: "pointer" }}
                  >
                    Поставить
                  </button>
                </div>

                <div>
                  <h3 style={{ margin: "6px 0 8px", fontSize: 15 }}>Лента ставок (WebSocket)</h3>
                  <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8, maxHeight: 240, overflowY: "auto" }}>
                    {bids.length === 0 && <li style={{ color: "#777", fontSize: 13 }}>Ставок пока нет</li>}
                    {bids.map((b) => (
                      <li key={b.id} style={{ display: "flex", justifyContent: "space-between", background: "#212121", padding: "8px 12px", borderRadius: 8 }}>
                        <span>{b.bidder_label}</span>
                        <strong>${b.amount.toLocaleString()}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            </main>
          )}
        </>
      )}

      {tab === "create" && (
        <form onSubmit={handleCreateLot} style={{ maxWidth: 620, marginTop: 24, background: "#181818", padding: 24, borderRadius: 12, border: "1px solid #2A2A2A", display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 style={{ margin: 0 }}>Добавить новый лот в сессию №42</h2>
          <p style={{ margin: 0, fontSize: 13, color: "#9C988E" }}>
            Новый лот сохраняется в SQLite и сначала получает статус «На проверке» — одобрить его можно во вкладке «Модерация эксперта».
          </p>
          <input required value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Название лота" style={{ background: "#121212", color: "#F5F3EE", border: "1px solid #333", padding: 10, borderRadius: 8 }} />
          <textarea value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Описание, документы, состояние" rows={3} style={{ background: "#121212", color: "#F5F3EE", border: "1px solid #333", padding: 10, borderRadius: 8 }} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <input required type="number" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder="Стартовая цена ($)" style={{ background: "#121212", color: "#F5F3EE", border: "1px solid #333", padding: 10, borderRadius: 8 }} />
            <input required type="number" value={newStep} onChange={(e) => setNewStep(e.target.value)} placeholder="Шаг ставки ($)" style={{ background: "#121212", color: "#F5F3EE", border: "1px solid #333", padding: 10, borderRadius: 8 }} />
          </div>
          <input value={newImg} onChange={(e) => setNewImg(e.target.value)} placeholder="URL фотографии (необязательно)" style={{ background: "#121212", color: "#F5F3EE", border: "1px solid #333", padding: 10, borderRadius: 8 }} />
          <button type="submit" style={{ padding: 12, background: "#D4AF37", color: "#121212", fontWeight: 700, border: "none", borderRadius: 8, cursor: "pointer" }}>
            Отправить лот на модерацию
          </button>
        </form>
      )}

      {tab === "moderation" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 24 }}>
          {lots.map((lot) => {
            const meta = STATUS_META[lot.status];
            return (
              <div key={lot.id} style={{ background: "#181818", padding: 18, borderRadius: 12, border: "1px solid #2A2A2A", display: "grid", gridTemplateColumns: "120px 1fr", gap: 16 }}>
                <img src={lot.image_url} alt={lot.title} style={{ width: 120, height: 90, objectFit: "cover", borderRadius: 8 }} />
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong>Лот #{lot.id}: {lot.title} (${lot.current_price.toLocaleString()})</strong>
                    <span style={{ fontSize: 12, padding: "4px 10px", borderRadius: 99, color: meta.color, background: meta.bg }}>{meta.label}</span>
                  </div>
                  <input
                    value={modComments[lot.id] ?? ""}
                    onChange={(e) => setModComments((prev) => ({ ...prev, [lot.id]: e.target.value }))}
                    placeholder="Комментарий эксперта"
                    style={{ background: "#121212", color: "#F5F3EE", border: "1px solid #333", padding: "8px 12px", borderRadius: 8 }}
                  />
                  <div style={{ display: "flex", gap: 8 }}>
                    <button onClick={() => updateModeration(lot.id, "approved")} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #225941", background: "#143024", color: "#5CE1A6", cursor: "pointer" }}>Одобрить</button>
                    <button onClick={() => updateModeration(lot.id, "pending_review")} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #594618", background: "#332A12", color: "#F5C451", cursor: "pointer" }}>На проверку</button>
                    <button onClick={() => updateModeration(lot.id, "rejected")} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #632828", background: "#361818", color: "#FF7B7B", cursor: "pointer" }}>Отклонить</button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === "plans" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 16, marginTop: 24 }}>
          {subscriptions.map((tier) => {
            const selected = tier.id === activeTierId;
            return (
              <div
                key={tier.id}
                onClick={() => setActiveTierId(tier.id)}
                style={{
                  background: selected ? "#241F13" : "#181818",
                  border: selected ? "1px solid #D4AF37" : "1px solid #2A2A2A",
                  borderRadius: 12,
                  padding: 20,
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ color: "#D4AF37", fontWeight: 700, fontSize: 18 }}>{tier.name}</div>
                <div style={{ fontSize: 28, fontWeight: 700 }}>${tier.price_monthly}/мес</div>
                <div style={{ fontSize: 14, color: "#B8B4AA" }}>Комиссия аукциона: <strong>{tier.commission_percent}%</strong></div>
                <div style={{ fontSize: 13, color: "#9C988E" }}>{tier.perks}</div>
                <div style={{ marginTop: 6, fontSize: 12, color: selected ? "#5CE1A6" : "#777" }}>
                  {selected ? "Выбран для расчёта комиссии" : "Нажмите, чтобы выбрать"}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
