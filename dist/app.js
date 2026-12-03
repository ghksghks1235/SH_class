import { supabaseUrl, supabasePublishableKey } from './config.js?v=zlmfsjuv';
import { adminScreen } from './admin.js?v=lesson-attachments';
import { conceptBlocks, conceptText } from './concept-content.js?v=3';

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
let month = today().slice(0,7);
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
const pdfLibrary = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';
let closeReader = () => {};

function configureVideo(video) {
  video.controls = true;
  video.setAttribute('controlslist', 'nodownload');
  video.addEventListener('contextmenu', event => event.preventDefault());
  video.playsInline = true;
}

async function openVideo(path, name) {
  closeReader();
  document.querySelector('#viewer-title').textContent = name;
  const video = document.createElement('video');
  video.className = 'concept-media';
  video.autoplay = true;
  configureVideo(video);
  const message = document.createElement('p');
  message.className = 'status';
  message.setAttribute('role', 'status');
  message.textContent = '영상을 불러오는 중입니다.';
  viewerContent.replaceChildren(video, message);
  closeReader = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
  };
  if (!viewer.open) viewer.showModal();
  const failed = () => {
    if (viewer.open && video.isConnected) message.textContent = '영상을 재생하지 못했습니다. 창을 닫고 다시 열어주세요.';
  };
  video.addEventListener('error', failed);
  try {
    const url = await signed(path);
    if (!viewer.open || !video.isConnected) return;
    video.src = url;
    message.textContent = '';
  } catch {
    failed();
  }
}

function useInPagePdf() {
  return navigator.userAgentData?.mobile === true
    || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    || matchMedia('(pointer: coarse), (any-pointer: coarse) and (max-width: 1024px), (max-width: 700px)').matches;
}

async function openPdfInNewTab(path, name) {
  if (useInPagePdf()) return openPdf(path, name);
  const tab = window.open('about:blank', '_blank');
  if (!tab) return openPdf(path, name);
  try {
    tab.opener = null;
    tab.document.title = name;
    tab.document.body.textContent = 'PDF를 불러오는 중입니다.';
    const url = await signed(path);
    if (!tab.closed) tab.location.replace(url);
  } catch (error) {
    tab.close();
    throw error;
  }
}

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
      const {paddingLeft,paddingRight,paddingTop,paddingBottom} = getComputedStyle(stage);
      const availableWidth = Math.max(1,stage.clientWidth-parseFloat(paddingLeft)-parseFloat(paddingRight));
      const availableHeight = Math.max(1,stage.clientHeight-parseFloat(paddingTop)-parseFloat(paddingBottom));
      const widthScale = availableWidth/natural.width;
      const fit = matchMedia('(max-width: 700px)').matches
        ? widthScale
        : Math.min(widthScale,availableHeight/natural.height);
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
      if (useInPagePdf()) return;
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
    return (calendarActive ? classSchedule() : concepts()).catch(showError);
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

const noticeCard = row => `<div class="record"><div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:.25rem .55rem"><span class="pill">📢공지</span><strong>${escape(row.title)}</strong></div>${row.body ? `<p style="margin:0;white-space:pre-wrap">${escape(row.body)}</p>` : ''}</div>`;
const homeworkItems = row => [...row.homework].sort((a,b)=>a.position-b.position).map(task=>`<p class="homework-line"><span class="homework-label">숙제</span> <span>${escape(task.body)}</span> ${task.due_date?`<strong>${dateLabel(task.due_date)}까지</strong>`:''}</p>`).join('');
const fileButtons = row => row.lesson_files.length ? `<div class="lesson-resources">${[...row.lesson_files].sort((a,b)=>a.position-b.position).map(file=>`<div class="lesson-resource">
  ${file.description ? `<span class="lesson-resource-description"><span aria-hidden="true">📄</span> ${escape(file.description)}</span>` : ''}
  <button type="button" data-lesson-file="${escape(file.path)}" data-name="${escape(file.description || '수업 자료')}" aria-label="수업 자료 보기${file.description ? ': '+escape(file.description) : ''}">수업 자료 보기</button>
</div>`).join('')}</div>` : '';

const regularClassDays = {'6MS3':[1,3], '6TS1':[2,4]};
const koreanWeekdays = [...'일월화수목금토'];
const addDays = (date,days) => new Date(date.getFullYear(),date.getMonth(),date.getDate()+days);
const weekStart = date => addDays(date,-((date.getDay()+6)%7));

