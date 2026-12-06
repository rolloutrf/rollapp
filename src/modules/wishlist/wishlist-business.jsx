import { PageActionButton } from "@/components/page-action-button";
import { WishDemandSeller } from "./wish-demand-seller.jsx";
import { EmptyState } from "@/modules/shell/page-feedback.jsx";
import { AddFab } from "@/components/add-fab";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Check, Pencil, X, Package } from "lucide-react";
import { toast } from "sonner";
import { durations, RecipientPurchaseNeeds } from "@/components/personal-offers";
import { fulfillmentLabel } from "@/modules/checkout/personal-offer-operation.jsx";
import { publicSpacePath } from "../../../shared/modules/profile/profile-links.js";
import { api } from "@/modules/runtime/api.js";
import { APP_WISH_LISTINGS_PATH, APP_WISH_SALES_PATH } from "@/modules/shell/app-routing.js";
import { WISHLIST_SPACES, canManageWishSales, canManageWishlistSpace } from "../../../shared/modules/wishlist/wishlist-business.js";
import { Button, buttonVariants } from "@/components/ui/button";
import { WishlistSnippet } from "@/modules/card/wishlist-snippet.jsx";
import { isVideoUrl } from "../../../shared/modules/media-import/video-links.js";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Drawer, DrawerClose, DrawerContent, DrawerHeader, DrawerTitle, DrawerDescription, DrawerFooter } from "@/components/form-surface";
import { WishlistBusinessItemEditor } from "@/modules/wishlist/wishlist-business-item-editor.jsx";

