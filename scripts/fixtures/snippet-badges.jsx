import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { WorkoutCard } from '../../src/modules/health/workouts.jsx?snippet-badge-test';
import '../../src/styles.css';
import '../../src/index.css';
const noop=()=>{};
const readOnly=new URLSearchParams(location.search).has('readonly');
createRoot(document.getElementById('root')).render(<MemoryRouter><main className="app-layout app-layout--dark"><div className="app-page"><ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">{['completed','planned','skipped'].map((status,index)=>{
 const workout={id:String(index),title:'Тренировка в бассейне',workoutType:'swimming',status,relatedItems:[]};
 return <li className="min-w-0" data-workout-card key={status}><WorkoutCard workout={workout} onEdit={readOnly ? undefined : noop} onDelete={readOnly ? undefined : noop}/></li>;
})}</ul></div></main></MemoryRouter>);