async function classSchedule() {
  const classId = classInfo.id;
  const regularDays = regularClassDays[classInfo.name.trim().toUpperCase()] ?? [];
  const content = app.querySelector('#student-content');
  const shownMonth = month;
  const [year,monthNumber] = shownMonth.split('-').map(Number);
  const first = weekStart(new Date(year,monthNumber-1,1));
  const last = addDays(weekStart(new Date(year,monthNumber,0)),6);
  const firstKey = dateKey(first);
  const lastKey = dateKey(last);
  const noticesForClass = () => db.from('notices').select('*,notice_classes!inner(class_id)')
    .eq('notice_classes.class_id',classId).eq('published',true);
  const [lessons,notices,pinned] = await Promise.all([
    unwrap(db.from('lessons').select('*,homework(*),lesson_files(*)').eq('class_id',classId)
      .eq('published',true).gte('lesson_date',firstKey).lte('lesson_date',lastKey).order('kind')),
    unwrap(noticesForClass().gte('event_date',firstKey).lte('event_date',lastKey).order('created_at',{ascending:false})),
    noticesForClass().eq('show_in_alerts',true).order('created_at',{ascending:false})
  ]);
  if (pinned.error && !['42703','PGRST204'].includes(pinned.error.code)) throw pinned.error;
  if (tab !== 'calendar' || month !== shownMonth || !content.isConnected) return;

  const todayKey = today();
  const card = (date,extra=false) => {
    const key = dateKey(date);
    const entries = lessons.filter(row=>row.lesson_date===key && (row.homework.length || row.lesson_files.length));
    const events = notices.filter(row=>row.event_date===key);
    if (extra && !entries.length && !events.length) return '';
    return `<article class="schedule-card${extra?' schedule-extra':''}">
      <h3><time datetime="${key}" ${key===todayKey?'aria-current="date"':''}>${dateLabel(key)}</time>
        <span>${koreanWeekdays[date.getDay()]}요일</span></h3>
      ${entries.map(row=>`<div class="schedule-lesson"><span class="pill">${escape(row.kind)}</span>${homeworkItems(row)}${fileButtons(row)}</div>`).join('')}
      ${events.map(noticeCard).join('')}

    </article>`;
  };
  const weeks = [];
  for (let monday = first; monday <= last; monday = addDays(monday,7)) {
    const sunday = addDays(monday,6);
    const start = dateKey(monday);
    const end = dateKey(sunday);
    const current = start <= todayKey && todayKey <= end;
    const regular = regularDays.map(day=>card(addDays(monday,day-1))).join('');
    const extras = [1,2,3,4,5,6,0].filter(day=>!regularDays.includes(day))
      .map(day=>card(addDays(monday,(day+6)%7),true)).join('');
    if (!regular && !extras) continue;
    weeks.push(`<details class="schedule-disclosure${current?' current-week':''}"${current?' open':''}>
      <summary class="schedule-range">${current?'<span>이번 주</span>':''}${dateLabel(start)}–${dateLabel(end)}</summary>
      <div class="schedule-week">${regular}${extras}</div>
    </details>`);
  }
  content.innerHTML = `<div class="schedule-screen">
    <div class="schedule-top"><div class="class-heading"><h1>${escape(classInfo.name)}</h1><p>씨앤씨 수학 수SH 선생님의 강의실입니다.</p></div>
      <div class="schedule-month"><button type="button" data-shift="-1">이전 달</button>
        <strong>${year}년 ${monthNumber}월</strong><button type="button" data-shift="1">다음 달</button></div>
    </div>
    ${pinned.data?.length ? `<section class="schedule-notices"><h2>공지</h2><div>${pinned.data.map(row=>`<article class="record"><h3>${escape(row.title)}${row.event_date ? ` <time datetime="${row.event_date}">${dateLabel(row.event_date)}</time>` : ''}</h3>${row.body ? `<p>${escape(row.body)}</p>` : ''}</article>`).join('')}</div></section>`:''}
    ${weeks.join('') || '<p>등록된 수업 일정이 없어.</p>'}
  </div>`;
  content.querySelectorAll('[data-shift]').forEach(button=>button.onclick=()=>{
    month=dateKey(new Date(year,monthNumber-1+Number(button.dataset.shift),1)).slice(0,7);
    classSchedule().then(()=>content.querySelector(`[data-shift="${button.dataset.shift}"]`)?.focus()).catch(showError);
  });
  content.querySelectorAll('[data-lesson-file]').forEach(button => {
    button.onclick = () => {
      const {lessonFile, name} = button.dataset;
      const open = /\.mp4$/i.test(lessonFile) ? openVideo : openPdfInNewTab;
      open(lessonFile, name).catch(showError);
    };
  });
}
const gradeSixBooks = ['1031 고급 B', '1031 고급 A', '1031 고급 C', '1031 고급 D'];
const bookKey = name => name.replace(/\s+/g, '').toUpperCase();