export function wishlistSpace(search) { return WISHLIST_SPACES.find(item => item.id === new URLSearchParams(search).get("tab"))?.id || "products"; }
export function wishSalesPath(space, wishId) {
 const params = new URLSearchParams({ tab: space });
 if (wishId) params.set("wish", wishId);
 return `${APP_WISH_SALES_PATH}?${params}`;
}
const labelFor = space => WISHLIST_SPACES.find(item => item.id === space)?.label;
const publicationDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });
function useBusinessData(endpoint) {
 const [version,setVersion]=useState(0);
 const [state,setState]=useState({loading:true,error:"",data:null});
 useEffect(()=>{ let current=true;setState({loading:true,error:"",data:null});
 api.get(endpoint).then(data=>{if(current)setState({loading:false,error:"",data});}).catch(error=>{if(current)setState({loading:false,error:error.message,data:null});});
 return ()=>{current=false;}; },[endpoint,version]);
 const reload=useCallback(()=>setVersion(value=>value+1),[]);
 return {...state,reload};
}
function Status({state,children}) {
 if(state.loading)return <p role="status">Загружаем…</p>;
 if(state.error)return <Alert variant="destructive"><AlertDescription>{state.error}</AlertDescription><Button onClick={state.reload}>Повторить</Button></Alert>;
 return children;
}
function ErrorMessage({message}) {return message ? <Alert variant="destructive"><AlertDescription>{message}</AlertDescription></Alert>:null;}
function BusinessItem({ item, onOpen, storefront = false }) {
 const title = item.title || "Название";
 const attribution = item.brand || (!storefront && (item.business.pageTitle || item.business.name));
 const hidden = !item.sold && !item.active && onOpen;
 return (
   <WishlistSnippet
     title={title}
     imageUrl={item.imageUrl}
     imageLoading="lazy"
     video={isVideoUrl(item.actionUrl)}
     price={item.price}
     mediaBadge={item.sold ? <Badge variant="secondary"><Check data-icon="inline-start" aria-hidden="true" /> Продано</Badge> : null}
     openButton={onOpen && {
       "aria-label": `Открыть «${title}»`,
       "aria-haspopup": "dialog",
       onClick: () => onOpen(item),
     }}
     details={(attribution || hidden) && <>
       {attribution && <span>{attribution}</span>}
       {hidden && <span>{item.publicationExpiresAt ? "Срок истёк" : "Скрыт"}</span>}
     </>}
   />
 );
}
function ItemDetails({item,space,onClose,owner,onEdit,open=true,onAfterClose,viewerId,storefront=false}) {
 const location = useLocation();
 const navigate = useNavigate();
 const [conversationId, setConversationId] = useState(null);
 const [price,setPrice]=useState(""),[hours,setHours]=useState("24");const pending=useRef(null),sendLock=useRef(false);
 const [fulfillmentTerms, setFulfillmentTerms] = useState("");
 const [needId, setNeedId] = useState("");
 const fulfillment = fulfillmentLabel(space === "products" ? "product" : undefined);
 const [buyers,setBuyers]=useState([]);const [buyerId,setBuyerId]=useState("");const [error,setError]=useState("");const [loading,setLoading]=useState(owner);const [busy,setBusy]=useState(false);
 const canOffer = owner && item.active;
 useEffect(()=>{if(!canOffer)return;let current=true;api.get(`/wishlist-business/${space}/buyers`).then(data=>{if(current)setBuyers(data.buyers);}).catch(e=>{if(current)setError(e.message);}).finally(()=>{if(current)setLoading(false);});return()=>{current=false;};},[canOffer,space]);
 const send = async () => {
   if (sendLock.current) return;
   sendLock.current = true;
   setBusy(true);
   setError("");
   const terms = {
     buyerId, priceRolls: Number(price), durationHours: Number(hours),
     fulfillmentTerms: fulfillmentTerms.trim(), ...(needId && { needId }),
   };
   const signature = JSON.stringify(terms);
   if (pending.current?.signature !== signature) {
     pending.current = { signature, payload: { ...terms, idempotencyKey: crypto.randomUUID() } };
   }
   try {
     const result = await api.post(`/wishlist-business/${space}/items/${encodeURIComponent(item.id)}/recommend`, pending.current.payload);
     toast.success(result.alreadySent ? "Это предложение уже отправлено" : "Предложение отправлено");
     onClose();
   } catch (error) {
     setError(error.message);
   } finally {
     sendLock.current = false;
     setBusy(false);
   }
 };
 const contact = async () => {
   if (sendLock.current) return;
   sendLock.current = true;
   setBusy(true);
   setError("");
   try {
     const { conversation } = await api.post("/messenger/conversations", { participantId: item.business.id });
     setConversationId(conversation.id);
   } catch (error) {
     setError(error.message);
   } finally {
     sendLock.current = false;
     setBusy(false);
   }
 };
 const afterClose = () => {
   if (conversationId) {
     onClose();
     navigate(location, { replace: true, state: { ...location.state, messengerOpen: true, messengerConversationId: conversationId } });
   } else onAfterClose?.();
 };
 return <Drawer open={open && !conversationId} onAfterClose={afterClose} onOpenChange={open=>{if(!open&&!busy)onClose();}}><DrawerContent className="rollapp-body app-drawer--form">
 <DrawerClose render={<Button type="button" variant="ghost" size="icon" className="absolute top-2 right-2 z-10" disabled={busy} />} aria-label="Закрыть"><X aria-hidden="true" /></DrawerClose>
 <DrawerHeader className="wrap-anywhere pr-16"><DrawerTitle>{item.title}</DrawerTitle><DrawerDescription>{item.brand || (storefront ? item.business.name : item.business.pageTitle)} · {labelFor(space)}</DrawerDescription></DrawerHeader>
 <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto wrap-anywhere p-6">
 {item.imageUrl&&<img src={item.imageUrl} alt={item.title} className="max-h-96 w-full object-contain"/>}
 {item.description && <p className="whitespace-pre-wrap">{item.description}</p>}{item.price&&<p>{item.price}</p>}
 {owner && item.publicationExpiresAt && <p className="text-muted-foreground">
   {item.active ? "Опубликовано до " : "Срок объявления истёк "}<time dateTime={item.publicationExpiresAt}>{publicationDate.format(new Date(item.publicationExpiresAt))}</time>
 </p>}
 <Link to={publicSpacePath(item.business,space)} onClick={onClose}>Страница продавца · {item.business.name}</Link>
 {item.actionUrl&&<a href={item.actionUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({variant:"outline"})}>Открыть у продавца</a>}
 {canOffer&&<Field><FieldLabel htmlFor="offer-buyer">Покупатель</FieldLabel>{loading?<p role="status">Загружаем покупателей…</p>:buyers.length?<Select value={buyerId||null} onValueChange={(id) => { setBuyerId(id); setNeedId(""); }} disabled={busy}><SelectTrigger id="offer-buyer" className="w-full"><SelectValue placeholder="Выберите покупателя">{selected=>buyers.find(buyer=>buyer.id===selected)?.name}</SelectValue></SelectTrigger><SelectContent alignItemWithTrigger={false}>{buyers.map(buyer=><SelectItem key={buyer.id} value={buyer.id}>{buyer.name} · @{buyer.username}</SelectItem>)}</SelectContent></Select>:<p>Пока нет покупателей, разрешивших предложения.</p>}</Field>}
 {canOffer && buyerId && <RecipientPurchaseNeeds recipientId={buyerId} selection={needId} onSelect={setNeedId} disabled={busy} />}
 {canOffer&&<>
  <Field><FieldLabel htmlFor="wishlist-offer-price">Цена в роллах</FieldLabel><Input id="wishlist-offer-price" type="number" min="1" max="1000000" step="1" value={price} disabled={busy} onChange={e=>setPrice(e.target.value)} /></Field>
  <Field><FieldLabel htmlFor="wishlist-offer-fulfillment">{fulfillment}</FieldLabel><Input id="wishlist-offer-fulfillment" value={fulfillmentTerms} maxLength={240} required disabled={busy} onChange={e=>setFulfillmentTerms(e.target.value)} placeholder="Например, в течение 3 дней после оплаты" /></Field>
  <Field><FieldLabel htmlFor="wishlist-offer-duration">Срок действия цены</FieldLabel><Select value={hours} onValueChange={setHours} disabled={busy}><SelectTrigger id="wishlist-offer-duration" className="w-full"><SelectValue>{()=>durations.find(([value])=>value===hours)?.[1]}</SelectValue></SelectTrigger><SelectContent alignItemWithTrigger={false}>{durations.map(([value,label])=><SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></Field>
 </>}
 <ErrorMessage message={error}/></div>
 <DrawerFooter>
   {item.personalSale && viewerId && viewerId !== item.business.id && <Button type="button" disabled={busy} onClick={contact}>Написать продавцу</Button>}
   {owner && <>
     {canOffer && <Button type="button" disabled={!buyerId || busy || !fulfillmentTerms.trim() || !Number.isInteger(Number(price)) || Number(price) < 1 || Number(price) > 1000000} onClick={send}>Предложить</Button>}
     <Button type="button" variant="outline" size="icon" data-control-icon aria-label={space === "products" ? "Редактировать товар" : "Редактировать позицию"} disabled={busy} onClick={() => onEdit(item)}><Pencil aria-hidden="true" /></Button>
   </>}
 </DrawerFooter>
 </DrawerContent></Drawer>;
}
export function WishlistBusinessManager({ user, space }) {
  if (!canManageWishlistSpace(user, space)) return null;
  return <SellerStorefront key={`${user.id}:${space}`} space={space} />;
}

function SellerStorefront({ space }) {
  const endpoint = `/wishlist-business/${space}/page`;
  const state = useBusinessData(endpoint);
  const [editor, setEditor] = useState(null);
  const [demandOpen, setDemandOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [pendingEdit, setPendingEdit] = useState(null);
  const [items, setItems] = useState(null);
  const isProduct = space === "products";
  const addLabel = isProduct ? "Добавить товар" : "Добавить позицию";

  useEffect(() => {
    if (!state.data) return;
    setItems(state.data.items ?? []);
  }, [state.data]);

  const saveItem = (saved) => setItems((current) => current.some((item) => item.id === saved.id)
    ? current.map((item) => item.id === saved.id ? saved : item)
    : [saved, ...current]);

  return <Status state={state}>{items && <div className="page-stack">
    <AddFab actions={[{ label: addLabel, onSelect: () => setEditor({}) }]} />
    {isProduct && <div className="page-toolbar">
      <PageActionButton type="button" variant="outline" onClick={() => setDemandOpen(true)}>Спрос и партии</PageActionButton>
    </div>}
    {demandOpen && <WishDemandSeller items={items} onClose={() => setDemandOpen(false)} />}
    {items.length ? (
      <div className="wish-grid snippet-grid catalog-wish-grid">{items.map((item) => <BusinessItem key={item.id} item={item} storefront onOpen={setSelected} />)}</div>
    ) : (
      <EmptyState icon={Package} title={isProduct ? "Добавьте первый товар" : "Добавьте первую позицию"} text="Загрузите фото, укажите название и цену." />
    )}
    {selected && (
      <ItemDetails
        key={selected.id} item={selected} space={space} owner storefront
        open={!pendingEdit} onClose={() => setSelected(null)} onEdit={setPendingEdit}
        onAfterClose={() => {
          if (!pendingEdit) return;
          setSelected(null);
          setEditor(pendingEdit);
          setPendingEdit(null);
        }}
      />
    )}
    {editor && (
      <WishlistBusinessItemEditor
        key={editor.id || "new"} item={editor} space={space} spaceLabel={labelFor(space)}
        onClose={() => setEditor(null)} onSaved={saveItem}
        renderPreview={(draft) => (
          <div className="mx-auto w-full max-w-xs" role="group" aria-label="Предпросмотр карточки">
            <BusinessItem storefront item={{ ...draft, title: draft.title.trim() }} />
          </div>
        )}
      />
    )}
  </div>}</Status>;
}
export function WishlistBusinessListing({space,business="",publicProfile=false,viewerId}) {
 const state=useBusinessData(publicProfile ? `/wishlist-business/${space}/profiles/${encodeURIComponent(business)}` : `/wishlist-business/${space}/store${business?`?business=${encodeURIComponent(business)}`:""}`);
 const [selected,setSelected]=useState(null);const [brand,setBrand]=useState("all");
 useEffect(()=>{setSelected(null);setBrand("all");},[space,business]);
 const brands=[...new Set((state.data?.items||[]).map(item=>item.brand).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"ru"));
 const items=(state.data?.items||[]).filter(item=>brand==="all"||item.brand===brand);
 return <Status state={state}><div className="page-stack">
 {brands.length>0&&<Field><FieldLabel htmlFor="seller-brands-store">Бренд</FieldLabel><Select value={brand} onValueChange={setBrand}><SelectTrigger id="seller-brands-store"><SelectValue>{selected=>selected==="all"?"Все бренды":selected}</SelectValue></SelectTrigger><SelectContent alignItemWithTrigger={false}><SelectItem value="all">Все бренды</SelectItem>{brands.map(value=><SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select></Field>}
 {!publicProfile&&state.data?.pages?.map(page=><article className="typeset typeset-rollapp" key={page.username}><h2><Link to={`${APP_WISH_LISTINGS_PATH}?tab=${space}&business=${encodeURIComponent(page.username)}`}>{page.title}</Link></h2>{page.description&&<p className="whitespace-pre-wrap">{page.description}</p>}</article>)}
 {items.length?<div className="wish-grid snippet-grid catalog-wish-grid">{items.map(item=><BusinessItem key={item.id} item={item} storefront={publicProfile} onOpen={setSelected}/>)}</div>:<EmptyState icon={Package} title={publicProfile?"Товаров пока нет":"Объявлений пока нет"} text={publicProfile?"Здесь появятся опубликованные товары этого бизнеса.":"Здесь появятся опубликованные объявления продавцов."}/>}
 {selected&&<ItemDetails key={selected.id} item={selected} space={space} onClose={()=>setSelected(null)} viewerId={viewerId} storefront={publicProfile}/>}
 </div></Status>;
}
function WishSalesManager({ user, space, wishId }) {
 const navigate = useNavigate();
 const state = useBusinessData(`/wishlist-business/${space}/sales${wishId ? `?wish=${encodeURIComponent(wishId)}` : ""}`);
 const [editor, setEditor] = useState(null);
 const [editorOpen, setEditorOpen] = useState(false);
 const [selected, setSelected] = useState(null);
 const [pendingEdit, setPendingEdit] = useState(null);
 const business = canManageWishlistSpace(user, space);
 const savedItem = useRef(null);
 const openEditor = useCallback((item) => {
   savedItem.current = null;
   setEditor(item);
   setEditorOpen(true);
 }, []);
 useEffect(() => {
   if (!state.data?.editor) return;
   if (state.data.editor.sold) {
     toast.info("Карточка уже отмечена как проданная");
     navigate(wishSalesPath(state.data.editor.space || space), { replace: true });
     return;
   }
   openEditor(state.data.editor);
 }, [state.data, openEditor, navigate, space]);
 const closeEditor = () => {
   setEditor(null);
   if (wishId) navigate(wishSalesPath(savedItem.current?.space || space), { replace: true });
   else if (savedItem.current) state.reload();
 };
 return <>
   <Status state={state}>
     <AddFab actions={[{ label: space === "products" ? "Добавить товар" : "Добавить позицию", onSelect: () => openEditor({ space, active: false }) }]} />
     {state.data?.items.length ? (
       <div className="wish-grid snippet-grid catalog-wish-grid">
         {state.data.items.map(item => <BusinessItem key={item.id} item={item} onOpen={item.sold ? undefined : business ? setSelected : openEditor} />)}
       </div>
     ) : <EmptyState icon={Package} title="Объявлений пока нет" text="Добавьте объявление здесь или выставьте на продажу исполненное желание." />}
   </Status>
   {selected && <ItemDetails
     key={selected.id} item={selected} space={space} owner
     open={!pendingEdit} onClose={() => setSelected(null)} onEdit={setPendingEdit}
     onAfterClose={() => {
       if (!pendingEdit) return;
       setSelected(null);
       openEditor(pendingEdit);
       setPendingEdit(null);
     }}
   />}
   {editor && <WishlistBusinessItemEditor
     key={editor.id || wishId || "new"} item={editor} space={editor.space} spaceLabel={labelFor(editor.space)}
     sale={{ wishId, business }} open={editorOpen}
     onClose={() => setEditorOpen(false)} onAfterClose={closeEditor}
     onSaved={(item) => { savedItem.current = item; }}
     onSold={(item) => { savedItem.current = item; }}
     renderPreview={(draft) => (
       <div className="mx-auto w-full max-w-xs" role="group" aria-label="Предпросмотр объявления">
         <BusinessItem item={{ ...draft, business: { name: user.name } }} />
       </div>
     )}
   />}
 </>;
}

export function WishSalesPage({ user }) {
 const { search } = useLocation();
 const space = wishlistSpace(search);
 const wishId = new URLSearchParams(search).get("wish");
 return <section className="app-page app-page--collection page-stack rollapp-body" aria-label={`Мои продажи · ${labelFor(space)}`}>
   {canManageWishSales(user, space)
     ? <WishSalesManager key={`${user.id}:${space}:${wishId || ""}`} user={user} space={space} wishId={wishId} />
     : <Alert><AlertTitle>Продажи недоступны</AlertTitle><AlertDescription>Выберите раздел, в котором можете размещать объявления.</AlertDescription></Alert>}
 </section>;
}
