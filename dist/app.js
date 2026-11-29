import { supabaseUrl, supabasePublishableKey } from './config.js';
import { adminScreen } from './admin.js';

const app = document.querySelector('#app');
const action = document.querySelector('#session-action');
const viewer = document.querySelector('#viewer');
const viewerContent = document.querySelector('#viewer-content');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const dateKey = date => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
const dateLabel = key => key ? key.slice(5).replace('-', '/') : '';
let db;
let classInfo;
let selectedDay = today();
let month = selectedDay.slice(0,7);
let tab = 'calendar';
const bucket = 'sh-materials';
const unwrap = async request => {
  const {data,error} = await request;
  if (error) throw error;
  return data;
};
const signed = path => unwrap(db.storage.from(bucket).createSignedUrl(path, 120)).then(result => result.signedUrl);
function submit(form, handle) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const buttons = [...form.querySelectorAll('button[type="submit"],button:not([type])')];
    const status = form.querySelector('.status');
    buttons.forEach(button => button.disabled = true);
    if (status) status.textContent = '';
    try { await handle(new FormData(form)); }
    catch (error) { if (status) status.textContent = error.message || '다시 시도해줘.'; }
    finally { buttons.forEach(button => button.disabled = false); }
  });
}
function entrance() {
  document.querySelector('#student-menu')?.remove();
  app.replaceChildren(document.querySelector('#entrance').content.cloneNode(true));
  action.textContent = '관리자';
  action.onclick = login;
  submit(app.querySelector('form'), async data => {
    if (!db) throw new Error('사이트 연결을 준비하고 있어.');
    const { data: { session } } = await db.auth.getSession();
    if (!session) await unwrap(db.auth.signInAnonymously());
    if (!await unwrap(db.rpc('join_class',{input_code:data.get('code')}))) throw new Error('반 코드를 확인해줘.');
    await start();
  });
}
function login() {
  app.innerHTML = '<section class="entrance"><h1>관리자 로그인</h1><form><label>이메일<input name="email" type="email" autocomplete="username" required></label><label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label><button class="primary">로그인</button><p class="status" role="status"></p></form></section>';
  action.textContent = '학생 입장';
  action.onclick = entrance;
  submit(app.querySelector('form'), async data => {
    if (!db) throw new Error('사이트 연결을 준비하고 있어.');
    await unwrap(db.auth.signInWithPassword({email:data.get('email'),password:data.get('password')}));
    if (!await unwrap(db.rpc('is_admin'))) {
      await db.auth.signOut({scope:'local'});
      throw new Error('관리자 권한이 없는 계정이야.');
    }
    await start();
  });
}
async function openPdf(path,name) {
  const url = await signed(path);
  document.querySelector('#viewer-title').textContent = name;
  viewerContent.innerHTML = '<p style="padding:0 1rem"><a target="_blank" rel="noopener">PDF 새 창에서 열기</a></p><iframe title="수업 필기 PDF"></iframe>';
  viewerContent.querySelector('a').href = url;
  viewerContent.querySelector('iframe').src = url;
  viewer.showModal();
}
document.querySelector('#viewer-close').onclick = () => viewer.close();
viewer.addEventListener('close', () => viewerContent.replaceChildren());

