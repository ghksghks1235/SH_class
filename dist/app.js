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
let classView = 'list';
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
const pdfLibrary = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';
let closeReader = () => {};

async function openPdf(path, name) {
  closeReader();
  document.querySelector('#viewer-title').textContent = name;
  viewerContent.innerHTML = `<div class="pdf-toolbar">
    <button type="button" data-prev disabled>이전 쪽</button>
    <span data-page role="status">불러오는 중</span>
    <button type="button" data-next disabled>다음 쪽</button>
    <button type="button" data-smaller aria-label="축소" disabled>−</button>
    <button type="button" data-larger aria-label="확대" disabled>+</button>
  </div><div class="pdf-stage" tabindex="0" aria-label="수업 필기 페이지"></div>
  <p class="status pdf-message" role="status"></p>`;
  const stage = viewerContent.querySelector('.pdf-stage');
  const message = viewerContent.querySelector('.pdf-message');
  const counter = viewerContent.querySelector('[data-page]');
  const prev = viewerContent.querySelector('[data-prev]');
  const next = viewerContent.querySelector('[data-next]');
  const smaller = viewerContent.querySelector('[data-smaller]');
  const larger = viewerContent.querySelector('[data-larger]');
  let loadingTask;
  let renderTask;
  let pdf;
  let pageNumber = 1;
  let zoom = 1;
  let active = true;
  let revision = 0;
  const resize = new ResizeObserver(() => {
    if (pdf && active) draw();
  });
  closeReader = () => {
    active = false;
    resize.disconnect();
    renderTask?.cancel();
    loadingTask?.destroy().catch(() => {});
  };
  async function draw() {
    const current = ++revision;
    renderTask?.cancel();
    counter.textContent = `${pageNumber} / ${pdf.numPages}쪽`;
    prev.disabled = pageNumber === 1;
    next.disabled = pageNumber === pdf.numPages;
    smaller.disabled = zoom <= 1;
    larger.disabled = zoom >= 2.5;
    try {
      const page = await pdf.getPage(pageNumber);
      if (!active || current !== revision) return;
      const natural = page.getViewport({scale:1});
      const fit = Math.min(Math.max(1,stage.clientWidth-24)/natural.width, Math.max(1,stage.clientHeight-24)/natural.height);
      const viewport = page.getViewport({scale:fit*zoom});
      const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(12000000/(viewport.width*viewport.height)));
      const canvas = document.createElement('canvas');
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label', `수업 필기 ${pageNumber}쪽`);
      canvas.width = Math.max(1, Math.floor(viewport.width*density));
      canvas.height = Math.max(1, Math.floor(viewport.height*density));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      renderTask = page.render({canvasContext:canvas.getContext('2d'),viewport,transform:[density,0,0,density,0,0]});
      await renderTask.promise;
      if (active && current === revision) {
        stage.replaceChildren(canvas);
        message.textContent = '';
      }
    } catch(error) {
      if (active && current === revision && error.name !== 'RenderingCancelledException') {
        message.textContent = '이 쪽을 표시하지 못했어. 다른 쪽을 열거나 다시 시도해줘.';
      }
    }
  }
  const turn = step => {
    if (!pdf || pageNumber+step < 1 || pageNumber+step > pdf.numPages) return;
    pageNumber += step;
    stage.scrollTo(0,0);
    draw();
  };
  prev.onclick = () => turn(-1);
  next.onclick = () => turn(1);
  smaller.onclick = () => { zoom = Math.max(1,zoom-.25); draw(); };
  larger.onclick = () => { zoom = Math.min(2.5,zoom+.25); draw(); };
  stage.onkeydown = event => {
    if (zoom !== 1 || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    turn(event.key === 'ArrowRight' ? 1 : -1);
  };
  if (!viewer.open) viewer.showModal();
  try {
    const [library,file] = await Promise.all([
      import(pdfLibrary + '/build/pdf.mjs'),
      unwrap(db.storage.from(bucket).download(path))
    ]);
    const data = await file.arrayBuffer();
    if (!active) return;
    library.GlobalWorkerOptions.workerSrc = pdfLibrary + '/build/pdf.worker.mjs';
    loadingTask = library.getDocument({data,cMapUrl:pdfLibrary+'/cmaps/',cMapPacked:true,standardFontDataUrl:pdfLibrary+'/standard_fonts/',isEvalSupported:false});
    pdf = await loadingTask.promise;
    if (active) resize.observe(stage);
  } catch {
    if (!active) return;
    counter.textContent = '';
    message.textContent = '수업 필기를 불러오지 못했어. 창을 닫고 다시 열어줘.';
    try {
      const link = document.createElement('a');
      link.href = await signed(path);
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'PDF 원본 열기';
      if (active) message.append(' ',link);
    } catch { /* Keep the retry message if the original is unavailable. */ }
  }
}
document.querySelector('#viewer-close').onclick = () => viewer.close();
viewer.addEventListener('close', () => {
  if (viewer.open) return;
  closeReader();
  viewerContent.replaceChildren();
});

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
    return (calendarActive ? showClassView() : concepts()).catch(showError);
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

