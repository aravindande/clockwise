import { onAuthStateChanged, signInWithPopup, signInWithRedirect, signInWithCustomToken, signOut } from 'firebase/auth';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getMessaging, getToken, isSupported as messagingSupported } from 'firebase/messaging';
import { app as app_, auth, db, fns, googleProvider, VAPID_KEY, CFG } from './firebase.js';

/* ---------- constants ---------- */
const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const KEYS=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
const PAGES=['login','welcome','home','week','balance','reminders','ideas','account','help','preferences'].concat(KEYS);
const STORE='routine-motivator-proto-v8';

const AUDIENCES={shift:'Shift worker',student:'Student',business:'Business owner',office:'Office or remote worker',freelance:'Freelancer',parent:'Parent or carer',health:'Healthcare worker',other:'Other'};
const TONES={encouraging:'Encouraging',calm:'Calm',direct:'Direct'};
const TONE_PREFIX={encouraging:'You have got this. ',calm:'When you are ready: ',direct:''};

const TYPES={
  sleep:{label:'Sleep',lead:false},
  work:{label:'Work or shift',lead:true}, study:{label:'Class or study',lead:true},
  commute:{label:'Commute',lead:true}, workout:{label:'Workout',lead:true}, meal:{label:'Food or meal',lead:false},
  personal:{label:'Personal care',lead:false}, chores:{label:'Chores or errands',lead:true},
  social:{label:'Time with people',lead:false}, hobby:{label:'Hobby or creative time',lead:false},
  rest:{label:'Rest or leisure',lead:false}, nap:{label:'Nap',lead:false}, wake:{label:'Wake up',lead:false}, other:{label:'Other',lead:true}
};
const SECTION_TYPES={work:1,sleep:1,meal:1};

const IDEAS=[
  {id:'walk',cat:'Health',title:'Short walk outside',type:'workout',label:'Walk outside',why:'Fresh air and movement without a gym.'},
  {id:'stretch',cat:'Health',title:'10-minute stretch',type:'workout',label:'Stretch',why:'Good after a long shift or a long day at a desk.'},
  {id:'longwalk',cat:'Health',title:'Walk the long way home',type:'workout',label:'Walk home',why:'Turns a commute into movement.'},
  {id:'mealprep',cat:'Food',title:"Plan and prep tomorrow's meals",type:'chores',label:'Meal prep',why:'Less rushing before a busy day.'},
  {id:'cook',cat:'Food',title:'Simple cooking session',type:'hobby',label:'Cook something simple',why:'A calm, practical break from screens.'},
  {id:'batch',cat:'Food',title:'Batch-cook for two days',type:'chores',label:'Batch cooking',why:'Saves time on the next busy shift.'},
  {id:'review',cat:'Study',title:'Review one topic for 45 minutes',type:'study',label:'Review session',why:'Steady progress on a free day.'},
  {id:'sql',cat:'Study',title:'Practise a skill for 20 minutes',type:'study',label:'Skill practice',why:'Small reps add up over a month.'},
  {id:'words',cat:'Study',title:'Learn five new words',type:'study',label:'Vocabulary',why:'Five minutes a day builds up quickly.'},
  {id:'sketch',cat:'Creative',title:'Sketch or doodle',type:'hobby',label:'Sketch',why:'Creative time that needs no planning.'},
  {id:'music',cat:'Creative',title:'Play an instrument or listen to an album',type:'hobby',label:'Music time',why:'Enjoyment counts as balance too.'},
  {id:'podcast',cat:'Creative',title:'Listen to one podcast episode',type:'hobby',label:'Podcast',why:'Learning that feels like a break.'},
  {id:'call',cat:'Social',title:'Call a friend or family member',type:'social',label:'Call',why:'Keeping in touch helps on busy weeks.'},
  {id:'coffee',cat:'Social',title:'Coffee with a colleague or classmate',type:'social',label:'Coffee catch-up',why:'Good for your network and your mood.'},
  {id:'tidy',cat:'Home',title:'Tidy one room',type:'chores',label:'Tidy a room',why:'A clear space makes the next day easier.'},
  {id:'budget',cat:'Home',title:'Check your budget for the week',type:'chores',label:'Budget check',why:'Ten minutes now avoids stress later.'},
  {id:'plan',cat:'Home',title:'Plan tomorrow in five minutes',type:'other',label:'Plan tomorrow',why:'A short plan makes the next morning calmer.'},
  {id:'phone',cat:'Rest',title:'Phone-free evening',type:'rest',label:'Phone-free evening',why:'Lets your mind switch off before sleep.'},
  {id:'read',cat:'Rest',title:'Read for 20 minutes',type:'rest',label:'Reading',why:'A low-effort way to wind down.'},
  {id:'journal',cat:'Rest',title:'Write three lines in a journal',type:'rest',label:'Journal',why:'A quick way to clear your head.'},
  {id:'nap',cat:'Rest',title:'Short nap before a late shift',type:'nap',label:'Nap',why:'A 20-minute nap can help before a long shift.'},
  {id:'breaks',cat:'Rest',title:'Five-minute break every hour',type:'rest',label:'Short break',why:'Small breaks protect focus and energy.'},
  {id:'sunlight',cat:'Health',title:'Get outside in daylight',type:'workout',label:'Daylight walk',why:'Morning light helps your body clock, especially in night-shift weeks.'},
  {id:'laundry',cat:'Home',title:'Start a laundry load before a shift',type:'chores',label:'Laundry',why:'Done before you leave, so the evening is free.'},
  {id:'quietcall',cat:'Social',title:'Send a short message to someone you miss',type:'social',label:'Message a friend',why:'Two lines is enough to stay close.'}
];

const MOTIVE={
  shift:['Every shift you finish is a step forward.','Rest is part of the job. Take it seriously.','You are building more than hours: you are building a routine.'],
  student:['Small study blocks add up faster than you think.','Rest before the exam, not after.','One focused session today beats three tired ones.'],
  business:['Protect the time that moves the business forward.','Your health is the foundation of the business.','Decide the one thing that matters most in this block.'],
  parent:['Be present for the small moments today.','Look after yourself so you can look after others.','A calm evening helps the whole family.'],
  default:['Keep going: consistency beats perfection.','Small steps still count today.','You planned this. Now enjoy it.']
};
const motive=(aud,seed)=>{const a=MOTIVE[aud]||MOTIVE.default; return a[seed%a.length];};

/* An item. start/end: its time or window. remind: send a reminder for it.
   remindAt: optional exact reminder time (blank = automatic). */
const mk=(type,label,start='',end='',remindAt='')=>({type,label,start,end,remindAt,on:true,remind:true});
const SLEEP=(s,e)=>['sleep','Sleep',s,e];
function build(specs,remind){return DAYS.map((name,i)=>({name,remind:remind[i],acts:specs[i].map(([t,l,s,e])=>mk(t,l,s,e))}));}

function exampleDays(){
  const sleep=[['08:30','15:30'],['23:30','07:00'],['23:30','07:00'],['23:30','07:00'],['23:30','09:00'],['23:30','07:00'],['23:30','07:00']];
  const remind=[true,null,true,true,false,true,true];
  const acts=[
    [mk('work','Night shift','19:00','07:00'),mk('meal','Dinner','18:00','19:00','17:45')],
    [],
    [mk('work','Evening shift','18:00','22:00'),mk('meal','Dinner','17:00','18:00')],
    [mk('work','Evening shift','18:00','22:00'),mk('meal','Lunch','12:00','14:00')],
    [mk('meal','Lunch','13:00','14:00'),mk('workout','Gym','10:00','11:00'),mk('rest','Free time','14:00','16:00')],
    [mk('work','Evening shift','18:00','22:00'),mk('meal','Dinner','17:00','18:00')],
    [mk('chores','Groceries','11:00','12:00'),mk('work','Evening shift','18:00','22:00'),mk('meal','Dinner','17:00','18:00')]
  ];
  return DAYS.map((name,i)=>({name,remind:remind[i],acts:[mk('sleep','Sleep',sleep[i][0],sleep[i][1]),...acts[i]]}));
}
function emptyDays(){return DAYS.map(name=>({name,remind:null,acts:[]}));}

function sampleWeek(aud){
  if(aud==='student') return build([
    [['study','Lecture','09:00','11:00'],SLEEP('23:30','07:30'),['meal','Lunch','12:30','13:30']],
    [['study','Lecture','09:00','11:00'],SLEEP('23:30','07:30'),['meal','Lunch','12:30','13:30']],
    [['study','Study block','14:00','16:00'],SLEEP('23:30','07:30'),['meal','Lunch','12:30','13:30']],
    [['study','Lecture','10:00','12:00'],SLEEP('23:30','07:30'),['meal','Lunch','12:30','13:30']],
    [['workout','Gym','10:00','11:00'],SLEEP('23:30','07:30'),['meal','Lunch','12:30','13:30']],
    [['rest','Free time','11:00','14:00'],SLEEP('00:00','09:00')],
    [['social','Time with friends','15:00','17:00'],SLEEP('00:00','09:00')]
  ],[true,true,true,true,true,true,true]);
  if(aud==='business') return build([
    [['commute','Commute in','08:15','08:45'],['work','Office day','09:00','17:00'],['meal','Lunch','12:30','13:30'],SLEEP('23:00','06:30')],
    [['workout','Early workout','07:00','07:45'],['commute','Commute in','08:15','08:45'],['work','Office day','09:00','17:00'],SLEEP('23:00','06:30')],
    [['commute','Commute in','08:15','08:45'],['work','Office day','09:00','17:00'],['meal','Lunch','12:30','13:30'],SLEEP('23:00','06:30')],
    [['workout','Early workout','07:00','07:45'],['commute','Commute in','08:15','08:45'],['work','Office day','09:00','17:00'],SLEEP('23:00','06:30')],
    [['commute','Commute in','08:15','08:45'],['work','Office day','09:00','17:00'],['social','Team drinks','18:30','20:00'],SLEEP('23:00','06:30')],
    [['rest','Weekend','10:00','18:00'],SLEEP('23:30','08:00')],
    [['rest','Weekend','10:00','18:00'],SLEEP('23:30','08:00')]
  ],[true,true,true,true,true,false,false]);
  if(aud==='parent') return build([
    [['commute','School run','08:00','08:30'],['work','Work','09:00','15:00'],['meal','Dinner','18:00','19:00'],SLEEP('22:30','06:30')],
    [['commute','School run','08:00','08:30'],['work','Work','09:00','15:00'],['meal','Dinner','18:00','19:00'],SLEEP('22:30','06:30')],
    [['commute','School run','08:00','08:30'],['work','Work','09:00','15:00'],['meal','Dinner','18:00','19:00'],SLEEP('22:30','06:30')],
    [['commute','School run','08:00','08:30'],['work','Work','09:00','15:00'],['meal','Dinner','18:00','19:00'],SLEEP('22:30','06:30')],
    [['commute','School run','08:00','08:30'],['chores','Groceries','16:30','17:30'],['meal','Dinner','18:00','19:00'],SLEEP('22:30','06:30')],
    [['social','Family time','10:00','13:00'],['meal','Lunch','12:30','13:30'],SLEEP('22:30','07:30')],
    [['rest','Family day','10:00','18:00'],SLEEP('22:30','07:30')]
  ],[true,true,true,true,true,true,true]);
  return exampleDays();
}

