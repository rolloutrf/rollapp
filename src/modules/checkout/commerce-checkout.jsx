import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PageActionButton } from "@/components/page-action-button";
import { api } from "../runtime/api.js";
import { STORE_CATS, catByOffer } from "../../../shared/modules/catalog-marketplace/store-cats.js";
import { CatCheckout, restoreCatPurchase } from "./cat-checkout.jsx";

export function CommerceCheckout({ id, userId, onClose }) {
  const [checkout, setCheckout] = useState(null);
  const [error, setError] = useState("");
  const storageKey = `rollapp:alice:${userId}:${id}`;
  useEffect(() => {
    const controller = new AbortController();
    api.get(`/commerce/checkout/${encodeURIComponent(id)}`, { signal: controller.signal, accountId: userId }).then(data => {
      if (!controller.signal.aborted) setCheckout(data);
    }, failure => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [id, userId]);
  if (error) return <Alert variant="destructive"><AlertDescription>
    {error}<PageActionButton variant="outline" onClick={onClose}>В магазин</PageActionButton>
  </AlertDescription></Alert>;
  if (!checkout) return <p role="status">Проверяем корзину из Алисы…</p>;
  const cat = catByOffer(checkout.items[0].offer_id);
  const saved = restoreCatPurchase(storageKey, STORE_CATS);
  const purchase = saved?.idempotencyKey === id ? saved : { cat, idempotencyKey: id };
  return <CatCheckout purchase={purchase} commerce={checkout} storageKey={storageKey} onClose={onClose} />;
}
