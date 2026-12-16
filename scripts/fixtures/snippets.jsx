import React, { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { CourseCard, COURSE_STATUS } from '@/modules/education/courses.jsx?snippet-audit';
import { ConferenceCard, CONFERENCE_STATUS } from '@/modules/education/conferences.jsx?snippet-audit';
import { CoachingSessionCard, SESSION_STATUS } from '@/modules/education/coaching-sessions.jsx?snippet-audit';
import { WorkoutCard, WORKOUT_STATUS } from '@/modules/health/workouts.jsx?snippet-audit';
import { MedicationCard, MEDICATION_STATUS } from '@/modules/health/medications.jsx?snippet-audit';
import { WishlistSnippet } from '@/modules/card/wishlist-snippet.jsx';
import { wishCardImageSources } from '@/modules/wishlist/wish-preview.jsx';
import { CollectionSnippetGraphic } from '@/modules/card/collection-snippet-media.jsx';
import { useCardReorder } from '@/hooks/use-card-reorder';
import { CardDragHandle } from '@/components/card-drag-handle';
import { BusinessCatalogContext } from '@/modules/catalog-marketplace/catalog-brands.jsx';
import { PlaceListingsList } from '@/modules/catalog-marketplace/place-listings.jsx';
import { SphereSharingContext } from '@/modules/access/sphere-sharing.jsx';
import { Waves } from 'lucide-react';
import '../../src/styles.css';
import '../../src/index.css';

const kinds = {
 courses: { Card:CourseCard, prop:'course', statuses:COURSE_STATUS },
 conferences: { Card:ConferenceCard, prop:'conference', statuses:CONFERENCE_STATUS },
 coaching: { Card:CoachingSessionCard, prop:'session', statuses:SESSION_STATUS },
 workouts: { Card:WorkoutCard, prop:'workout', statuses:WORKOUT_STATUS },
 medications: { Card:MedicationCard, prop:'medication', statuses:MEDICATION_STATUS },
};
const long = 'ОченьДлинноеНазваниеБезПробелов'.repeat(5);
const calls = [];
const call = (action, id) => calls.push({action,id});
window.snippetAudit = { calls };
function Fixture({ params }) {
 const kind = params.get('kind') || 'courses';
 const {Card,prop,statuses} = kinds[kind], readOnly = params.has('readonly'), busy=params.has('busy');
 const [overrides,setOverrides] = useState({});
 const [order,setOrder] = useState(null);
 const [channel,setChannel] = useState({url:'https://t.me/DevSpotting',imageUrl:'https://cdn4.telesco.pe/file/expired.jpg'});
 window.snippetAudit.changeChannel = setChannel;
 const channelImages = wishCardImageSources(channel);
 const [sources,setSources] = useState(['/__snippet-assets/good-a.svg']);
 window.snippetAudit.changeMedia = (id,src) => setOverrides(current=>({...current,[id]:src}));
 window.snippetAudit.changeSources = setSources;
 const items = Object.entries(statuses).map(([status],i)=>{
  const image = i===0 ? (kind==='conferences'?'/__snippet-assets/good-wide.svg':'/__snippet-assets/good-a.svg') : i===1 ? '/__snippet-assets/broken.svg' : '';
  return {id:`${kind}-${i}`,status,title:i===0?'Go Practive':long,name:i===0?'Название препарата':long,provider:long,coach:long,location:long,
   logoUrl:overrides[`${kind}-${i}`] ?? image,imageUrl:overrides[`${kind}-${i}`] ?? image,
   url:(kind==='courses'&&i!==1)||kind==='coaching'?'/snippet-destination':'',description:'Описание '+long+' '+long,
   role:'attendee',format:'offline',startsOn:'2026-08-14',endsOn:'2026-10-25',startedOn:i===0?'':'2026-08-14',completedOn:'2026-10-25',
   sessionOn:'2026-10-25',sessionTime:'10:30',durationMinutes:60,workoutOn:'2026-10-25',workoutType:'swimming',
   medicationForm:'capsule',dosage:long,frequency:'custom',scheduleTimes:['08:00','20:00'],purpose:long,prescriber:long,instructions:'Инструкция '+long,notes:'Заметки '+long,...(i===0?{description:'',provider:'',coach:'',location:'',dosage:'',purpose:'',instructions:'',notes:''}:{})};
 });
 const orderedItems = order ? order.map(id=>items.find(item=>item.id===id)) : items;
 const supportsDrag = kind !== 'medications' && kind !== 'workouts';
 const drag = useCardReorder({items:orderedItems,onItemsChange:next=>setOrder(next.map(item=>item.id)),persistOrder:async ids=>call('persist',ids),getItemLabel:item=>item.title,collectionLabel:'сниппетов',disabled:readOnly||busy||!supportsDrag,scopeKey:kind});
 const props = item => kind === 'workouts' ? {
  workout: item, deleteBusy: busy,
  onEdit: readOnly ? undefined : () => call('open', item.id),
  onDelete: readOnly ? undefined : () => call('delete', item.id),
 } : ({[prop]:item,lists:[],groups:[],draggable:!readOnly,moveDisabled:busy,moving:busy,
  onEdit:()=>call('open',item.id),onMove:drag.moveByOffset,onCreateList:()=>call('create-list',item.id),onCreateGroup:()=>call('create-group',item.id),onDelete:()=>call('delete',item.id),onMoveToList:()=>call('move',item.id),onMoveToGroup:()=>call('move',item.id)});
 return <MemoryRouter><SphereSharingContext.Provider value={{readOnly}}>
  <div className="app-layout app-layout--dark"><main className="app-main"><div className="app-page wishes-page rollapp-body">
   <ul className="snippet-grid list-none p-0" data-snippet-grid ref={drag.listRef}>
    {orderedItems.map(item=><li
     className={supportsDrag ? `education-card is-draggable min-w-0 rounded-xl ${drag.draggedId===item.id?"is-dragging":""}` : "min-w-0"}
     onPointerDown={supportsDrag ? event=>drag.beginPointerDrag(event,item.id) : undefined}
     data-sortable-card-id={supportsDrag ? item.id : undefined}
     key={item.id} data-audit-card={item.id} data-status={item.status}>
     {!readOnly && supportsDrag && <CardDragHandle title={item.title} disabled={busy} />}
     <Card {...props(item)} />
    </li>)}
   </ul>
   <div className="wish-grid snippet-grid mt-6" data-wishlist-reference>
    <WishlistSnippet title="Один сниппет Вишлиста" />
   </div>
   <div className="wish-grid snippet-grid mt-6" data-telegram-channel-reference>
    <WishlistSnippet
     title="Гриненко про ИИ, бизнес и образование"
     imageUrl={channelImages.src}
     fallbackImageUrl={channelImages.fallbackSrc}
     contact={{kind:'telegram',description:'Владимир Гриненко — ex-CTO Яндекс ID про эти наши нейронки.',emptyDescription:'Описание канала пока не добавлено',url:'/snippet-destination',actionLabel:'Перейти в канал'}}
     openButton={{'aria-label':'Открыть Telegram-канал',onClick:()=>call('open-channel','telegram-channel')}}
    />
    <WishlistSnippet title="Обычный сниппет в ленте медиа" data-media-neighbor="" />
   </div>
   <div className="mt-6" data-business-card-reference>
    <BusinessCatalogContext.Provider value={{ space: "products" }}>
     <PlaceListingsList listings={{ result: { space: "products", places: [{ slug: "reference", name: "Каталог брендов", subcategory: "Книги", isWaiting: false }] } }} />
    </BusinessCatalogContext.Provider>
   </div>
   <div className="mt-6 w-40" data-media-runtime>
    <WishlistSnippet title="Проверка загрузки" mediaClassName="collection-snippet__media" mediaContent={<CollectionSnippetGraphic sources={sources} icon={Waves} />} />
   </div>
  </div></main></div>
 </SphereSharingContext.Provider></MemoryRouter>;
}
const root = createRoot(document.getElementById('root'));
let revision = 0;
window.snippetAudit.load = (search) => {
 calls.length = 0;
 const params = new URLSearchParams(search);
 flushSync(() => root.render(<Fixture key={++revision} params={params} />));
};
window.snippetAudit.load(location.search);