let S={
  user:{name:'',email:'',aud:'',otherAud:'',business:'',photo:''},
  goals:{sleep:8,workouts:3},
  onboarded:false,
  lead:30, channel:'email', tone:'encouraging',
  quiet:{on:false,start:'22:00',end:'07:00'},
  favs:[], filter:'all', ideaCat:'all',
  days:emptyDays(), page:'home', history:[], photoMsg:'', snooze:{}, checklist:{}
};

/* ---------- storage: each user's week lives in Firestore at users/{uid} ---------- */
const SAVED_KEYS=['user','goals','onboarded','lead','channel','tone','quiet','favs','days','snooze','checklist'];
let authKnown=false, ready=false, unsubDoc=null, saveTimer=null;
const docRef=()=>doc(db,'users',S.acct);
function setSync(text,bad){
  const el=$('#sync'); if(!el) return;
  el.textContent=text||''; el.style.display=text?'':'none';
  el.className='pill'+(bad?' todo':'');
}
function applyRemote(d){
  if(!d||!Array.isArray(d.days)||d.days.length!==7) return;
  const pick={}; SAVED_KEYS.forEach(k=>{if(d[k]!==undefined) pick[k]=d[k];});
  S={...S,...pick,user:{...S.user,...(d.user||{})},goals:{...S.goals,...(d.goals||{})},quiet:{...S.quiet,...(d.quiet||{})},snooze:d.snooze||{},checklist:d.checklist||{},favs:d.favs||[]};
}
function load(){ /* data arrives through the live listener in watchUser() */ }
function save(){
  if(!S.acct||!ready) return;
  setSync('Saving…');
  clearTimeout(saveTimer);
  saveTimer=setTimeout(flush,500);
}
async function flush(){
  saveTimer=null;
  const data={}; SAVED_KEYS.forEach(k=>data[k]=S[k]);
  data.tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
  data.updatedAt=Date.now();
  try{
    // mergeFields replaces these fields and leaves the rest (push token, sent log) untouched.
    await setDoc(docRef(),JSON.parse(JSON.stringify(data)),{mergeFields:[...SAVED_KEYS,'tz','updatedAt']});
    if(!saveTimer) setSync('Saved');
  }catch(e){ setSync('Not saved. Check your connection.',true); console.error(e); }
}
function resetState(){
  S.user={name:'',email:'',aud:'',otherAud:'',business:'',photo:''};
  S.goals={sleep:8,workouts:3}; S.onboarded=false; S.lead=30; S.channel='email'; S.tone='encouraging';
  S.quiet={on:false,start:'22:00',end:'07:00'}; S.favs=[]; S.days=emptyDays(); S.snooze={}; S.checklist={};
  S.history=[]; S.photoMsg=''; S.loginMsg='';
}
function watchUser(user){
  if(unsubDoc){unsubDoc();unsubDoc=null;}
  clearTimeout(saveTimer); saveTimer=null;
  ready=false; resetState();
  if(!user){ S.acct=''; setSync(''); route(); return; }
  S.acct=user.uid;
  S.user.email=user.email||'';
  S.user.name=(user.displayName||'').split(' ')[0]||'';
  route();
  unsubDoc=onSnapshot(docRef(),snap=>{
    if(snap.metadata.hasPendingWrites||saveTimer) return; // our own edit, or one still waiting to be saved
    if(!ready&&snap.metadata.fromCache&&!snap.exists()) return; // offline: wait for the server
    const first=!ready;
    if(snap.exists()) applyRemote(snap.data());
    S.user.email=user.email||S.user.email;
    ready=true;
    if(first){ route(); return; }
    const a=document.activeElement; // a change from another device: refresh unless the user is typing
    if(a&&a.matches&&a.matches('input,select,textarea')) return;
    render();
  },err=>{ console.error(err); setSync('Could not load your week.',true); });
}

function snap(){S.history.push(JSON.stringify(S.days)); if(S.history.length>30) S.history.shift();}
function undo(){if(!S.history.length) return; S.days=JSON.parse(S.history.pop()); save(); render();}

