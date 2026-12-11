import { useEffect, useRef, useState } from "react";

// The sandbox has an opaque origin. Send only the step and the public receipt fields,
// never the checkout URL, a pickup point, an account ID or a session credential.
export function CommerceMetrics({ checkout, step, success, recovered }) {
  const frame = useRef(null);
  const sent = useRef(new Set());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!ready || sent.current.has(step)) return;
    sent.current.add(step);
    const target = frame.current.contentWindow;
    target.postMessage({ step }, "*");
    if (!success || success.status === "refunded" || (!recovered && (checkout.purchase || success.replayed))) return;
    const key = "rollapp:alice:measured:" + success.id;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch { /* The checkout still works when storage is disabled. */ }
    target.postMessage({ step: "purchase", id: success.id, amount: checkout.total,
      products: checkout.items.map(({ offer_id, name, quantity }) => ({ id: offer_id, name, quantity })) }, "*");
  }, [ready, step, success, checkout, recovered]);
  return <iframe ref={frame} hidden title="Метрика магазина" sandbox="allow-scripts" referrerPolicy="no-referrer"
    src="/api/commerce/metrika" onLoad={() => setReady(true)} />;
}
