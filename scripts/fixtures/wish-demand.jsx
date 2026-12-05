import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useSearchParams } from "react-router-dom";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { PageActionButton } from "@/components/page-action-button";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import { WishPurchaseNeed } from "@/modules/wishlist/wish-purchase-need.jsx";
import { WishlistBusinessManager } from "@/modules/wishlist/wishlist-business.jsx";
import "../../src/styles.css";
import "../../src/index.css";

const seller = { id: "seller", account_type: "business", business_category: "seller" };
const plan = {
  id: "need-fixture", title: "Кофе для фильтра", revision: "fixture-revision",
  dueOn: "2026-12-10", purchaseBudget: { currency: "RUB", minor: 250000 },
  need: { criteria: "Две пачки по 250 г", neededBy: "2026-12-20", country: "RU", variantIds: [],
    demand: { quantity: 2, intervalDays: 14, category: "coffee", consent: null } },
};
function Fixture() {
  useVisualViewport();
  const [params] = useSearchParams();
  const [open, setOpen] = useState(false);
  return <MobileFormPages>
    <main className="app-page page-stack rollapp-body">
      {params.has("seller") ? <WishlistBusinessManager user={seller} space="products" /> : <>
        <PageActionButton onClick={() => setOpen(true)}>Настроить потребность</PageActionButton>
        {open && <WishPurchaseNeed plan={plan} wishes={[]} onSaved={() => {}} onClose={() => setOpen(false)} />}
      </>}
    </main>
  </MobileFormPages>;
}

createRoot(document.getElementById("root")).render(<BrowserRouter><Fixture /></BrowserRouter>);