/* ---------- helpers ---------- */
const $=(s,root=document)=>root.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toMin=t=>{const p=String(t||'').split(':').map(Number); return (p.length<2||isNaN(p[0])||isNaN(p[1]))?null:p[0]*60+p[1];};
const fmt=x=>{x=((Math.round(x)%1440)+1440)%1440; return String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0');};
const hours=(a,b)=>{const x=toMin(a),y=toMin(b); return (x===null||y===null)?0:((y-x+1440)%1440)/60;};
const pct=x=>Math.round(x*100)+'%';
const greeting=()=>{const h=new Date().getHours();return h<12?'Good morning':h<18?'Good afternoon':'Good evening';};
const remindPill=v=>v===true?'<span class="pill on">Reminders on</span>':v===false?'<span class="pill">No reminders</span>':'<span class="pill todo">Not decided</span>';
const typeOptions=sel=>Object.entries(TYPES).filter(([k])=>!SECTION_TYPES[k]||k===sel).map(([k,v])=>`<option value="${k}" ${k===sel?'selected':''}>${v.label}</option>`).join('');
const audLabel=()=>S.user.aud==='other'&&S.user.otherAud?S.user.otherAud:(AUDIENCES[S.user.aud]||'');
const isInQuiet=t=>{
  if(!S.quiet.on) return false;
  const s=toMin(S.quiet.start), e=toMin(S.quiet.end); if(s===null||e===null) return false;
  return s<e?(t>=s&&t<e):(t>=s||t<e);
};
const sleepText=d=>d.acts.filter(a=>a.type==='sleep'&&a.on).map(a=>`${a.start}–${a.end}`).join(', ')||'no sleep set';

/* ---------- messages ---------- */
function message(type,label,t,window){
  const a=S.user.aud;
  const shift=a==='shift', student=a==='student', biz=a==='business';
  const extra=' '+motive(a,label.length+type.length);
  let m;
  if(type==='meal'){
    m=window
      ? `${label}: your window is open from ${window.split('–')[0]} to ${window.split('–')[1]}. Eat something balanced while it is open.`
      : `${label} time at ${t}. Eat something balanced so your energy holds up.`;
  } else if(type==='sleep'){
    m=`Start winding down for sleep at ${t}. ${shift?'Good rest is what makes your next shift easier.':'Rest helps you recover and focus tomorrow.'}`;
  } else if(type==='wake'){
    m=`Time to get up at ${t}. Start the day on your terms.`;
  } else {
    const map={
      work: shift?`"${label}" starts at ${t}. Pack what you need and head out with time to spare.`
          : student?`"${label}" starts at ${t}. Get ready now and you will arrive focused.`
          : biz?`"${label}" starts at ${t}. Check your priorities for the next hour before you begin.`
          : `"${label}" starts at ${t}. Get ready now and you will arrive focused.`,
      study:`"${label}" starts at ${t}. Get ready now and you will arrive focused.`,
      commute:`Time to leave for "${label}" by ${t}. Check your route and head out.`,
      workout:`"${label}" at ${t}. Even 20 focused minutes counts. Start with the first step.`,
      personal:`${label} at ${t}. Looking after yourself is part of the plan.`,
      chores:`"${label}" at ${t}. Get it done now, then you have more time for yourself.`,
      social:`"${label}" at ${t}. Time with people you care about is part of the balance.`,
      hobby:`"${label}" at ${t}. Creative time recharges you. Enjoy it.`,
      nap:`Nap time at ${t}. A short nap of about 20 minutes helps you recover.`,
      rest:`"${label}" at ${t}. Rest is part of the balance. Take it without guilt.`,
      other:`"${label}" at ${t}. Keep your routine on track.`
    };
    m=map[type]||map.other;
  }
  return (TONE_PREFIX[S.tone]||'')+m+extra;
}

/* Automatic reminders for one day. Sleep also gives a wake-up reminder at its end. */
function buildReminders(day){
  if(day.remind!==true) return [];
  const lead=+S.lead||0, items=[];
  day.acts.forEach(a=>{
    if(!a.on||!a.remind) return;
    const info=TYPES[a.type]||TYPES.other;
    const exact=toMin(a.remindAt), st=toMin(a.start);
    let t;
    if(exact!==null) t=exact;
    else if(a.type==='sleep'){ if(st===null) return; t=st-30; }
    else{ if(st===null) return; t=info.lead?st-lead:st; }
    const win=a.type==='meal'&&a.end&&a.start?`${a.start}–${a.end}`:null;
    items.push({
      t, type:info.label, group:a.type==='sleep'?'sleep':a.type,
      span: win?`window ${win}`:(a.type==='sleep'?`sleep ${a.start}–${a.end||'?'}`:(a.remindAt?`at ${a.remindAt}`:(a.start||fmt(t)))),
      msg: notifyCopy(a.type,a.label||info.label,fmt(t),win).body, title: notifyCopy(a.type,a.label||info.label,fmt(t),win).title
    });
    if(a.type==='sleep'&&toMin(a.end)!==null){
      items.push({t:toMin(a.end),type:'Wake up',group:'sleep',span:'wake '+a.end,msg:notifyCopy('wake','Wake up',a.end).body,title:notifyCopy('wake','Wake up',a.end).title});
    }
  });
  return items.map(i=>{const key=day.name+'|'+i.type+'|'+i.span;const off=S.snooze[key]||0;return {...i,key,t:((Math.round(i.t+off)%1440)+1440)%1440};}).filter(i=>!isInQuiet(i.t)||(S.quiet.exempt&&(i.group==='work'||i.group==='sleep'))).sort((a,b)=>a.t-b.t);
}

/* The next reminder from now, across the week. */
function nextReminder(){
  const now=new Date(), di=(now.getDay()+6)%7, nm=now.getHours()*60+now.getMinutes();
  for(let k=0;k<7;k++){
    const d=S.days[(di+k)%7];
    const items=buildReminders(d).filter(i=>k>0||i.t>=nm);
    if(items.length) return {day:d.name,item:items[0],today:k===0};
  }
  return null;
}

function checks(day){
  const out=[];
  day.acts.forEach(a=>{
    if(!a.on) return;
    const name=a.label||'Item';
    if(a.type==='sleep'&&(!a.start||!a.end)) out.push('The sleep timing needs a bedtime and a wake time.');
    else if(!a.start&&!a.remindAt) out.push(`"${name}" has no time yet${a.remind&&day.remind===true?', so it will not send a reminder':''}.`);
    else if(a.end&&a.type!=='sleep'&&hours(a.start,a.end)===0) out.push(`"${name}" starts and ends at the same time.`);
  });
  return out;
}

/* Rest suggestions across the whole week: at least 11 hours between work shifts. */
function restSuggestions(){
  const shifts=[];
  S.days.forEach((d,di)=>d.acts.forEach(a=>{
    if(!a.on||a.type!=='work') return;
    const s=toMin(a.start), e=toMin(a.end); if(s===null||e===null) return;
    const a0=di*24+s/60; let b0=di*24+e/60; if(b0<=a0) b0+=24;
    shifts.push({day:di,a:a0,b:b0,label:a.label||'Work'});
  }));
  shifts.sort((x,y)=>x.a-y.a);
  const out=[];
  for(let k=0;k<shifts.length-1;k++){
    const p=shifts[k], n=shifts[k+1], gap=n.a-p.b;
    if(gap<11){
      const earliest=p.b+11, ed=Math.floor(earliest/24), eh=earliest-ed*24;
      out.push(gap<0
        ? `"${n.label}" on ${DAYS[n.day]} overlaps the shift before it. Move one of them.`
        : `"${n.label}" on ${DAYS[n.day]} starts only ${gap.toFixed(1)} h after the shift before it. Start it after ${fmt(eh*60)} on ${DAYS[ed%7]}, or move it.`);
    }
  }
  return out;
}

/* Motivation: the longest run of consecutive days that are planned. */
function planStreak(){let best=0,run=0;S.days.forEach(d=>{if(d.remind!==null&&d.acts.length){run++;best=Math.max(best,run);}else run=0;});return best;}
const STREAK_LABEL=n=>n>=7?'Full week planned':n>=5?'Five days in a row':n>=3?'Three in a row':n>0?'Keep going':'Start today';

/* Starting checklists, one per audience. Ticks are saved in the browser. */
const CHECKLIST={
  shift:['Add this week\'s shifts','Set bedtime after each night shift','Add one meal window per shift','Choose yes or no on every day'],
  student:['Add lectures and study blocks','Plan one workout slot','Set a lunch window','Pick one free-time idea'],
  business:['Block your office hours','Plan one workout before the day starts','Set a lunch window','Set quiet hours for evenings'],
  parent:['Add school runs and work hours','Plan a family time slot','Set a dinner window','Choose yes or no on every day'],
  default:['Add your work or main commitments','Set a sleep time','Add one meal window','Choose yes or no on every day']
};
function checklistHtml(){
  const list=CHECKLIST[S.user.aud]||CHECKLIST.default;
  const done=list.filter((_,k)=>S.checklist[S.user.aud+k]).length;
  return `<div class="panel"><h2>Your starting checklist</h2><p class="muted">${done} of ${list.length} done. Tick items off as you go.</p><div class="row" style="flex-direction:column;align-items:flex-start">${list.map((t,k)=>{const on=S.checklist[S.user.aud+k];return `<button class="btn ${on?'':'off'} small" data-act="check" data-key="${esc(S.user.aud+k)}">${on?'✓ ':''}${esc(t)}</button>`;}).join('')}</div></div>`;
}

/* ---------- entry pages: animated clock, aurora and staggered options ---------- */
const ICONS={shift:'🌙',student:'🎓',business:'💼',office:'🏢',freelance:'🧑‍💻',parent:'👨‍👩‍👧',health:'🩺',other:'✨'};
function clockArt(){
  const ticks=[...Array(12)].map((_,k)=>{const a=k*Math.PI/6, s=Math.sin(a), c=Math.cos(a);return `<line x1='${(60+s*40).toFixed(1)}' y1='${(60-c*40).toFixed(1)}' x2='${(60+s*46).toFixed(1)}' y2='${(60-c*46).toFixed(1)}' stroke='var(--muted)' stroke-width='2' stroke-linecap='round'/>`;}).join('');
  return `<svg class='clock-art' viewBox='0 0 120 120' aria-hidden='true'><defs><linearGradient id='gc' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#2f6fdb'/><stop offset='1' stop-color='#9b6cff'/></linearGradient></defs><circle cx='60' cy='60' r='50' fill='var(--card)' stroke='var(--line)' stroke-width='6'/><circle class='ring-draw' cx='60' cy='60' r='50' fill='none' stroke='url(#gc)' stroke-width='6' stroke-linecap='round' stroke-dasharray='314' stroke-dashoffset='314'/>${ticks}<line class='hand hand-h' x1='60' y1='60' x2='60' y2='36' stroke='var(--ink)' stroke-width='5' stroke-linecap='round'/><line class='hand hand-m' x1='60' y1='60' x2='60' y2='22' stroke='var(--accent)' stroke-width='3' stroke-linecap='round'/><circle cx='60' cy='60' r='4' fill='var(--sleep)'/><g class='orbit'><circle cx='60' cy='10' r='4' fill='var(--food)'/><circle cx='110' cy='60' r='3' fill='var(--other)'/></g></svg>`;
}
function entryHero(eyebrow,title,sub,chips){
  const c=(chips||[]).map(x=>`<span>${x}</span>`).join('');
  return `<div class='entry'><div class='aurora'><i></i><i></i><i></i></div>${clockArt()}<p class='eyebrow'>${eyebrow}</p><h2 class='entry-title'>${title}</h2><p class='entry-sub'>${sub}</p>${c?`<div class='chips'>${c}</div>`:''}</div>`;
}

/* ---------- notifications: short, punchy reminder copy in the style of a delivery app ---------- */
const EMOJI={work:'💼',sleep:'🌙',wake:'☀️',meal:'🍽️',workout:'🔥',study:'📚',commute:'🚗',chores:'🧺',social:'🤝',hobby:'🎨',rest:'🧘',nap:'😴',personal:'🫧',other:'⏰'};
const HOOKS={
  work:['Your shift is calling. Make it a great one.','Clock in, show up, and own the next few hours.','Your team is counting on you. Step up.'],
  sleep:['Lights down. Your future self says thank you.','Recovery mode is on. Sleep is your secret weapon.','Wind down now and wake up unstoppable.'],
  wake:['Rise and shine. Today is yours to shape.','Good morning, champion. Let’s get moving.'],
  meal:['Hungry for something good? Your window just opened.','Fuel up. Your body is about to thank you.','Eat well now and feel sharp all afternoon.'],
  workout:['Your body was built to move. Let’s go.','Sweat now, glow later.','Twenty minutes is all it takes to win today.'],
  study:['Knowledge window open. Make it count.','Focus mode on. One session at a time.'],
  commute:['Leave now and arrive ready to win.','Head out with time to spare. You’ve got this.'],
  chores:['Get it done now and enjoy the rest of your day.','Small win loading. One task, done.'],
  social:['Someone you care about is worth an hour today.','Send that message. It will make their day.'],
  hobby:['Create something today. Future you will smile.','Your creative hour is ready. Enjoy it.'],
  rest:['Rest is a strategy. Take it without guilt.','Pause, breathe, recharge. You earned this.'],
  nap:['A 20-minute power nap is ready when you are.'],
  personal:['Look after yourself. You are part of the plan.'],
  other:['Your next move is ready. Go make it count.']
};
function notifyCopy(type,label,t,win){
  const pool=HOOKS[type]||HOOKS.other, seed=(toMin(t)||0)+String(label||'').length;
  const hook=pool[seed%pool.length];
  const name=label||(TYPES[type]||{}).label||'Reminder';
  const when=win?`Window ${win}`:t;
  return {title:`${EMOJI[type]||'⏰'} ${name}`, body:`${hook} ${when}`};
}
function previewHtml(){
  const all=[];
  S.days.forEach(d=>{if(d.remind===true) buildReminders(d).forEach(i=>all.push({day:d.name,i}));});
  if(!all.length) return '';
  const k=((S.previewIdx||0)%all.length+all.length)%all.length, {day,i}=all[k];
  return `<div class='notif'><div class='notif-ico'>${EMOJI[i.group]||'⏰'}</div><div style='flex:1'><div class='ntitle'>${esc(i.title||i.type)}</div><div>${esc(i.msg)}</div><small>${esc(day)} · ${fmt(i.t)} · Clockwise</small></div><button class='btn ghost small' data-act='preview-next'>Next</button></div>`;
}

/* ---------- pages ---------- */
const EMPTY_ART={
  work:`<svg viewBox="0 0 48 48" aria-hidden="true"><rect class="a-bob" x="8" y="16" width="32" height="22" rx="4" fill="var(--work)"/><rect x="19" y="9" width="10" height="9" rx="2" fill="none" stroke="var(--work)" stroke-width="3"/></svg>`,
  sleep:`<svg viewBox="0 0 48 48" aria-hidden="true"><path class="a-pulse" d="M30 8a16 16 0 1 0 10 26A13 13 0 0 1 30 8z" fill="var(--sleep)"/></svg>`,
  food:`<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="26" r="16" fill="none" stroke="var(--food)" stroke-width="4"/><circle class="a-tw" cx="24" cy="26" r="6" fill="var(--food)"/></svg>`,
  other:`<svg viewBox="0 0 48 48" aria-hidden="true"><path class="a-tw" d="M24 6l3 9 9 3-9 3-3 9-3-9-9-3 9-3z" fill="var(--other)"/></svg>`
};
const empty=(kind,text)=>`<div class="empty">${EMPTY_ART[kind]}<span>${text}</span></div>`;

function pageHero(p){
  if(p==='login'||p==='welcome') return '';
  const di=KEYS.indexOf(p), day=di>=0?S.days[di]:null;
  const H={
    login:{t:'Sign in',s:'A one-time code keeps your week private.',a:`<rect x='36' y='40' width='48' height='40' rx='8' fill='var(--work)' opacity='.85'/><path d='M44 40v-8a16 16 0 0 1 32 0v8' fill='none' stroke='var(--sleep)' stroke-width='5'/>`},
    welcome:{t:'Welcome to Clockwise',s:'Set up your week in about a minute.',a:`<g class="a-bob"><rect x="14" y="20" width="64" height="48" rx="9" fill="var(--work)" opacity=".85"/><rect x="24" y="32" width="34" height="6" rx="3" fill="#fff" opacity=".9"/><rect x="24" y="44" width="46" height="6" rx="3" fill="#fff" opacity=".55"/></g><circle class="a-pulse" cx="96" cy="30" r="13" fill="var(--food)"/>`},
    home:{t:'Your week, planned',s:'Set each day up once and let the reminders do the nudging.',a:`<g class="a-bob"><rect x="14" y="20" width="64" height="48" rx="9" fill="var(--work)" opacity=".85"/><rect x="24" y="32" width="34" height="6" rx="3" fill="#fff" opacity=".9"/><rect x="24" y="44" width="46" height="6" rx="3" fill="#fff" opacity=".55"/></g><circle class="a-pulse" cx="96" cy="30" r="13" fill="var(--food)"/><path class="a-tw" d="M100 62l2.5 6 6 2.5-6 2.5-2.5 6-2.5-6-6-2.5 6-2.5z" fill="var(--sleep)"/>`},
    week:{t:'Your week at a glance',s:'Every timing for all seven days, drawn to scale.',a:[0,1,2,3,4,5,6].map(k=>`<rect class="a-bar" style="animation-delay:${k*0.08}s" x="${8+k*15}" y="${70-(k%3)*12-14}" width="10" height="${30+(k%3)*12+14}" rx="3" fill="${['var(--work)','var(--sleep)','var(--food)','var(--other)'][k%4]}"/>`).join('')},
    balance:{t:'Your weekly balance',s:'Sleep, work and free time, day by day.',a:[30,55,40,70,50,62,44].map((v,k)=>`<rect class="a-bar" style="animation-delay:${k*0.08}s" x="${8+k*15}" y="${82-v}" width="10" height="${v}" rx="3" fill="${['var(--work)','var(--sleep)','var(--food)','var(--other)'][k%4]}"/>`).join('')},
    reminders:{t:'Reminders',s:'Each one arrives at the time you chose.',a:`<g class="a-ring" style="transform-origin:60px 14px"><path d="M40 62V44a20 20 0 0 1 40 0v18l6 8H34z" fill="var(--warn)"/><circle cx="60" cy="80" r="6" fill="var(--warn)"/></g>`},
    ideas:{t:'Ideas for your free time',s:'Something good to do when nothing is scheduled.',a:`<path d="M60 14a24 24 0 0 0-12 45v6h24v-6A24 24 0 0 0 60 14z" fill="var(--food)"/><rect x="50" y="70" width="20" height="6" rx="3" fill="var(--muted)"/><g class="a-tw"><path d="M96 18l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="var(--sleep)"/><path d="M18 60l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z" fill="var(--work)"/></g>`},
    account:{t:'Your profile',s:'Your details, photo and goals.',a:`<circle class="a-pulse" cx="60" cy="45" r="38" fill="var(--other)" opacity=".2"/><circle cx="60" cy="38" r="14" fill="var(--other)"/><path d="M34 74c4-14 16-20 26-20s22 6 26 20z" fill="var(--other)"/>`},
    help:{t:'Help',s:'Answers to the questions people ask most.',a:`<circle cx="60" cy="45" r="30" fill="var(--accent)" opacity=".15"/><text x="60" y="58" text-anchor="middle" font-size="36" font-weight="700" fill="var(--accent)" class="a-tw">?</text>`},
    preferences:{t:'Preferences',s:'Timing, tone and quiet hours.',a:[0,1,2].map(k=>`<line x1="20" y1="${28+k*20}" x2="100" y2="${28+k*20}" stroke="var(--line)" stroke-width="4" stroke-linecap="round"/><circle class="a-slide" style="animation-delay:${k*0.3}s" cx="${40+k*16}" cy="${28+k*20}" r="6" fill="var(--accent)"/>`).join('')},
    day:{t:'', s:'Work, sleep and food for this day, and whether it sends reminders.',a:`<circle cx="60" cy="45" r="32" fill="none" stroke="var(--accent)" stroke-width="4" opacity=".3"/><g class="a-spin" style="transform-origin:60px 45px"><line x1="60" y1="45" x2="60" y2="22" stroke="var(--accent)" stroke-width="4" stroke-linecap="round"/></g><circle cx="60" cy="45" r="3" fill="var(--accent)"/>`}
  };
  const h=H[day?'day':p]||H.home;
  const title=day?day.name:h.t;
  return `<div class="hero-banner"><svg viewBox="0 0 120 90" aria-hidden="true">${h.a}</svg><div><h2>${title}</h2><p class="muted" style="margin:0">${h.s}</p></div></div>`;
}

function welcomePage(){
  const aud=Object.entries(AUDIENCES).map(([k,v])=>`
    <button class="opt pop ${S.user.aud===k?'on':''}" style="animation-delay:${Object.keys(AUDIENCES).indexOf(k)*0.06}s" data-act="ob-aud" data-val="${k}"><span class="ico">${ICONS[k]||'✨'}</span><strong>${v}</strong></button>`).join('');
  return entryHero(`Welcome to Clockwise`,`Let’s set up your week`,`Tell us who you are and we will tune your reminders, checklist and tips.`)+`
  <div class="panel">
    <h2>1. Who are you?</h2>
    <p class="muted">This shapes the wording of your reminders and the sample week.</p>
    <div class="sample-grid" style="margin-top:12px">${aud}</div>
    ${S.user.aud==='other'?`<div class='form' style='margin-top:12px'><div><label for='otherAud'>Describe yourself in a few words</label><input id='otherAud' data-k='user.otherAud' value='${esc(S.user.otherAud)}' placeholder='e.g. Nurse on call, Volunteer, Musician'></div></div>`:''}
  </div>
  <div class="panel">
    <h2>2. Build your week</h2>
    <p class="muted">Your week starts empty. You enter every work, sleep and food timing yourself, and choose which days get reminders.</p>
    <div class="sample-grid" style="margin-top:12px">
      <button class="opt" data-act="ob-start" data-val="blank"><strong>Start my week</strong><p class="muted" style="margin:6px 0 0">Begin with an empty week and add your own timings.</p></button>
    </div>
    <p class="notice">You can change everything later in Profile and Preferences.</p>
  </div>`;
}

function homePage(){
  const cards=S.days.map((d,i)=>`
    <a class="card" href="#${KEYS[i]}">
      <strong>${d.name}</strong>${remindPill(d.remind)}
      <p>Sleep ${sleepText(d)}</p>
      <p>${d.acts.filter(a=>a.type==='work').length} work · ${d.acts.filter(a=>a.type==='meal').length} food · ${d.acts.length} items</p>
    </a>`).join('');
  const on=S.days.filter(d=>d.remind===true).length;
  const undecided=S.days.filter(d=>d.remind===null).length;
  const nx=nextReminder();
  const nextHtml=nx?`<div class="next"><span class="dot"></span><div><strong>Next up: ${esc(nx.item.type)} at ${fmt(nx.item.t)}${nx.today?'':' on '+esc(nx.day)}</strong><p class="muted" style="margin:2px 0 0">${esc(nx.item.msg)}</p></div></div>`:'<p class="muted" style="margin:0">No upcoming reminders. Choose yes on a day to start.</p>';
  return `
  <div class="panel">
    <p class="eyebrow">${greeting()}</p>
    <h2 class="hero">Welcome${S.user.name?', '+esc(S.user.name):''}</h2>
    <p class="muted">${audLabel()?'Plan for: '+esc(audLabel())+'. ':''}For each day, set your work, sleep and food timings. Reminders are created automatically from them.</p>
    <div class="grid" style="margin:14px 0">
      <div class="kpi"><b>${on}</b><span>Days with reminders</span></div>
      <div class="kpi"><b>${undecided}</b><span>Days still to decide</span></div>
      <div class="kpi"><b>${planStreak()}</b><span>${STREAK_LABEL(planStreak())}</span></div>
      <div class="kpi"><b>${S.days.reduce((t,d)=>t+d.acts.filter(a=>a.type==='work').length,0)}</b><span>Work timings this week</span></div>
    </div>
    <div class="panel" style="margin:0 0 14px;background:color-mix(in srgb,var(--ok) 8%,var(--card))">${nextHtml}</div>
    <div class="row">
      <button class="btn ghost small" data-act="all-on">Turn all reminders on</button>
      <button class="btn ghost small" data-act="all-off">Turn all reminders off</button>
      <button class="btn ghost small" data-act="busy">Busy week mode</button>
      <button class="btn ghost small" data-act="clear-confirm" data-state="0">Clear the week</button>
    </div>
  </div>
  ${checklistHtml()}
  <h2 style="margin:6px 0 10px">Your week</h2>
  <div class="grid">${cards}</div>`;
}

/* 24-hour week grid. Items that cross midnight continue in the next day's column. */
function weekPage(){
  const heads=S.days.map((d,i)=>`<div class="wk-head">${d.name.slice(0,3)}<div>${remindPill(d.remind)}</div></div>`).join('');
  const hourLabels=[0,6,12,18,24].map(h=>`<span style="top:${h/24*100}%">${String(h).padStart(2,'0')}:00</span>`).join('');
  const cols=S.days.map((d,di)=>{
    const blocks=[];
    d.acts.forEach(a=>{
      if(!a.on) return;
      const s=toMin(a.start); if(s===null) return;
      const e=toMin(a.end), end=e===null?s+30:e;
      const cls={work:'var(--work)',sleep:'var(--sleep)',meal:'var(--food)'}[a.type]||'var(--other)';
      const put=(col,from,to,label)=>blocks.push(`<div class="wk-block" title="${esc(label)}" style="top:${from/1440*100}%;height:${Math.max(1.2,(to-from)/1440*100)}%;--c:${cls}">${esc(label)}</div>`);
      if(end>=s) put(di,s,end,a.label||a.type);
      else {
        put(di,s,1440,a.label||a.type);
        if(di<6) S.days[di+1]&&0;
      }
    });
    const tail=(di>0?S.days[di-1].acts:[]).filter(a=>a.on&&toMin(a.start)!==null&&toMin(a.end)!==null&&toMin(a.end)<toMin(a.start)).map(a=>{
      const cls={work:'var(--work)',sleep:'var(--sleep)',meal:'var(--food)'}[a.type]||'var(--other)';
      return `<div class="wk-block" title="${esc(a.label||a.type)}" style="top:0;height:${toMin(a.end)/1440*100}%;--c:${cls}">${esc(a.label||a.type)}</div>`;
    }).join('');
    return `<div class="wk-col">${blocks.join('')}${tail}</div>`;
  }).join('');
  return `
  <div class="panel">
    <h2>Your week</h2>
    <p class="muted">Blue is work, violet is sleep, amber is food, and teal is everything else. Items that run past midnight continue in the next column.</p>
    <div class="week-wrap" style="margin-top:12px">
      <div class="week">
        <div></div>${heads}
        <div class="wk-hours">${hourLabels}</div>${cols}
      </div>
    </div>
  </div>`;
}

function accountPage(){
  const u=S.user;
  const opts=Object.entries(AUDIENCES).map(([k,v])=>`<option value="${k}" ${u.aud===k?'selected':''}>${v}</option>`).join('');
  const initials=(u.name||'You').trim().slice(0,1).toUpperCase();
  return `
  <div class="panel">
    <h2>Your photo</h2>
    <div class="row" style="margin-top:4px;align-items:center">
      <div class="avatar">${u.photo?`<img src="${u.photo}" alt="Your photo">`:initials}</div>
      <div>
        <label for="photo">Choose a photo (under 350 KB)</label>
        <input id="photo" type="file" accept="image/*" style="max-width:260px">
        ${S.photoMsg?`<p class="warn" style="margin:8px 0 0">${S.photoMsg}</p>`:''}
        ${u.photo?`<div class="row" style="margin-top:8px"><button class="btn ghost small" data-act="photo-remove">Remove photo</button></div>`:''}
      </div>
    </div>
  </div>
  <div class="panel">
    <h2>Your details</h2>
    <div class="form" style="margin-top:12px">
      <div><label for="name">First name</label><input id="name" data-k="user.name" value="${esc(u.name)}"></div>
      <div><label for="email">Email (from your sign-in)</label><input id="email" type="email" value="${esc(u.email)}" disabled></div>
      <div><label for="aud">What describes you best?</label>
        <select id="aud" data-k="user.aud" data-rerender="1">${opts}</select></div>
      ${u.aud==='other'?`<div><label for="otherAud">Describe it in a few words</label><input id="otherAud" data-k="user.otherAud" value="${esc(u.otherAud)}"></div>`:''}
      ${u.aud==='business'?`<div><label for="business">Business name (optional)</label><input id="business" data-k="user.business" value="${esc(u.business)}"></div>`:''}
    </div>
  </div>
  <div class="panel">
    <h2>Your goals</h2>
    <p class="muted">Balance shows your progress against these each week.</p>
    <div class="form" style="margin-top:12px">
      <div><label for="gs">Sleep goal (hours per night)</label><input id="gs" type="number" min="4" max="12" step="0.5" data-k="goals.sleep" value="${S.goals.sleep}"></div>
      <div><label for="gw">Workouts per week</label><input id="gw" type="number" min="0" max="14" step="1" data-k="goals.workouts" value="${S.goals.workouts}"></div>
    </div>
    <div class="row"><a class="btn" href="#monday">Plan my week</a></div>
    <div class="row"><button class="btn danger small" data-act="logout">Sign out</button></div>
  </div>`;
}

function itemRow(i,j,a,yes,{showEnd=true,showType=false,endLabel='End',startLabel='Start'}={}){
  return `
  <tr>
    <td><input type="checkbox" data-k="days.${i}.acts.${j}.on" ${a.on?'checked':''} aria-label="Item ${j+1} on"></td>
    ${showType?`<td><select data-k="days.${i}.acts.${j}.type" data-rerender="1" aria-label="Item ${j+1} type">${typeOptions(a.type)}</select></td>`:''}
    <td><input type="text" data-k="days.${i}.acts.${j}.label" value="${esc(a.label)}" aria-label="Item ${j+1} name"></td>
    <td><input type="time" data-k="days.${i}.acts.${j}.start" value="${a.start}" aria-label="${startLabel} of item ${j+1}"></td>
    ${showEnd?`<td><input type="time" data-k="days.${i}.acts.${j}.end" value="${a.end}" aria-label="${endLabel} of item ${j+1}"></td>`:''}
    <td><input type="checkbox" data-k="days.${i}.acts.${j}.remind" ${a.remind?'checked':''} ${yes?'':'disabled'} aria-label="Remind for item ${j+1}"></td>
    <td><input type="time" data-k="days.${i}.acts.${j}.remindAt" value="${a.remindAt}" ${yes?'':'disabled'} aria-label="Remind at for item ${j+1}"></td>
    <td><button class="btn ghost small" data-act="del" data-day="${i}" data-idx="${j}">Remove</button></td>
  </tr>`;
}
function timingTable(i,indices,yes,opts){
  const head=`<thead><tr><th>On</th>${opts.showType?'<th>Type</th>':''}<th>Name</th><th>${opts.startLabel}</th>${opts.showEnd?`<th>${opts.endLabel}</th>`:''}<th>Remind</th><th>Remind at (blank = automatic)</th><th></th></tr></thead>`;
  const rows=indices.map(j=>itemRow(i,j,S.days[i].acts[j],yes,opts)).join('');
  return `<div style="overflow-x:auto;margin-top:8px"><table>${head}<tbody>${rows}</tbody></table></div>`;
}

function dayPage(i){
  const d=S.days[i];
  const yes=d.remind===true, no=d.remind===false;
  const idx=t=>d.acts.map((a,j)=>a.type===t?j:-1).filter(j=>j>=0);
  const sleepIdx=idx('sleep'), workIdx=idx('work'), mealIdx=idx('meal');
  const otherIdx=d.acts.map((a,j)=>SECTION_TYPES[a.type]?-1:j).filter(j=>j>=0);
  const warnings=checks(d).map(w=>`<div class="warn">${esc(w)}</div>`).join('');
  const ideas=IDEAS.map(x=>`
    <div class="card">
      <span class="pill">${x.cat}</span><strong>${x.title}</strong><span class="muted">${x.why}</span>
      <div class="row" style="margin-top:4px"><button class="btn small" data-act="idea" data-day="${i}" data-id="${x.id}">Add to ${d.name}</button></div>
    </div>`).join('');
  const prev=(i+6)%7, next=(i+1)%7;
  const offNote=no?'<p class="notice">Reminders are off for this day, so the timings below are kept but will not send. Choose yes to turn them on.</p>':'';
  return `
  <div class="panel">
    <h2>${d.name}</h2>${timeline(d)}
    <p class="question">Do you need a reminder on ${d.name}?</p>
    <div class="answers">
      <button class="btn ${yes?'':'off'}" data-act="remind" data-day="${i}" data-val="true">Yes, remind me</button>
      <button class="btn ${no?'':'off'}" data-act="remind" data-day="${i}" data-val="false">No reminders</button>
    </div>
    ${d.remind===null?'<p class="notice">Choose yes or no. Reminders only send on days you choose yes.</p>':''}
    ${offNote}
  </div>

  <div class="panel">
    <h2 class="sec t-work">Work timings</h2>
    <p class="muted">Each work shift gets a "get ready" reminder automatically, before its start. Use "Remind at" to change that.</p>
    ${workIdx.length?timingTable(i,workIdx,yes,{startLabel:'Start',endLabel:'End',showEnd:true}):empty('work','No work timings for this day. Add a shift to get a reminder before it starts.')}
    <div class="row"><button class="btn ghost small" data-act="add-work" data-day="${i}">+ Add work timing</button></div>
  </div>

  <div class="panel">
    <h2 class="sec t-sleep">Sleep timings</h2>
    <p class="muted">A wind-down reminder is sent 30 minutes before bedtime, and a wake-up reminder at the wake time. Use "Remind at" to change the wind-down time.</p>
    ${sleepIdx.length?timingTable(i,sleepIdx,yes,{startLabel:'Bedtime',endLabel:'Wake time',showEnd:true}):empty('sleep','No sleep timing for this day. Add a bedtime and wake time to get wind-down and wake-up reminders.')}
    <div class="row"><button class="btn ghost small" data-act="add-sleep" data-day="${i}">+ Add sleep timing</button></div>
  </div>

  <div class="panel">
    <h2 class="sec t-food">Food timings</h2>
    <p class="muted">Set a time, or a window such as 12:00 to 14:00 if you can eat any time in it. The reminder fires when the window opens, unless you set "Remind at".</p>
    ${mealIdx.length?timingTable(i,mealIdx,yes,{startLabel:'Start',endLabel:'Window end',showEnd:true}):empty('food','No food timings yet. Add a time or a window, such as 12:00 to 14:00.')}
    <div class="row"><button class="btn ghost small" data-act="add-meal" data-day="${i}">+ Add food timing</button></div>
  </div>

  <div class="panel">
    <h2 class="sec t-other">Other activities</h2>
    <p class="muted">${no?'No reminders for this day. Anything you plan here is kept for reference.':yes?'Tick Remind to get a nudge. Leave "Remind at" blank to use the start time.':'Choose yes or no above before reminders are set.'}</p>
    ${warnings}
    ${otherIdx.length?timingTable(i,otherIdx,yes,{showType:true,startLabel:'Start',endLabel:'End',showEnd:true}):empty('other','No other activities yet. Add a class, workout, rest or anything else.')}
    <div class="row">
      <select data-add-type="${i}" aria-label="Type of activity to add" style="width:auto">${typeOptions('other')}</select>
      <button class="btn ghost small" data-act="add" data-day="${i}">+ Add activity</button>
    </div>
    <div class="row">
      <span class="muted">Copy this day's timings and activities to</span>
      <select data-copy-to="${i}" aria-label="Copy target" style="width:auto">
        <option value="all">all other days</option>
        ${S.days.map((x,k)=>k===i?'':`<option value="${k}">${x.name}</option>`).join('')}
      </select>
      <button class="btn ghost small" data-act="copy" data-day="${i}">Copy</button>
    </div>
  </div>

  ${no?`
  <div class="panel">
    <h2>Plan something for ${d.name}</h2>
    <p class="muted">Pick an idea and it is added to this day. It will not send reminders, because you chose no reminders.</p>
    <div class="grid" style="margin-top:10px">${ideas}</div>
  </div>`:''}

  <div class="row"><a href="#${KEYS[prev]}">← ${DAYS[prev]}</a> · <a href="#${KEYS[next]}">${DAYS[next]} →</a></div>`;
}

/* 24-hour strip for a day: each timing is drawn at its real position. */
function timeline(d){
  const segs=[];
  d.acts.forEach(a=>{
    if(!a.on) return;
    const s=toMin(a.start); if(s===null) return;
    const e=toMin(a.end);
    const cls={work:'t-work',sleep:'t-sleep',meal:'t-food'}[a.type]||'t-other';
    const end=e===null?s+30:e;
    if(end>=s) segs.push([s,end,cls,a.label||a.type]);
    else { segs.push([s,1440,cls,a.label||a.type]); segs.push([0,end,cls,a.label||a.type]); }
  });
  return `<div class="tl" role="img" aria-label="Day timeline">${segs.map(([s,e,c,l])=>`<span class="seg ${c}" style="left:${s/14.4}%;width:${Math.max(0.6,(e-s)/14.4)}%" title="${esc(l)}"></span>`).join('')}<div class="ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>`;
}

function dayStats(d){
  const sum=types=>d.acts.filter(a=>a.on&&types.includes(a.type)).reduce((t,a)=>t+hours(a.start,a.end),0);
  const count=types=>d.acts.filter(a=>a.on&&types.includes(a.type)).length;
  const workBlocks=d.acts.filter(a=>a.on&&a.type==='work').map(a=>hours(a.start,a.end));
  return {
    sleep:sum(['sleep']), work:sum(['work']), study:sum(['study']), commute:sum(['commute']),
    free:sum(['rest','hobby','social']), workouts:count(['workout']), meals:count(['meal']),
    longestWork:workBlocks.length?Math.max(...workBlocks):0,
    reminders:buildReminders(d).length,
    restDay:sum(['work','study','commute'])===0
  };
}

function balancePage(){
  const stats=S.days.map(dayStats);
  const tot=k=>stats.reduce((t,s)=>t+(typeof s[k]==='number'?s[k]:0),0);
  const avg=k=>tot(k)/7;
  const rows=stats.map((s,i)=>`<tr>
      <td><a href="#${KEYS[i]}">${DAYS[i]}</a></td>
      <td class="num">${s.sleep.toFixed(1)}</td><td class="num">${s.work.toFixed(1)}</td><td class="num">${s.study.toFixed(1)}</td>
      <td class="num">${s.commute.toFixed(1)}</td><td class="num">${s.free.toFixed(1)}</td><td class="num">${s.workouts}</td>
      <td class="num">${s.meals}</td><td class="num">${s.longestWork.toFixed(1)}</td><td class="num">${s.reminders}</td>
    </tr>`).join('');
  const bars=(key,max,cls,label)=>stats.map((s,i)=>`<div class="bar-row"><span>${DAYS[i].slice(0,3)} ${label}</span><div class="track"><div class="fill ${cls}" style="width:${Math.min(100,s[key]/max*100)}%"></div></div><span class="val">${s[key].toFixed(1)} h</span></div>`).join('');
  const restDays=stats.filter(s=>s.restDay).length;
  const sleepPct=Math.min(100,avg('sleep')/S.goals.sleep*100);
  const workoutPct=Math.min(100,tot('workouts')/Math.max(1,S.goals.workouts)*100);
  const sugg=restSuggestions();
  const suggHtml=sugg.length?sugg.map(x=>`<div class="warn">${esc(x)}</div>`).join(''):'<div class="ok-note">No rest problems found. Every work shift has at least 11 hours of rest before the next one.</div>';
  return `
  <div class="panel">
    <h2>Your week at a glance</h2>
    <p class="muted">Sleep, work and free time for every day, with week totals and averages.</p>
    <div class="grid" style="margin-top:12px">
      <div class="kpi"><b data-count="${avg('sleep')}" data-dec="1" data-suffix=" h">${avg('sleep').toFixed(1)} h</b><span>Average sleep per day</span></div>
      <div class="kpi"><b data-count="${tot('work')}" data-dec="1" data-suffix=" h">${tot('work').toFixed(1)} h</b><span>Work this week</span></div>
      <div class="kpi"><b data-count="${avg('work')}" data-dec="1" data-suffix=" h">${avg('work').toFixed(1)} h</b><span>Average work per day</span></div>
      <div class="kpi"><b data-count="${tot('free')}" data-dec="1" data-suffix=" h">${tot('free').toFixed(1)} h</b><span>Free time this week</span></div>
      <div class="kpi"><b data-count="${tot('meals')}" data-dec="0">${tot('meals')}</b><span>Food timings this week</span></div>
      <div class="kpi"><b data-count="${restDays}" data-dec="0">${restDays}</b><span>Days with no work, study or commute</span></div>
    </div>
  </div>

  <div class="panel">
    <h2>Progress against your goals</h2>
    <div class="bar-row"><span>Sleep, average</span><div class="track"><div class="fill ok" style="width:${sleepPct}%"></div></div><span class="val">${avg('sleep').toFixed(1)} / ${S.goals.sleep} h</span></div>
    <div class="bar-row"><span>Workouts</span><div class="track"><div class="fill" style="width:${workoutPct}%"></div></div><span class="val">${tot('workouts')} / ${S.goals.workouts}</span></div>
    <p class="notice">Change your goals in Profile.</p>
  </div>

  <div class="panel">
    <h2>Rest check</h2>
    <p class="muted">Suggestions for shifts that leave less than 11 hours of rest.</p>
    <div style="margin-top:8px">${suggHtml}</div>
  </div>

  <div class="panel">
    <h2>Per day</h2>
    <div style="overflow-x:auto;margin-top:8px">
    <table>
      <thead><tr><th>Day</th><th class="num">Sleep (h)</th><th class="num">Work (h)</th><th class="num">Study (h)</th><th class="num">Commute (h)</th><th class="num">Free (h)</th><th class="num">Workouts</th><th class="num">Food</th><th class="num">Longest work (h)</th><th class="num">Reminders</th></tr></thead>
      <tbody>${rows}
        <tr class="total"><td>Week total</td>
          <td class="num">${tot('sleep').toFixed(1)}</td><td class="num">${tot('work').toFixed(1)}</td><td class="num">${tot('study').toFixed(1)}</td>
          <td class="num">${tot('commute').toFixed(1)}</td><td class="num">${tot('free').toFixed(1)}</td><td class="num">${tot('workouts')}</td>
          <td class="num">${tot('meals')}</td><td class="num">${Math.max(0,...stats.map(s=>s.longestWork)).toFixed(1)}</td><td class="num">${tot('reminders')}</td></tr>
        <tr class="total"><td>Daily average</td>
          <td class="num">${avg('sleep').toFixed(1)}</td><td class="num">${avg('work').toFixed(1)}</td><td class="num">${avg('study').toFixed(1)}</td>
          <td class="num">${avg('commute').toFixed(1)}</td><td class="num">${avg('free').toFixed(1)}</td><td class="num">${avg('workouts').toFixed(1)}</td>
          <td class="num">${avg('meals').toFixed(1)}</td><td class="num">–</td><td class="num">${avg('reminders').toFixed(1)}</td></tr>
      </tbody>
    </table>
    </div>
  </div>

  <div class="panel">
    <h2>Sleep and work by day</h2>
    <p class="muted">Sleep is shown out of 10 hours and work out of 12 hours, so the bars are comparable.</p>
    <div style="margin-top:8px">${bars('sleep',10,'ok','sleep')}</div>
    <div style="margin-top:8px">${bars('work',12,'','work')}</div>
  </div>`;
}

function remindersPage(){
  const f=S.filter;
  const groups={all:null,work:['work','study','commute'],workout:['workout'],meal:['meal'],sleep:['sleep']};
  const days=S.days.filter(d=>d.remind===true);
  const filterBar=`<div class="row">${Object.keys(groups).map(k=>`<button class="btn small ${f===k?'':'off'}" data-act="filter" data-val="${k}">${k==='all'?'All':k.charAt(0).toUpperCase()+k.slice(1)}</button>`).join('')}</div>`;
  if(!days.length) return `<div class="panel"><h2>Reminders</h2><p class="muted">No days have reminders turned on yet. Open a day and choose yes to start.</p>${empty('sleep','Nothing to remind you about yet.')}</div>`;
  return `
  <div class="panel">
    <h2>Reminders</h2>
    <p class="muted">Reminders are created automatically from each day's work, sleep and food timings. Quiet hours and the lead time are set in <a href="#preferences">Preferences</a>.</p>
    ${filterBar}
    ${previewHtml()}
  </div>
  ${days.map(d=>{
    const items=buildReminders(d).filter(i=>!groups[f]||groups[f].includes(i.group));
    return `<div class="panel"><h2>${d.name}</h2>${items.length?items.map(i=>`
      <div class="rem g-${i.group}"><div class="t">${fmt(i.t)}</div><div class="k">${esc(i.type)}<br>${esc(i.span)}</div><div class="msg"><div class="ntitle">${esc(i.title||'')}</div>${esc(i.msg)}<div style="margin-top:6px"><button class="btn ghost small" data-act="snooze" data-key="${esc(i.key)}">Snooze 10 min</button></div></div></div>`).join(''):'<p class="muted">Nothing matches this filter for this day.</p>'}</div>`;
  }).join('')}`;
}

function ideasPage(){
  const cats=['all',...new Set(IDEAS.map(x=>x.cat))];
  const shown=IDEAS.filter(x=>S.ideaCat==='all'||x.cat===S.ideaCat);
  return `
  <div class="panel">
    <h2>Ideas for your free time</h2>
    <p class="muted">Use these on days with no reminders, or star the ones you like.</p>
    <div class="row">${cats.map(c=>`<button class="btn small ${S.ideaCat===c?'':'off'}" data-act="idea-cat" data-val="${c}">${c==='all'?'All':c}</button>`).join('')}</div>
  </div>
  <div class="grid">${shown.map(x=>`
    <div class="card">
      <div class="row" style="margin:0;justify-content:space-between"><span class="pill">${x.cat}</span>
        <button class="star" data-act="fav" data-id="${x.id}" aria-label="${S.favs.includes(x.id)?'Remove from favourites':'Add to favourites'}" style="background:none;border:none;color:var(--warn);font-size:1.1rem;cursor:pointer">${S.favs.includes(x.id)?'★':'☆'}</button></div>
      <strong>${x.title}</strong><span class="muted">${x.why}</span>
    </div>`).join('')}</div>`;
}

function helpPage(){
  const qa=[
    ['How do reminders work?','For each day, choose yes or no. On a yes day, each work shift, sleep block, food timing and activity with Remind ticked creates a reminder at its time, or at the time you set in "Remind at".'],
    ['What is a food window?','A window such as 12:00 to 14:00 means you can eat any time in that range. The reminder fires when the window opens, unless you set "Remind at".'],
    ['Why do sleep blocks have two reminders?','A wind-down reminder is sent 30 minutes before bedtime, and a wake-up reminder is sent at the wake time.'],
    ['Do quiet hours hide every reminder?','Yes. Quiet hours hide every reminder that falls inside them, including sleep, work and food. Check them against your shifts.'],
    ['What is the rest check?','It looks at every work shift in the week. If two shifts have less than 11 hours between them, it suggests a new start time.'],
    ['Can I undo a change?','Yes. Undo last change in the header reverts the most recent edit, up to 30 steps back during this visit.'],
    ['Is my data private?','Your week is stored in a database in Belgium (EU) and only your account can read or change it. You can sign out from Profile at any time.'],
    ['Does this give medical advice?','No. It helps you plan your time. For sleep, food or exercise concerns, speak to a doctor or dietitian.']
  ];
  return `
  <div class="panel">
    <h2>Frequently asked questions</h2>
    ${qa.map(([q,a])=>`<details><summary>${q}</summary><p>${a}</p></details>`).join('')}
  </div>
  <div class="panel">
    <h2>Need more?</h2>
    <p class="muted">Start on Home, then add your own timings for each day. Use the Week page to see the whole week at once.</p>
  </div>`;
}

function preferencesPage(){
  return `
  <div class="panel">
    <h2>Reminder preferences</h2>
    <div class="form" style="margin-top:10px">
      <div><label for="lead">Remind me before a work or other timed item (when no "Remind at" is set)</label>
        <select id="lead" data-k="lead" data-rerender="1">
          ${[15,30,60].map(v=>`<option value="${v}" ${v===+S.lead?'selected':''}>${v} minutes</option>`).join('')}
        </select></div>
      <div><label for="channel">Send reminders by</label>
        <select id="channel" data-k="channel" data-rerender="1">
          <option value="email" ${S.channel==='email'?'selected':''}>Email</option>
          <option value="mobile" ${S.channel==='mobile'?'selected':''}>Mobile notification</option>
        </select></div>
      <div><label for="tone">Reminder tone</label>
        <select id="tone" data-k="tone" data-rerender="1">
          ${Object.entries(TONES).map(([k,v])=>`<option value="${k}" ${S.tone===k?'selected':''}>${v}</option>`).join('')}
        </select></div>
      <div>
        <label><input type="checkbox" data-k="quiet.on" data-rerender="1" ${S.quiet.on?'checked':''}> Quiet hours (no reminders in this window)</label>
        ${S.quiet.on?`<div class="muted" style="margin-top:6px">From <input type="time" data-k="quiet.start" value="${S.quiet.start}" style="width:110px;display:inline-block"> to <input type="time" data-k="quiet.end" value="${S.quiet.end}" style="width:110px;display:inline-block"></div>`:''}
      </div>
    </div>
    <label style="margin-top:8px"><input type="checkbox" data-k="quiet.exempt" ${S.quiet.exempt?'checked':''}> Let work and sleep reminders through quiet hours</label>
    <p class="notice">Quiet hours hide every other reminder in the window. Keep the box above ticked for night shifts.</p>
    <h2 style="margin-top:18px">Notifications on this device</h2>
    <p class="muted">Allow notifications so reminders can reach this phone or computer, even when Clockwise is closed.</p>
    <div class="row"><button class="btn" data-act="push-on">Turn on reminders on this device</button></div>
    ${S.pushMsg?`<p class="notice">${esc(S.pushMsg)}</p>`:''}
    ${CFG.features&&CFG.features.pushLive?'':'<p class="notice">Reminder delivery is being switched on. Turning this on now means you are ready when it starts.</p>'}
  </div>`;
}

const PAGE_FN={login:loginPage,welcome:welcomePage,home:homePage,week:weekPage,account:accountPage,balance:balancePage,reminders:remindersPage,ideas:ideasPage,help:helpPage,preferences:preferencesPage};

/* ---------- sign in: Google first, email code as an optional fallback ---------- */
const GOOGLE_ICON=`<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true" style="vertical-align:-4px;margin-right:8px"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
let codeSentTo='';
function loginPage(){
  const msg=S.loginMsg?`<p class='warn' style='margin:10px 0 0'>${esc(S.loginMsg)}</p>`:'';
  const hero=entryHero(`Your personal routine planner`,`<span class='brand'>Clockwise</span>`,`Plan work, sleep, food and rest for every day. Reminders arrive at the times you choose.`,['⏰ Smart reminders','🌙 Shift-friendly','📊 Weekly balance','💡 Ideas for rest']);
  if(!authKnown) return hero+`<div class='panel' style='text-align:center'><p class='muted' style='margin:0'>Loading…</p></div>`;
  const emailCode=CFG.features&&CFG.features.emailCode;
  const codeBlock=!emailCode?'':(!codeSentTo
    ? `<hr style='border:none;border-top:1px solid var(--line);margin:18px 0'><p class='muted'>No Google account? Get a sign-in code by email.</p><div class='form'><div><label for='li-email'>Email</label><input id='li-email' type='email' autocomplete='email' placeholder='you@example.com'></div></div><div class='row'><button class='btn ghost' data-act='code-send'>Email me a code</button></div>`
    : `<hr style='border:none;border-top:1px solid var(--line);margin:18px 0'><p class='muted'>Enter the 6-digit code we sent to ${esc(codeSentTo)}. It expires in 10 minutes.</p><div class='form'><div><label for='li-code'>6-digit code</label><input id='li-code' inputmode='numeric' maxlength='6' autocomplete='one-time-code'></div></div><div class='row'><button class='btn' data-act='code-verify'>Verify and sign in</button><button class='btn ghost small' data-act='code-reset'>Use a different email</button></div>`);
  return hero+`<div class='panel' style='max-width:520px;margin-left:auto;margin-right:auto;text-align:center'>
    <h2>Sign in to start planning</h2>
    <p class='muted'>Use your Google account. Your week is private to you and stays in sync on every device.</p>
    <div class='row' style='justify-content:center;margin-top:16px'><button class='btn' data-act='google' style='padding:12px 22px;font-size:1rem'>${GOOGLE_ICON}Continue with Google</button></div>
    <div style='text-align:left'>${codeBlock}</div>
    ${msg}
  </div>`;
}
async function googleSignIn(){
  S.loginMsg='';
  try{ await signInWithPopup(auth,googleProvider); }
  catch(e){
    if(e.code==='auth/popup-blocked'||e.code==='auth/operation-not-supported-in-this-environment'){ await signInWithRedirect(auth,googleProvider); return; }
    if(e.code==='auth/popup-closed-by-user'||e.code==='auth/cancelled-popup-request') return;
    S.loginMsg='Google sign-in did not work. Please try again.'; console.error(e); render();
  }
}
async function emailCodeSend(){
  const em=(app.querySelector('#li-email')?.value||'').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)){S.loginMsg='Enter a valid email address.'; render(); return;}
  try{ await httpsCallable(fns,'sendEmailCode')({email:em}); codeSentTo=em; S.loginMsg=''; }
  catch(e){ S.loginMsg=e.message||'We could not send the code.'; }
  render();
}
async function emailCodeVerify(){
  const code=(app.querySelector('#li-code')?.value||'').trim();
  try{ const r=await httpsCallable(fns,'verifyEmailCode')({email:codeSentTo,code}); await signInWithCustomToken(auth,r.data.token); codeSentTo=''; S.loginMsg=''; }
  catch(e){ S.loginMsg=e.message||'That code did not work.'; render(); }
}
function signOutNow(){ signOut(auth); location.hash='#login'; }

/* ---------- reminders on this device (web push) ---------- */
async function enablePush(){
  S.pushMsg='';
  try{
    if(!(await messagingSupported())) throw new Error('This browser does not support notifications. On iPhone, add Clockwise to your Home Screen first.');
    const perm=await Notification.requestPermission();
    if(perm!=='granted') throw new Error('Notifications are blocked. Allow them for this site in your browser settings.');
    const reg=await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    const token=await getToken(getMessaging(app_),{vapidKey:VAPID_KEY,serviceWorkerRegistration:reg});
    await setDoc(docRef(),{fcmToken:token,tz:Intl.DateTimeFormat().resolvedOptions().timeZone,lead:+S.lead||30},{merge:true});
    S.pushMsg='Reminders are on for this device.';
  }catch(e){ S.pushMsg=e.message||'Could not turn on reminders.'; console.error(e); }
  render();
}

/* ---------- motion helpers ---------- */
function countUp(){
  document.querySelectorAll('[data-count]').forEach(el=>{
    const end=+el.dataset.count, dec=+(el.dataset.dec||0), suf=el.dataset.suffix||'';
    const start=performance.now();
    const tick=now=>{
      const p=Math.min(1,(now-start)/900);
      el.textContent=(end*(1-Math.pow(1-p,3))).toFixed(dec)+suf;
      if(p<1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
function confetti(){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors=['#3b82f6','#7c5cf0','#f59e0b','#14b8a6','#ef4444'];
  const box=document.createElement('div');
  box.className='confetti';
  for(let k=0;k<60;k++){
    const s=document.createElement('span');
    s.style.left=(Math.random()*100)+'vw';
    s.style.background=colors[k%colors.length];
    s.style.animationDelay=(Math.random()*0.4)+'s';
    s.style.transform='rotate('+(Math.random()*360)+'deg)';
    box.appendChild(s);
  }
  document.body.appendChild(box);
  setTimeout(()=>box.remove(),2800);
}

/* ---------- render and routing ---------- */
function render(){
  const p=S.page, app=$('#app');
  app.innerHTML=pageHero(p)+(KEYS.includes(p)?dayPage(KEYS.indexOf(p)):PAGE_FN[p]());
  app.classList.remove('enter'); void app.offsetWidth; app.classList.add('enter');
  document.querySelectorAll('#nav a').forEach(a=>a.classList.toggle('on',a.dataset.page===p||(KEYS.includes(p)&&a.dataset.page==='home')));
  $('#nav').style.display=S.acct?'flex':'none';
  $('#undo').style.display=S.acct?'':'none';
  $('#undo').disabled=!S.history.length;
  if(p==='balance') countUp();
}
function route(){
  let h=(location.hash||'#home').slice(1);
  if(!PAGES.includes(h)) h='home';
  if(!S.acct){
    h='login';
  }else{
    if(!ready){ // signed in, week still loading
      S.page='loading';
      $('#app').innerHTML=`<div class='panel' style='text-align:center;margin-top:40px'><p class='muted' style='margin:0'>Loading your week…</p></div>`;
      $('#nav').style.display='none'; $('#undo').style.display='none';
      return;
    }
    if(h==='login') h='home';
    if(!S.onboarded&&h==='home') h='welcome';
  }
  S.page=h;
  render();
  window.scrollTo(0,0);
}
function setPath(obj,path,val){
  const k=path.split('.'); let o=obj;
  for(let i=0;i<k.length-1;i++) o=o[isNaN(k[i])?k[i]:+k[i]];
  o[k[k.length-1]]=val;
}
const valueOf=t=>t.type==='checkbox'?t.checked:(t.type==='number'?+t.value:t.value);

/* ---------- events ---------- */
const app=$('#app');
app.addEventListener('input',e=>{
  const t=e.target,k=t.dataset.k;
  if(!k||t.dataset.rerender) return;
  setPath(S,k,valueOf(t));
  save();
});
app.addEventListener('change',e=>{
  const t=e.target;
  if(t.id==='photo'){
    const f=t.files[0]; if(!f) return;
    if(f.size>350000){S.photoMsg='That photo is over 350 KB. Choose a smaller one.'; render(); return;}
    const r=new FileReader();
    r.onload=()=>{S.user.photo=String(r.result); S.photoMsg=''; save(); render();};
    r.readAsDataURL(f);
    return;
  }
  const k=t.dataset.k; if(!k) return;
  setPath(S,k,valueOf(t));
  save();
  if(t.dataset.rerender||t.type==='checkbox') render();
});
const MUT=['remind','add','add-work','add-sleep','add-meal','del','idea','copy','all-on','all-off','example','clear-confirm','sample','busy'];
app.addEventListener('click',e=>{
  const b=e.target.closest('[data-act]');
  if(!b) return;
  const act=b.dataset.act, i=+b.dataset.day;
  if(MUT.includes(act)) snap();
  switch(act){
    case 'remind': {
      const was=S.days[i].remind, val=b.dataset.val==='true';
      S.days[i].remind=val;
      if(was!==true&&val===true) confetti();
      break;
    }
    case 'add': {
      const type=app.querySelector(`[data-add-type="${i}"]`).value;
      S.days[i].acts.push(mk(type,TYPES[type].label)); break;
    }
    case 'add-work': S.days[i].acts.push(mk('work','Work shift','18:00','22:00')); break;
    case 'add-sleep': S.days[i].acts.push(mk('sleep','Sleep','23:30','07:00')); break;
    case 'add-meal': S.days[i].acts.push(mk('meal','Meal','12:00','14:00')); break;
    case 'del': S.days[i].acts.splice(+b.dataset.idx,1); break;
    case 'idea': {
      const x=IDEAS.find(z=>z.id===b.dataset.id);
      if(x) S.days[i].acts.push(mk(x.type,x.label,'12:00','13:00'));
      break;
    }
    case 'fav': {
      const id=b.dataset.id;
      S.favs=S.favs.includes(id)?S.favs.filter(x=>x!==id):[...S.favs,id];
      break;
    }
    case 'idea-cat': S.ideaCat=b.dataset.val; break;
    case 'filter': S.filter=b.dataset.val; break;
    case 'snooze': S.snooze[b.dataset.key]=(S.snooze[b.dataset.key]||0)+10; break;
    case 'check': S.checklist[b.dataset.key]=!S.checklist[b.dataset.key]; break;
    case 'busy': S.days.forEach(d=>d.acts.forEach(a=>{if(['rest','hobby','social','chores','other'].includes(a.type)) a.on=false;})); break;
    case 'copy': {
      const to=app.querySelector(`[data-copy-to="${i}"]`).value;
      const src=S.days[i];
      const targets=to==='all'?S.days.map((_,k)=>k).filter(k=>k!==i):[+to];
      targets.forEach(k=>{S.days[k].acts=src.acts.map(a=>({...a}));});
      break;
    }
    case 'all-on': S.days.forEach(d=>d.remind=true); confetti(); break;
    case 'all-off': S.days.forEach(d=>d.remind=false); break;
    case 'sample': S.days=sampleWeek(b.dataset.val); confetti(); break;
    case 'ob-aud': S.user.aud=b.dataset.val; break;
    case 'ob-start': {
      const v=b.dataset.val;
      S.days=emptyDays();
      S.onboarded=true; save(); confetti();
      location.hash='#home';
      route();
      return;
    }
    case 'photo-remove': S.user.photo=''; break;
    case 'preview-next': S.previewIdx=(S.previewIdx||0)+1; break;
    case 'logout': signOutNow(); return;
    case 'google': googleSignIn(); return;
    case 'code-send': emailCodeSend(); return;
    case 'code-verify': emailCodeVerify(); return;
    case 'code-reset': codeSentTo=''; S.loginMsg=''; break;
    case 'push-on': enablePush(); return;
    case 'clear-confirm':
      // Two clicks: browsers block confirm(), so the first click arms the button.
      if(b.dataset.state==='1'){S.days=emptyDays();}
      else{b.dataset.state='1'; b.textContent='Click again to clear'; b.classList.add('danger'); S.history.pop(); return;}
      break;
    default: return;
  }
  save();
  render();
});
$('#undo').addEventListener('click',undo);
window.addEventListener('hashchange',route);
route();
onAuthStateChanged(auth,user=>{ authKnown=true; watchUser(user); });

/* Live animated wallpaper: drifting colour fields and floating particles.
   Palette follows the time of day. Stops when the page is hidden.
   With reduced motion on, it draws one still frame. */
(function(){
  const cv=document.getElementById('bg'); if(!cv) return;
  const ctx=cv.getContext('2d');
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dark=matchMedia('(prefers-color-scheme: dark)').matches;
  const hr=new Date().getHours(), night=hr<6||hr>=21;
  const base=dark?'#0f1218':'#eef3fb';
  const pal=night?['#2a3f8f','#5b3a8f','#0f6b7a','#3d2a7a']:['#8ec5ff','#a8f0dc','#ffd3a1','#c9b6ff'];
  const strength=dark?0.42:0.45;
  let w=1,h=1,blobs=[],dots=[];
  const hexA=(hex,a)=>{const n=parseInt(hex.slice(1),16);return `rgba(${n>>16&255},${n>>8&255},${n&255},${a})`;};
  function size(){
    const dpr=Math.min(2,window.devicePixelRatio||1);
    w=window.innerWidth; h=window.innerHeight;
    cv.width=w*dpr; cv.height=h*dpr;
    ctx.setTransform(dpr,0,0,dpr,0,0);
  }
  function seed(){
    blobs=pal.map(c=>({c,ph:Math.random()*6.283,ax:0.12+Math.random()*0.14,ay:0.10+Math.random()*0.14,cx:0.15+Math.random()*0.7,cy:0.15+Math.random()*0.7,r:0.35+Math.random()*0.25,sp:0.0004+Math.random()*0.0003}));
    dots=Array.from({length:70},()=>({x:Math.random(),y:Math.random(),s:0.6+Math.random()*2,v:0.00004+Math.random()*0.00008,a:0.3+Math.random()*0.5}));
  }
  function draw(t){
    ctx.fillStyle=base; ctx.fillRect(0,0,w,h);
    blobs.forEach(b=>{
      const x=(b.cx+Math.sin(t*b.sp+b.ph)*b.ax)*w;
      const y=(b.cy+Math.cos(t*b.sp*0.8+b.ph)*b.ay)*h;
      const r=b.r*Math.max(w,h);
      const g=ctx.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,hexA(b.c,strength)); g.addColorStop(1,hexA(b.c,0));
      ctx.fillStyle=g; ctx.fillRect(0,0,w,h);
    });
    dots.forEach(d=>{
      if(!reduce) d.y-=d.v*16;
      if(d.y<0){d.y=1; d.x=Math.random();}
      ctx.beginPath();
      ctx.fillStyle=`rgba(255,255,255,${(dark?0.2:0.5)*d.a})`;
      ctx.arc(d.x*w,d.y*h,d.s,0,6.283);
      ctx.fill();
    });
  }
  function loop(t){
    if(!document.hidden) draw(t);
    if(!reduce) requestAnimationFrame(loop);
  }
  window.addEventListener('resize',()=>{size(); if(reduce) draw(0);});
  size(); seed();
  if(reduce) draw(0); else requestAnimationFrame(loop);
})();