async function student() {
  action.textContent = '나가기';
  action.onclick = logout;
  document.querySelector('#student-menu')?.remove();
  const menu = document.createElement('nav');
  menu.id = 'student-menu';
  menu.className = 'header-tabs';
  menu.setAttribute('aria-label', '학생 메뉴');
  menu.innerHTML = `<button type="button" id="calendar-tab">${escape(classInfo.name)}</button>
    <button type="button" id="concept-tab">개념 정리</button>`;
  action.before(menu);
  app.innerHTML = '<section class="panel" id="student-content"></section><p class="status" id="view-status" role="status"></p>';
  const calendarButton = menu.querySelector('#calendar-tab');
  const conceptButton = menu.querySelector('#concept-tab');
  const show = () => {
    const calendarActive = tab === 'calendar';
    const current = calendarActive ? calendarButton : conceptButton;
    const inactive = calendarActive ? conceptButton : calendarButton;
    current.classList.add('primary');
    current.setAttribute('aria-current', 'true');
    inactive.classList.remove('primary');
    inactive.removeAttribute('aria-current');
    app.querySelector('#view-status').textContent = '';
    app.querySelector('#student-content').replaceChildren();
    return (calendarActive ? calendar() : concepts()).catch(showError);
  };
  const choose = nextTab => {
    tab = nextTab;
    return show();
  };
  calendarButton.onclick = () => choose('calendar');
  conceptButton.onclick = () => choose('concept');
  await show();
}
function showError(error) {
  const target = document.querySelector('#view-status');
  if (target) target.textContent = error.message;
}
async function calendar() {
  const classId = classInfo.id;
  const content = app.querySelector('#student-content');
  const shownMonth = month;
  const [year,monthNumber] = shownMonth.split('-').map(Number);
  const first = new Date(year,monthNumber-1,1);
  const end = new Date(year,monthNumber,1);
  const [lessons,notices] = await Promise.all([
    unwrap(db.from('lessons').select('*,homework(*),lesson_files(*)').eq('class_id',classId).eq('published',true).gte('lesson_date',dateKey(first)).lt('lesson_date',dateKey(end))),
    unwrap(db.from('notices').select('*,notice_classes!inner(class_id)').eq('notice_classes.class_id',classId).eq('published',true).order('created_at',{ascending:false}))
  ]);
  if (tab !== 'calendar' || month !== shownMonth || !content.isConnected) return;
  if (!selectedDay.startsWith(shownMonth)) selectedDay = lessons.map(row=>row.lesson_date).sort().at(-1) ?? dateKey(first);
  const dayButtons = [];
  for(let date=new Date(first); date<end; date.setDate(date.getDate()+1)) {
    const key=dateKey(date);
    const entries=lessons.filter(row=>row.lesson_date===key);
    const events=notices.filter(row=>row.event_date===key);
    const summary=entries.flatMap(row=>row.homework.map(task=>task.body)).concat(entries.some(row=>row.lesson_files.length)?['수업 필기']:[],events.map(row=>row.title));
    dayButtons.push(`<button class="day ${key===selectedDay?'active':''}" data-day="${key}">${date.getDate()}${summary.map(item=>`<small>${escape(item)}</small>`).join('')}</button>`);
  }
  const entries=lessons.filter(row=>row.lesson_date===selectedDay);
  const events=notices.filter(row=>row.event_date===selectedDay);
  const noticeCard = row => `<details class="record"><summary>${escape(row.title)} ${row.event_date?dateLabel(row.event_date):''}</summary><p>${escape(row.body)}</p></details>`;
  content.innerHTML = `${notices.length?`<h2>공지</h2>${notices.slice(0,5).map(noticeCard).join('')}`:''}
    <div class="toolbar"><button data-shift="-1">이전 달</button><h2>${year}년 ${monthNumber}월</h2><button data-shift="1">다음 달</button></div>
    <div class="calendar">${[...'일월화수목금토'].map(day=>`<div class="weekday">${day}</div>`).join('')}${'<div class="blank"></div>'.repeat(first.getDay())}${dayButtons.join('')}</div>
    <section class="records"><h3>${dateLabel(selectedDay)}</h3>${entries.map(row=>`<div class="record"><span class="pill">${row.kind}</span>${row.homework.sort((a,b)=>a.position-b.position).map(task=>`<p>숙제 · ${escape(task.body)} ${task.due_date?`<strong>${dateLabel(task.due_date)}까지</strong>`:''}</p>`).join('')}${row.lesson_files.sort((a,b)=>a.position-b.position).map(file=>`<button data-pdf="${escape(file.path)}" data-name="${escape(file.name)}">수업 필기 보기</button>`).join('')}</div>`).join('')}${events.map(noticeCard).join('')}${entries.length||events.length?'':'<p>등록된 자료가 없어.</p>'}</section>`;
  content.querySelectorAll('[data-day]').forEach(button=>button.onclick=()=>{selectedDay=button.dataset.day;calendar().catch(showError);});
  content.querySelectorAll('[data-shift]').forEach(button=>button.onclick=()=>{month=dateKey(new Date(year,monthNumber-1+Number(button.dataset.shift),1)).slice(0,7);calendar().catch(showError);});
  content.querySelectorAll('[data-pdf]').forEach(button=>button.onclick=()=>openPdf(button.dataset.pdf,button.dataset.name).catch(showError));
}
const firstSemesterBooks = ['1031 고급 B', '1031 고급 A'];
const bookKey = name => name.replace(/\s+/g, '').toUpperCase();

