import { conceptEditor, encodeConceptBlocks } from './concept-content.js?v=3';

export async function adminScreen({app,db,unwrap,submit,escape,today,bucket}) {
  let tab='lessons';
  let editing;
  const storage=db.storage.from(bucket);
  const query=(table)=>db.from(table);
  const get=(table,columns='*')=>unwrap(query(table).select(columns));
  const remove=(table,column,value)=>unwrap(query(table).delete().eq(column,value));
  const insert=(table,value)=>unwrap(query(table).insert(value));
  const upsert=(table,value)=>unwrap(query(table).upsert(value));
  const field=(label,body)=>`<label>${label}${body}</label>`;
  const input=(name,value='',extra='')=>`<input name="${name}" value="${escape(value)}" ${extra}>`;
  const area=(name,value='')=>`<textarea name="${name}" rows="3">${escape(value)}</textarea>`;
  const button=(name,label)=>`<button type="button" data-action="${name}">${label}</button>`;
  const save='<button class="primary" type="submit">저장</button><p class="status" role="status"></p>';
  const published=(row)=>field('학생에게 공개',` <input type="checkbox" name="published" ${row?.published===false?'':'checked'}>`);
  const status=()=>app.querySelector('#admin-status');
  const tabs={lessons:'수업 기록',notices:'공지',concept_posts:'개념 정리',classes:'반 관리'};

  async function upload(files,prefix,position=0) {
    const added=[];
    try {
      for(const file of files) {
        const ext=file.name.split('.').at(-1).toLowerCase();
        if(!['pdf','png','jpg','jpeg','webp','gif','mp4','webm','mov'].includes(ext)) throw new Error('PDF, 이미지 또는 영상 파일을 골라줘.');
        const path=`${prefix}/${crypto.randomUUID()}.${ext}`;
        await unwrap(storage.upload(path,file));
        added.push({path,name:file.name,position:position+added.length});
      }
      return added;
    } catch(error) {
      if(added.length) await storage.remove(added.map(file=>file.path));
      throw error;
    }
  }
  async function saveFiles(table,key,id,files,prefix,offset,labels=[]) {
    const added=await upload(files,prefix,offset);
    if(!added.length)return;
    try{
      await insert(table,added.map((file,index)=>({
        ...file,[key]:id,...(labels[index] ? {description:labels[index]} : {}),...(table==='concept_files'?{kind:files[index].type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name)?'video':'image'}:{})
      })));
    }catch(error){
      await storage.remove(added.map(file=>file.path));
      throw error;
    }
  }
  async function removeFiles(table,files){
    if(!files.length)return;
    await unwrap(storage.remove(files.map(file=>file.path)));
    await unwrap(query(table).delete().in('path',files.map(file=>file.path)));
  }
  function run(handler) {
    return async event=>{
      const target=event.currentTarget;
      target.disabled=true;
      status().textContent='';
      try{await handler(target);}
      catch(error){status().textContent=error.message;}
      finally{target.disabled=false;}
    };
  }
  function setupButtons(root,handlers) {
    root.querySelectorAll('[data-action]').forEach(element=>element.onclick=run(handlers[element.dataset.action]));
  }
  function list(rows,caption){
    return rows.map(row=>`<div class="record">${escape(caption(row))} <button data-action="edit" data-id="${row.id}" type="button">수정</button></div>`).join('');
  }
  function audience(classes,selected){
    return `<fieldset><legend>공개할 반</legend>${classes.map(row=>field(escape(row.name),` <input type="checkbox" name="class_id" value="${row.id}" ${selected.includes(row.id)?'checked':''}>`)).join('')}</fieldset>`;
  }
  async function syncAudience(table,key,id,selected,prior) {
    const added=selected.filter(value=>!prior.includes(value));
    const dropped=prior.filter(value=>!selected.includes(value));
    if(added.length) await insert(table,added.map(class_id=>({[key]:id,class_id})));
    if(dropped.length) await unwrap(query(table).delete().eq(key,id).in('class_id',dropped));
  }
  function attachments(files){
    return files.length?`<fieldset><legend>기존 첨부파일</legend>${files.map((file,index)=>`<div>${tab==='lessons'?field('자료 설명',input('existing_description_'+index,file.description ?? '','maxlength="120"')):''}${field(tab==='lessons'?'이 자료 삭제':escape(file.name),` <input type="checkbox" name="remove_file" value="${escape(file.path)}">`)}</div>`).join('')}</fieldset>`:'';
  }
  async function render() {
    const config={
      lessons:'*,homework(*),lesson_files(*)',
      notices:'*,notice_classes(*)',
      concept_posts:'*,concept_classes(*),concept_files(*),units(*,textbooks(*))',
      classes:'*',
    };
    const classes=await get('classes');
    const active=classes.filter(row=>!row.closed_at);
    const rows=tab==='classes'?classes:await get(tab,config[tab]);
    const row=rows.find(item=>item.id===editing);
    app.innerHTML=`<h1>SH Class 관리자</h1><nav class="tabs">${Object.entries(tabs).map(([key,label])=>`<button type="button" class="${tab===key?'primary':''}" data-tab="${key}">${label}</button>`).join('')}</nav><p class="status" id="admin-status" role="status"></p><section class="panel" id="editor"></section>`;
    app.querySelectorAll('[data-tab]').forEach(element=>element.onclick=run(async()=>{tab=element.dataset.tab;editing=null;await render();}));
    const editor=app.querySelector('#editor');
    if(tab==='classes') {
      const {data:codes,error:codeError}=await db.rpc('get_current_class_codes');
      const currentCodes=new Map((codes ?? []).map(({class_id,code})=>[class_id,code]));
      const codePlaceholder=codeError?'불러올 수 없음':'확인 가능한 코드 없음';
      editor.innerHTML=`<h2>새 반 만들기</h2><form>${field('반 이름',input('name','','required'))}${field('시작일',input('opened_on',today(),'type="date" required'))}${save}</form><h2>운영 중인 반</h2>${active.map(item=>`<div class="record" data-id="${item.id}"><strong>${escape(item.name)}</strong><p>현재 코드 <strong class="current-class-code" aria-live="polite">${escape(currentCodes.get(item.id) ?? codePlaceholder)}</strong></p>${field('새 입장 코드',input('class_code','','type="text" minlength="4" maxlength="64" autocomplete="off" spellcheck="false" placeholder="영문·숫자·하이픈 4자 이상"'))}${button('set-code','입장 코드 저장')}${button('close','반 종료 및 자료 삭제')}<p class="code"></p></div>`).join('')}<h2>종료한 반</h2>${classes.filter(item=>item.closed_at).map(item=>`<div class="record" data-id="${item.id}">${escape(item.name)} ${button('close','자료 정리 다시 실행')}</div>`).join('')}`;
      submit(editor.querySelector('form'),async data=>{
        const name=data.get('name').trim();
        if(!name)throw new Error('반 이름을 적어줘.');
        await insert('classes',{name,opened_on:data.get('opened_on')});
        await render();
      });
      setupButtons(editor,{
        'set-code':async target=>{
          const record=target.closest('.record');
          const field=record.querySelector('[name="class_code"]');
          const value=field.value.trim().toUpperCase();
          if(!/^[A-Z0-9-]{4,64}$/.test(value))throw new Error('영문·숫자·하이픈으로 4~64자를 입력해줘.');
          if(!confirm('다른 코드로 바꾸면 이 반의 학생들이 새 코드로 다시 입장해야 해. 저장할까?'))return;
          await unwrap(db.rpc('set_class_code',{target_class:record.dataset.id,input_code:value}));
          field.value='';
          record.querySelector('.current-class-code').textContent=value;
          record.querySelector('.code').textContent='입장 코드를 저장했어.';
        },
        close:async target=>{
          if(!confirm('이 반의 숙제, 수업 PDF와 공지가 삭제돼. 정리할까?'))return;
          const id=target.closest('.record').dataset.id;
          await unwrap(query('classes').update({closed_at:new Date().toISOString()}).eq('id',id).is('closed_at',null));
          const lessons=await unwrap(query('lessons').select('id,lesson_files(*)').eq('class_id',id));
          await removeFiles('lesson_files',lessons.flatMap(lesson=>lesson.lesson_files));
          await remove('lessons','class_id',id);
          await unwrap(db.rpc('clear_class_links',{target_class:id}));
          await render();
        }
      });
      return;
    }
    const headings={lessons:'수업 기록',notices:'공지',concept_posts:'개념 정리'};
    let body;
    let caption;
    if(tab==='lessons') {
      caption=item=>`${classes.find(c=>c.id===item.class_id)?.name ?? ''} · ${item.lesson_date} · ${item.kind}`;
      const tasks=[...(row?.homework??[])].sort((a,b)=>a.position-b.position);
      body=`<fieldset class="lesson-card"><legend>기본 정보</legend><div class="lesson-details">${field('반',`<select name="class_id" required><option value="">반 선택</option>${active.map(item=>`<option value="${item.id}" ${item.id===row?.class_id?'selected':''}>${escape(item.name)}</option>`).join('')}</select>`)}
        ${field('수업 날짜',input('lesson_date',row?.lesson_date??today(),'type="date" required'))}
        ${field('수업 구분','<select name="kind" required><option value="">선택</option><option>현행</option><option>창의</option></select>')}
        </div></fieldset>
        <fieldset class="lesson-card"><legend>숙제</legend><div id="tasks">${(tasks.length?tasks:[{}]).map(task=>taskRow(task)).join('')}</div>${button('add-task','+ 숙제 추가')}</fieldset>
        <fieldset class="lesson-card"><legend>수업 자료</legend><div data-lesson-attachments>${lessonAttachmentRow()}</div>${button('add-lesson-file','+ 자료 추가')}${attachments(row?.lesson_files??[])}</fieldset>`;
    } else if(tab==='notices') {
      caption=item=>`${item.kind} · ${item.title}${item.event_date?' · '+item.event_date:''}`;
      body=`${field('제목',input('title',row?.title,'required'))}${field('공지 종류',`<select name="kind"><option>일반</option><option ${row?.kind==='평가'?'selected':''}>평가</option></select>`)}${field('일정 날짜',input('event_date',row?.event_date,'type="date"'))}${field('본문',area('body',row?.body))}${audience(active,row?.notice_classes.map(link=>link.class_id)??[])}`;
    } else {
      caption=item=>`${item.units.textbooks.name} · ${item.units.number}단원 · ${item.title}`;
      const books=await get('textbooks');
      const gradeSixBooks=['1031 고급 B','1031 고급 A','1031 고급 C','1031 고급 D'];
      const bookNames=[...new Set([...gradeSixBooks,...books.map(book=>book.name)])];
      const currentBook=row?.units.textbooks.name;
      body=`${field('교재명',`<select name="book" required><option value="">교재 선택</option>${bookNames.map(name=>`<option value="${escape(name)}" ${name===currentBook?'selected':''}>${escape(name)}</option>`).join('')}</select>`)}${field('단원 번호',input('unit',row?.units.number,'type="number" min="1" required'))}
        ${field('제목',input('title',row?.title,'placeholder="비워두면 단원 번호로 제목을 만들어요"'))}<fieldset class="lesson-card"><legend>본문</legend>
        <div class="concept-blocks"></div>
        <div class="concept-block-actions">
          <button type="button" data-add-block="text">+ 텍스트</button>
          <button type="button" data-add-block="image">+ 이미지</button>
          <button type="button" data-add-block="video">+ 동영상</button>
          <button type="button" data-add-block="divider">+ 구분선</button>
        </div></fieldset>${audience(active,row?.concept_classes.map(link=>link.class_id)??[])}`;
    }
    const alerts=label=>field(label,` <input type="checkbox" name="show_in_alerts" ${row?.show_in_alerts?'checked':''}>`);
    const formFooter=tab==='lessons'
      ? `<div class="lesson-save"><div class="lesson-options">${published(row)}${alerts('공지에 표시')}</div><div>${save.replace('>저장<','>수업 기록 저장<')}</div></div>`
      : `${published(row)}${tab==='concept_posts'?'':alerts('📢 알림사항에 표시')}${save}`;
    editor.innerHTML=`<h2>${headings[tab]} ${row?'수정':'올리기'}</h2><form>${body}${formFooter}</form>
      ${row?button('new','새 글 작성')+button('delete','이 글 삭제'):''}<h2>등록한 글</h2>${list(rows,caption)}`;
    const form=editor.querySelector('form');
    const readBlocks=tab==='concept_posts'?conceptEditor(form,row):null;
    const conceptId=readBlocks?(row?.id??crypto.randomUUID()):null;
    if(tab==='lessons') {
      form.querySelector('[data-lesson-attachments]').addEventListener('click',event=>{
        const remove=event.target.closest('[data-remove-lesson-file]');
        if(remove)remove.closest('[data-lesson-attachment]').remove();
      });
      const applyKind=()=>{
        const weekday=new Date(form.elements.lesson_date.value+'T00:00:00').getDay();
        form.elements.kind.value=weekday===1||weekday===2?'현행':weekday===3||weekday===4?'창의':'';
      };
      if(row)form.elements.kind.value=row.kind;
      else applyKind();
      form.elements.lesson_date.onchange=applyKind;
      editor.querySelector('#tasks').onclick=event=>{
        if(event.target.matches('[data-remove-task]'))event.target.closest('.record').remove();
      };
    }
    setupButtons(editor,{
      'add-lesson-file':()=>{
        const attachments=form.querySelector('[data-lesson-attachments]');
        attachments.insertAdjacentHTML('beforeend',lessonAttachmentRow());
        attachments.lastElementChild.querySelector('input[type="file"]').focus();
      },
      'add-task':()=>editor.querySelector('#tasks').insertAdjacentHTML('beforeend',taskRow({})),
      edit:async target=>{editing=target.dataset.id;await render();},
      new:async()=>{editing=null;await render();},
      delete:async()=>{
        if(!confirm('이 글을 삭제할까?'))return;
        if(tab==='lessons')await removeFiles('lesson_files',row.lesson_files);
        if(tab==='concept_posts')await removeFiles('concept_files',row.concept_files);
        await remove(tab,'id',row.id);
        editing=null;
        await render();
      },
    });
    submit(form,async data=>{
      const id=conceptId??row?.id??crypto.randomUUID();
      const visible=data.has('published');
      const showInAlerts=data.has('show_in_alerts');
      const alertFields=showInAlerts || typeof row?.show_in_alerts === 'boolean'
        ? {show_in_alerts:showInAlerts}
        : {};
      const removePaths=data.getAll('remove_file');
      if(tab==='lessons') {
        const dates=data.getAll('due');
        const tasks=data.getAll('task').map((text,position)=>({lesson_id:id,body:text.trim(),due_date:dates[position]||null,position})).filter(task=>task.body);
        const uploads=[...form.querySelectorAll('[data-lesson-attachment]')].flatMap(attachment=>{
          const file=attachment.querySelector('input[type="file"]').files[0];
          const description=attachment.querySelector('input[type="text"]').value.trim();
          return file?.size?[{file,description}]:[];
        });
        const files=uploads.map(upload=>upload.file);
        const existing=row?.lesson_files??[];
        if(files.some(file=>!/\.(pdf|mp4)$/i.test(file.name)))throw new Error('수업 자료는 PDF 또는 MP4 파일을 골라줘.');
        if(!tasks.length&&!files.length&&!existing.some(file=>!removePaths.includes(file.path)))throw new Error('숙제나 수업 자료를 하나 이상 넣어줘.');
        await upsert(tab,{id,class_id:data.get('class_id'),lesson_date:data.get('lesson_date'),kind:data.get('kind'),published:false,...alertFields});
        const descriptions=uploads.map(upload=>upload.description);
        await saveFiles('lesson_files','lesson_id',id,files,`lessons/${id}`,Math.max(-1,...existing.map(file=>file.position))+1,descriptions);
        for(const [index,file] of existing.entries()) {
          const label=data.get('existing_description_'+index).trim();
          if(!removePaths.includes(file.path) && label!==(file.description ?? '')) {
            await unwrap(query('lesson_files').update({description:label}).eq('path',file.path));
          }
        }
        await removeFiles('lesson_files',existing.filter(file=>removePaths.includes(file.path)));
        await unwrap(db.rpc('save_homework',{target_lesson:id,tasks}));
      } else if(tab==='notices') {
        if(data.get('kind')==='평가'&&!data.get('event_date'))throw new Error('평가 날짜를 골라줘.');
        const selected=data.getAll('class_id');
        if(visible&&!selected.length)throw new Error('공개할 반을 골라줘.');
        await upsert(tab,{id,title:data.get('title').trim(),body:data.get('body'),kind:data.get('kind'),event_date:data.get('event_date')||null,published:false,...alertFields});
        await syncAudience('notice_classes','notice_id',id,selected,row?.notice_classes.map(link=>link.class_id)??[]);
      } else {
        const bookName=data.get('book').trim();
        if(!bookName)throw new Error('교재를 선택해줘.');
        const selected=data.getAll('class_id');
        if(visible&&!selected.length)throw new Error('공개할 반을 골라줘.');
        const blocks=readBlocks();
        if(!blocks.some(block=>block.type!=='divider'))throw new Error('텍스트, 이미지, 동영상 중 하나 이상 추가해줘.');
        const book=await unwrap(query('textbooks').upsert({name:bookName},{onConflict:'name'}).select().single());
        const number=Number(data.get('unit'));
        const unit=await unwrap(query('units').upsert({textbook_id:book.id,number},{onConflict:'textbook_id,number'}).select().single());
        const title=data.get('title').trim()||`${number}단원 개념 정리`;
        if(!row) {
          await unwrap(query(tab).upsert({id,unit_id:unit.id,title,published:false},{ignoreDuplicates:true}));
        }

        const uploads=blocks.filter(block=>block.file);
        const added=await upload(uploads.map(block=>block.file),`concepts/${id}`);
        let uploadIndex=0;
        const layout=blocks.map(({type,html,path,file,loop})=>{
          if(type==='text')return {type,html};
          if(type==='divider')return {type};
          return {type,path:file?added[uploadIndex++].path:path,...(type==='video'&&loop===true?{loop:true}:{})};
        });
        try {
          if(added.length) {
            await insert('concept_files',added.map((file,index)=>({...file,post_id:id,kind:uploads[index].type})));
          }
          await unwrap(query(tab).update({
            unit_id:unit.id,title,body:encodeConceptBlocks(layout),published:false,
          }).eq('id',id));
        } catch(error) {
          if(added.length) await removeFiles('concept_files',added).catch(()=>{});
          throw error;
        }
        const links=await unwrap(query('concept_classes').select('class_id').eq('post_id',id));
        await syncAudience('concept_classes','post_id',id,selected,links.map(link=>link.class_id));
        const retained=new Set(layout.map(block=>block.path));
        const obsolete=(row?.concept_files??[]).filter(file=>!retained.has(file.path));
        await removeFiles('concept_files',obsolete).catch(()=>{});
      }
      if(visible) await unwrap(query(tab).update({published:true}).eq('id',id));
      editing=id;
      await render();
    });
  }
  function lessonAttachmentRow(){
    return `<div class="lesson-file" data-lesson-attachment>
      ${field('PDF·MP4 첨부',input('lesson_file','','type="file" accept=".pdf,.mp4,application/pdf,video/mp4"'))}
      ${field('자료 설명',input('lesson_description','','type="text" maxlength="120" placeholder="예: 최상위 19쪽 풀이"'))}
      <button type="button" data-remove-lesson-file>첨부 칸 삭제</button>
    </div>`;
  }
  function taskRow(task){
    return `<div class="record lesson-task">${field('숙제 내용',input('task',task.body,'placeholder="예: 최상위 18~20쪽"'))}${field('마감일',input('due',task.due_date,'type="date"'))}<button type="button" data-remove-task aria-label="이 숙제 삭제">삭제</button></div>`;
  }
  await render();
}
