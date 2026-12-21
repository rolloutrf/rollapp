import React,{useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Link,Route,Routes,useLocation} from 'react-router-dom';
import {FriendsPage,GlobalAppChrome,PlanningFab,SessionContext,ToastContext,CollectionNavigationContext} from '@/App.jsx?navigation-smoke';
import {MobileFormPages} from '@/components/mobile-form-pages';
import {Drawer,DrawerContent,DrawerHeader,DrawerTitle,DrawerFooter} from '@/components/form-surface';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {useVisualViewport} from '@/hooks/use-visual-viewport';
import '../../src/styles.css';
import '../../src/index.css';
function Fixture(){
 useVisualViewport();const[form,setForm]=useState(false);
 const planningOrigin=useRef(null);
 const {pathname}=useLocation();
 if(pathname==='/app/reality')return <main>Природа реальности</main>;
 // Presentation props only; no SessionProvider, API calls or persisted records.
 const user=new URLSearchParams(location.search).has('guest')?null:{
   canDiscoverSpheres:true,accountType:'personal',enabledPlanningSections:['canvas','notes','kanban','calendar','todo']
 };
 return <SessionContext.Provider value={{user}}><ToastContext.Provider value={()=>{}}><CollectionNavigationContext.Provider value={{collection:null}}><MobileFormPages>
  <GlobalAppChrome/><PlanningFab origin={planningOrigin}/>
  <div className="app-layout app-layout--dark"><main className="app-main"><div className="app-shell-chrome-spacer"/><Routes>
   <Route path="/app/friends/:section" element={<FriendsPage/>}/>
   <Route path="*" element={<article className="app-page rollapp-body">
   <h1>Содержимое раздела</h1><Button onClick={()=>setForm(true)}>Открыть форму</Button>
   <Link to="/app/friends/search?tab=food" data-friends-entry>Друзья</Link>
   {Array.from({length:10},(_,i)=><p className="py-6" key={i}>Строка {i+1} — содержимое остаётся доступным при прокрутке.</p>)}
   <Button data-last-action>Последнее действие страницы</Button>
   </article>}/>
  </Routes></main></div>
  <Drawer open={form} onOpenChange={setForm}><DrawerContent><DrawerHeader><DrawerTitle>Новая запись</DrawerTitle></DrawerHeader><div className="app-drawer-body p-4"><Input aria-label="Название"/></div><DrawerFooter><Button onClick={()=>setForm(false)}>Готово</Button></DrawerFooter></DrawerContent></Drawer>
 </MobileFormPages></CollectionNavigationContext.Provider></ToastContext.Provider></SessionContext.Provider>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><Fixture/></BrowserRouter>);