async function concepts() {
  const content = app.querySelector('#student-content');
  const books = await unwrap(db.from('textbooks')
    .select('*,units!inner(*,concept_posts!inner(*,concept_files(*),concept_classes!inner(class_id)))')
    .eq('units.concept_posts.published', true)
    .eq('units.concept_posts.concept_classes.class_id', classInfo.id)
    .order('name'));
  if (tab !== 'concept' || !content.isConnected) return;
  const sections = gradeSixBooks.map(name => {
    const matching = books.filter(book => bookKey(book.name) === bookKey(name));
    const units = Array.from({length: 10}, (_, index) => {
      const number = index + 1;
      return [number, matching.flatMap(book => book.units.filter(unit => unit.number === number).flatMap(unit => unit.concept_posts))];
    });
    return [name, units];
  });
  const others = books.filter(book => !gradeSixBooks.some(name => bookKey(name) === bookKey(book.name)));
  sections.push(...others.map(book => [book.name, book.units.sort((a,b)=>a.number-b.number).map(unit => [unit.number, unit.concept_posts])]));
  content.innerHTML = `<h2>6학년</h2>
    <div class="concept-folder-tabs" role="group" aria-label="교재 선택">
      ${sections.map(([name],index)=>`<button type="button" data-book-tab="${index}" aria-controls="concept-book-${index}" aria-pressed="false">${escape(name)}</button>`).join('')}
    </div>
    ${sections.map(([name,units],index)=>`
    <section class="concept-folder" id="concept-book-${index}" data-book="${index}" hidden>
      <div class="concept-units" role="group" aria-label="${escape(name)} 단원 선택">
        ${units.map(([number])=>`<button type="button" data-unit="${number}" aria-label="${number}단원" aria-pressed="false">${number}</button>`).join('')}
      </div>
      <div class="concept-unit-panel"></div>
    </section>`).join('')}`;
  const booksPanels = [...content.querySelectorAll('[data-book]')];
  const tabs = [...content.querySelectorAll('[data-book-tab]')];
  const initialUnits = booksPanels.map(book => {
    const [,units] = sections[Number(book.dataset.book)];
    const buttons = [...book.querySelectorAll('[data-unit]')];
    const panel = book.querySelector('.concept-unit-panel');
    const select = button => {
      const number = Number(button.dataset.unit);
      const [,entries] = units.find(([unit])=>unit===number);
      buttons.forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
      panel.innerHTML = `<h3>${number}단원</h3>${entries.length ? entries.map(post=>`<article class="record"><h4>${escape(post.title)}</h4><div class="concept-content"></div></article>`).join('') : '<p>해당 단원 수업 후 개념 정리가 업로드 됩니다.</p>'}`;
      const containers = panel.querySelectorAll('.concept-content');
      entries.forEach(async (post,index) => {
        const container = containers[index];
        const files = new Map(post.concept_files.map(file=>[file.path,file]));
        for (const block of conceptBlocks(post)) {
          if (block.type === 'divider') {
            const divider = document.createElement('hr');
            divider.className = 'concept-divider';
            container.append(divider);
            continue;
          }
          if (block.type === 'text') {
            container.append(conceptText(block));
            continue;
          }
          const file = files.get(block.path);
          if (!file) continue;
          const slot = document.createElement('div');
          container.append(slot);
          (async () => {
            const node = document.createElement(file.kind==='video'?'video':'img');
            node.className = 'concept-media';
            if (file.kind === 'video') {
              configureVideo(node);
              node.loop = block.loop === true;
              node.preload = 'none';
            } else {
              node.alt = file.name;
              node.loading = 'lazy';
            }
            node.src = await signed(file.path);
            if (slot.isConnected) slot.append(node);
          })().catch(() => {
            if (slot.isConnected) slot.textContent = '자료를 불러오지 못했어. 단원 번호를 다시 눌러줘.';
          });
        }
      });
    };
    buttons.forEach(button=>button.onclick=()=>select(button));
    return () => {
      if (!panel.children.length && buttons[0]) select(buttons[0]);
    };
  });
  const selectBook = index => {
    booksPanels.forEach((book,i) => {
      book.hidden = i !== index;
      tabs[i].setAttribute('aria-pressed', String(i === index));
      if (book.hidden) book.querySelectorAll('video').forEach(video=>video.pause());
    });
    initialUnits[index]();
  };
  tabs.forEach((button,index)=>button.onclick=()=>selectBook(index));
  selectBook(0);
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
      await classSchedule();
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