async function concepts() {
  const content = app.querySelector('#student-content');
  const books = await unwrap(db.from('textbooks')
    .select('*,units!inner(*,concept_posts!inner(*,concept_files(*),concept_classes!inner(class_id)))')
    .eq('units.concept_posts.published', true)
    .eq('units.concept_posts.concept_classes.class_id', classInfo.id)
    .order('name'));
  if (tab !== 'concept' || !content.isConnected) return;
  const posts = new Map();
  const renderPost = post => {
    posts.set(post.id, post);
    return `<details class="record" data-post="${post.id}"><summary>${escape(post.title)}</summary><p>${escape(post.body)}</p><div class="media"></div></details>`;
  };
  const renderUnit = (number, entries) => `<details class="record"><summary>${number}단원</summary>
    ${entries.length ? entries.map(renderPost).join('') : '<p>해당 단원 수업 후 개념 정리가 업로드 됩니다.</p>'}
  </details>`;
  const renderBook = (name, units) => `<details class="record concept-book"><summary>${escape(name)}</summary>${units.map(([number, entries]) => renderUnit(number, entries)).join('')}</details>`;
  const semester = firstSemesterBooks.map(name => {
    const matching = books.filter(book => bookKey(book.name) === bookKey(name));
    const units = Array.from({length: 10}, (_, index) => {
      const number = index + 1;
      const entries = matching.flatMap(book => book.units.filter(unit => unit.number === number).flatMap(unit => unit.concept_posts));
      return [number, entries];
    });
    return renderBook(name, units);
  });
  const otherBooks = books.filter(book => !firstSemesterBooks.some(name => bookKey(name) === bookKey(book.name)));
  content.innerHTML = `<h2>1학기</h2>${semester.join('')}${otherBooks.length ? '<h2>다른 교재</h2>' + otherBooks.map(book => renderBook(book.name, book.units.sort((a,b)=>a.number-b.number).map(unit => [unit.number, unit.concept_posts]))).join('') : ''}`;
  content.querySelectorAll('[data-post]').forEach(details=>details.ontoggle=async()=>{
    if(!details.open || details.dataset.loaded)return;
    details.dataset.loaded='true';
    const files=posts.get(details.dataset.post).concept_files.sort((a,b)=>a.position-b.position);
    try{
      const nodes=await Promise.all(files.map(async file=>{
        const node=document.createElement(file.kind==='video'?'video':'img');
        node.className='concept-media';
        if(file.kind==='video') {node.controls=true;node.preload='metadata';}
        else node.alt=file.name;
        node.src=await signed(file.path);
        return node;
      }));
      details.querySelector('.media').replaceChildren(...nodes);
    } catch(error){delete details.dataset.loaded;showError(error);}
  });
}
async function logout() {
  await db.auth.signOut({scope:'local'});
  entrance();
}
async function adminWorkspace() {
  action.textContent = '로그아웃';
  action.onclick = logout;
  const classes = await unwrap(db.from('classes').select('id,name').is('closed_at', null).order('name'));
  const menu = document.createElement('nav');
  menu.id = 'student-menu';
  menu.className = 'header-tabs';
  menu.style.flexWrap = 'wrap';
  menu.setAttribute('aria-label', '관리자 메뉴');
  menu.innerHTML = `${classes.map(row => `<button type="button" data-view="${row.id}">${escape(row.name)}</button>`).join('')}
    <button type="button" data-view="concept">개념 정리</button>
    <button type="button" data-view="manage">자료 관리</button>`;
  document.querySelector('#student-menu')?.remove();
  action.before(menu);
  let previewClass = classes[0];
  const buttons = [...menu.querySelectorAll('button')];
  const show = async view => {
    for (const button of buttons) {
      const active = button.dataset.view === view;
      button.classList.toggle('primary', active);
      if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    tab = view === 'manage' ? 'manage' : view === 'concept' ? 'concept' : 'calendar';
    const screen = document.createElement('div');
    app.replaceChildren(screen);
    if (tab === 'manage') {
      await adminScreen({app:screen,db,unwrap,submit,escape,today,bucket});
      return;
    }
    screen.innerHTML = '<section class="panel" id="student-content"></section><p class="status" id="view-status" role="status"></p>';
    if (tab === 'calendar') {
      previewClass = classes.find(row => row.id === view);
      classInfo = previewClass;
      await calendar();
      return;
    }
    if (!previewClass) {
      screen.querySelector('#student-content').textContent = '운영 중인 반이 없어.';
      return;
    }
    const label = document.createElement('label');
    label.textContent = '미리 볼 반';
    const select = document.createElement('select');
    for (const row of classes) select.add(new Option(row.name, row.id));
    select.value = previewClass.id;
    label.append(select);
    screen.prepend(label);
    select.onchange = () => {
      previewClass = classes.find(row => row.id === select.value);
      show('concept').catch(showError);
    };
    classInfo = previewClass;
    await concepts();
  };
  for (const button of buttons) button.onclick = () => show(button.dataset.view).catch(showError);
  await show('manage');
}

async function start() {
  const {data:{session}}=await db.auth.getSession();
  if (!session) return entrance();
  if (await unwrap(db.rpc('is_admin'))) return adminWorkspace();
  const id=await unwrap(db.rpc('current_class'));
  if (!id) return entrance();
  classInfo=await unwrap(db.from('classes').select('*').eq('id',id).single());
  tab = 'calendar';
  await student();
}
entrance();
if(supabasePublishableKey) {
  try {
    const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2');
    db=createClient(supabaseUrl,supabasePublishableKey);
    await start();
  } catch(error) {
    const status=app.querySelector('.status');
    if(status)status.textContent=error.message;
  }
}