const noticeCard = row => `<details class="record"><summary>${escape(row.title)} ${row.event_date?dateLabel(row.event_date):''}</summary><p>${escape(row.body)}</p></details>`;
const homeworkItems = row => [...row.homework].sort((a,b)=>a.position-b.position).map(task=>`<p class="homework-line"><span class="homework-label">숙제</span> <span>${escape(task.body)}</span> ${task.due_date?`<strong>${dateLabel(task.due_date)}까지</strong>`:''}</p>`).join('');
const fileButtons = row => [...row.lesson_files].sort((a,b)=>a.position-b.position).map(file=>`<button type="button" data-pdf="${escape(file.path)}" data-name="${escape(file.name)}" aria-label="${escape(file.name)} 수업 자료 보기">수업 자료 보기</button>`).join('');

function classViewTabs() {
  return `<nav class="class-view-tabs" aria-label="수업 보기 방식">
    <button type="button" data-class-view="list" aria-pressed="${classView === 'list'}">수업 목록</button>
    <button type="button" data-class-view="calendar" aria-pressed="${classView === 'calendar'}">월간 달력</button>
  </nav>`;
}
function bindClassViewTabs(content) {
  content.querySelectorAll('[data-class-view]').forEach(button => {
    button.onclick = () => {
      if (classView === button.dataset.classView) return;
      classView = button.dataset.classView;
      showClassView().then(() => content.querySelector('[aria-pressed="true"]')?.focus()).catch(showError);
    };
  });
}
function showClassView() {
  return classView === 'calendar' ? calendar() : lessonList();
}
const listDate = date => new Intl.DateTimeFormat('ko-KR',{weekday:'short',timeZone:'Asia/Seoul'})
  .format(new Date(date + 'T00:00:00+09:00'));

async function lessonList() {
  const classId = classInfo.id;
  const content = app.querySelector('#student-content');
  const screen = document.createElement('div');
  screen.className = 'lesson-list-screen';
  screen.innerHTML = `${classViewTabs()}<section class="lesson-list-notices" hidden aria-label="중요 공지"></section>
    <section class="lesson-feed" aria-label="수업 목록"></section>
    <button type="button" class="lesson-list-more" hidden>이전 수업 더 보기</button>`;
  content.replaceChildren(screen);
  bindClassViewTabs(screen);
  const feed = screen.querySelector('.lesson-feed');
  const more = screen.querySelector('.lesson-list-more');
  let offset = 0;
  const pageSize = 12;
  const loadPage = async () => {
    more.disabled = true;
    try {
      const rows = await unwrap(db.from('lessons').select('*,homework(*),lesson_files(*)')
        .eq('class_id',classId).eq('published',true)
        .order('lesson_date',{ascending:false}).order('id').range(offset,offset+pageSize));
      if (!screen.isConnected || classView !== 'list') return;
      const page = rows.slice(0,pageSize);
      const cards = page.filter(row=>row.homework.length || row.lesson_files.length);
      feed.insertAdjacentHTML('beforeend', cards.map(row => `<article class="lesson-feed-card">
        <header><h2><time datetime="${row.lesson_date}">${dateLabel(row.lesson_date)} (${listDate(row.lesson_date)})</time></h2>
        <span class="pill">${escape(row.kind)}</span></header>
        ${homeworkItems(row)}${fileButtons(row)}
      </article>`).join(''));
      offset += page.length;
      more.hidden = rows.length <= pageSize;
      if (!feed.children.length && more.hidden) feed.innerHTML = '<p>등록된 숙제나 수업 자료가 없어.</p>';
    } finally {
      more.disabled = false;
    }
  };
  more.onclick = () => loadPage().catch(showError);
  screen.addEventListener('click', event => {
    const button = event.target.closest('[data-pdf]');
    if (button) openPdf(button.dataset.pdf,button.dataset.name).catch(showError);
  });
  const loadNotices = async () => {
    const {data,error} = await db.from('notices').select('*,notice_classes!inner(class_id)')
      .eq('notice_classes.class_id',classId).eq('published',true).eq('show_in_alerts',true)
      .order('created_at',{ascending:false});
    if (error && !['42703','PGRST204'].includes(error.code)) throw error;
    if (!screen.isConnected || !data?.length) return;
    const panel = screen.querySelector('.lesson-list-notices');
    panel.innerHTML = data.map(noticeCard).join('');
    panel.hidden = false;
  };
  await Promise.all([loadPage(),loadNotices()]);
}

