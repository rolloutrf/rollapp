import { BrowserRouter, useLocation, useNavigate } from "react-router-dom";
import { createRoot } from "react-dom/client";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { SessionContext } from "@/modules/auth/session.jsx";
import { PlanningFab } from "@/modules/planning/planning-fab.jsx";
import { WishGraph } from "@/modules/wishlist/wish-graph.jsx";
import "../../src/styles.css";
import "../../src/index.css";

const user = { name: "Михаил Колосков", avatarUrl: "/store/cats/black-cool.webp", accountType: "personal", enabledPlanningSections: [] };

function Fixture() {
  const location = useLocation();
  const navigate = useNavigate();
  const graph = location.state?.wishGraph;
  const titles = location.search.includes("dense")
    ? Array.from({ length: 100 }, (_, index) => "Желание " + index)
    : ["Чайник", "Кофемолка", "Настольная лампа"];
  const extra = location.search.includes("dense") ? [] : ["places", "events", "media", "food", "transport", "property"].map((space, i) => ({
    id: space, space, status: "active", title: ["Музей", "Концерт", "Книга", "Суши", "Самокат", "Квартира"][i], listIds: [], imageUrl: "/art/gift.svg",
  }));
  const photos = ["/art/camera.svg", "/art/coffee.svg", "/art/plant.svg"];
  return <>
    <PlanningFab />
    {graph && <WishGraph owner={user} view={graph}
      lists={[{ id: "a", title: "Дом" }, { id: "b", title: "Спорт" }]}
      wishes={[...extra, ...titles.map((title, index) => ({ id: String(index), title, status: index ? "fulfilled" : "active", sale: { active: index === 2 }, imageUrl: photos[index % photos.length], listIds: ["a"] }))]}
      groups={[{ id: "g", title: "Кухня", listId: "a", wishIds: ["0", "1"] }]}
      onOpen={(wish, view) => {
        document.title = wish.id;
        navigate(location.pathname + location.search, { replace: true, state: { wishGraph: { ...graph, ...view } } });
        navigate("/detail");
      }} onClose={() => navigate(-1)} />}
  </>;
}

createRoot(document.getElementById("root")).render(<BrowserRouter>
  <SessionContext.Provider value={{ user }}><MobileFormPages><Fixture /></MobileFormPages></SessionContext.Provider>
</BrowserRouter>);
