import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ImageIcon } from "lucide-react";
import { CatalogWishDetailsContent } from "../../src/modules/catalog-marketplace/wish-catalog.jsx";
import { CollectionSnippetGraphic } from "@/modules/card/collection-snippet-media.jsx";
import { EditableTextBlock } from "@/modules/rich-documents/editable-text-block.jsx";
import { PhotoAvatar } from "@/components/photo-avatar";
import "../../src/styles.css";
import "../../src/index.css";

const photo = (name) => `/photo-fixture/${name}.svg`;
const item = { id: "photo", title: "Позиция для проверки фото", space: "places", imageUrl: photo("detail"), owners: [] };

function Fixture() {
  const [alternateAvatar, setAlternateAvatar] = useState(false);
  const [mount, setMount] = useState(0);
  return <>
    <div className="flex items-center gap-2">
      <PhotoAvatar data-testid="avatar" src={photo(alternateAvatar ? "missing-avatar" : "avatar")} fallback="РФ" />
      <button onClick={() => setAlternateAvatar(true)}>Сменить аватар</button>
      <button onClick={() => setMount((count) => count + 1)}>Открыть заново</button>
    </div>
    <CatalogWishDetailsContent key={mount} screen item={item} onToggleWishlist={() => {}} />
    <section className="mx-auto w-32" style={{ marginTop: 4000 }} data-testid="collection">
      <CollectionSnippetGraphic sources={[photo("missing-cover"), photo("cover")]} icon={ImageIcon} />
    </section>
    <EditableTextBlock readOnly label="Документ с фото"
      value={`<img src="${location.origin}${photo("document")}" alt="Фото документа" width="240" height="120"/>`} />
  </>;
}

createRoot(document.getElementById("root")).render(<BrowserRouter><Fixture /></BrowserRouter>);