async function calendar() {
  const classId = classInfo.id;
  const content = app.querySelector('#student-content');
  const shownMonth = month;
  const [year,monthNumber] = shownMonth.split('-').map(Number);
  const first = new Date(year,monthNumber-1,1);
  const end = new Date(year,monthNumber,1);
  const publishedLessons = () => db.from('lessons').select('*,homework(*),lesson_files(*)').eq('class_id',classId).eq('published',true);
  const publishedNotices = () => db.from('notices').select('*,notice_classes!inner(class_id)')
    .eq('notice_classes.class_id',classId).eq('published',true);
  const pinned = async query => {
    const {data,error} = await query.eq('show_in_alerts',true);
    if (error && error.code !== '42703' && error.code !== 'PGRST204') throw error;
    return data ?? [];
  };
  const [lessons,notices,alertLessons,alertNotices] = await Promise.all([
    unwrap(publishedLessons().gte('lesson_date',dateKey(first)).lt('lesson_date',dateKey(end))),
    unwrap(publishedNotices().gte('event_date',dateKey(first)).lt('event_date',dateKey(end))),
    pinned(publishedLessons()),
    pinned(publishedNotices())
  ]);
  if (tab !== 'calendar' || classView !== 'calendar' || month !== shownMonth || !content.isConnected) return;
  const dayButtons = [];
  for(let date=new Date(first); date<end; date.setDate(date.getDate()+1)) {
    const key=dateKey(date);
    const entries=lessons.filter(row=>row.lesson_date===key);
    const events=notices.filter(row=>row.event_date===key);
    const tasks = entries.flatMap(row => [...row.homework].sort((a,b)=>a.position-b.position));
    const summary = [
      entries.some(row => row.lesson_files.length) ? '필기' : '',
      events.some(row => row.kind === '평가') ? '평가' : '',
      events.some(row => row.kind !== '평가') ? '공지' : ''
    ].filter(Boolean);
    dayButtons.push(`<button class="day ${key===selectedDay?'active':''}" data-day="${key}"><span class="day-number">${date.getDate()}</span>${tasks.length ? `<small class="day-homework"><strong>숙제${tasks.length > 1 ? ` ${tasks.length}건` : ''}</strong><span class="day-homework-text"> ${escape(tasks.map(task=>task.body).join(' · '))}</span></small>` : ''}${summary.map(item=>`<small>${escape(item)}</small>`).join('')}</button>`);
  }
  const lessonCard = row => `<div class="record"><span class="pill">${escape(row.kind)}</span>${homeworkItems(row)}${fileButtons(row)}</div>`;
  const alerts = [
    ...alertLessons.map(row => ({
      sortDate: row.created_at ?? row.lesson_date,
      html: `<div class="record"><div class="alert-meta"><h3>${dateLabel(row.lesson_date)}</h3><span class="pill">${escape(row.kind)}</span></div>${homeworkItems(row)}${fileButtons(row)}</div>`
    })),
    ...alertNotices.map(row => ({sortDate:row.created_at,html:noticeCard(row)}))
  ].sort((a,b)=>b.sortDate.localeCompare(a.sortDate)).map(row=>row.html).join('');
  content.innerHTML = `${classViewTabs()}<div class="calendar-layout"><section class="calendar-main">
    <a class="calendar-alert-link" href="#calendar-alerts-title">📢 알림</a>
    <div class="toolbar"><button data-shift="-1">이전 달</button><h2>${year}년 ${monthNumber}월</h2><button data-shift="1">다음 달</button></div>
    <div class="calendar">${[...'일월화수목금토'].map(day=>`<div class="weekday">${day}</div>`).join('')}${'<div class="blank"></div>'.repeat(first.getDay())}${dayButtons.join('')}</div>
    </section><section class="calendar-alerts" aria-labelledby="calendar-alerts-title">
      <h2 id="calendar-alerts-title">📢 알림사항</h2>
      ${alerts || '<p>등록된 알림사항이 없어.</p>'}
    </section></div>
    <dialog class="calendar-day-dialog" aria-labelledby="calendar-day-title">
      <header><h2 id="calendar-day-title"></h2><button type="button" data-close-day>닫기</button></header>
      <div class="calendar-day-content"></div>
    </dialog>`;
  bindClassViewTabs(content);
  const details = content.querySelector('.calendar-day-dialog');
  details.querySelector('[data-close-day]').onclick = () => details.close();
  details.addEventListener('click', event => {
    const button = event.target.closest('[data-pdf]');
    if (button) {
      details.close();
      openPdf(button.dataset.pdf,button.dataset.name).catch(showError);
    }
  });
  content.querySelectorAll('[data-day]').forEach(button=>button.onclick=()=>{
    selectedDay = button.dataset.day;
    content.querySelector('.day.active')?.classList.remove('active');
    button.classList.add('active');
    const entries = lessons.filter(row => row.lesson_date === selectedDay);
    const events = notices.filter(row => row.event_date === selectedDay);
    details.querySelector('#calendar-day-title').textContent = dateLabel(selectedDay);
    details.querySelector('.calendar-day-content').innerHTML = entries.map(lessonCard).join('') + events.map(noticeCard).join('') || '<p>등록된 자료가 없어.</p>';
    details.showModal();
  });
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
      await showClassView();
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
