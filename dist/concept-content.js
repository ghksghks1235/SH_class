const prefix = 'SH_CLASS_BLOCKS_V1\n';
const elements = new Set(['b', 'strong', 'u', 'span', 'font', 'div', 'p', 'br']);
const alignments = ['left', 'center', 'right'];
const colors = /^#[\da-f]{3}(?:[\da-f]{3})?$|^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/i;

export function formatConceptText(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const result = document.createElement('div');
  function copy(source, target) {
    for (const node of source.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        target.append(node.textContent);
        continue;
      }
      if (!(node instanceof HTMLElement)) continue;
      const tag = node.localName;
      if (tag === 'script' || tag === 'style') continue;
      if (!elements.has(tag)) {
        copy(node, target);
        continue;
      }
      const clean = document.createElement(tag === 'font' ? 'span' : tag);
      const color = node.style.color || node.getAttribute('color') || '';
      if (colors.test(color)) clean.style.color = color;
      const align = node.style.textAlign || node.getAttribute('align');
      if (alignments.includes(align)) clean.style.textAlign = align;
      if (['bold', '700'].includes(node.style.fontWeight)) clean.style.fontWeight = 'bold';
      if (node.style.textDecorationLine.includes('underline')) clean.style.textDecorationLine = 'underline';
      copy(node, clean);
      target.append(clean);
    }
  }
  copy(template.content, result);
  return result;
}

export function conceptBlocks(post) {
  const body = post?.body ?? '';
  if (body.startsWith(prefix)) {
    try {
      const blocks = JSON.parse(body.slice(prefix.length));
      if (Array.isArray(blocks) && blocks.every(block =>
        block && (block.type === 'divider' || (block.type === 'text' && typeof block.html === 'string') ||
        (['image', 'video'].includes(block.type) && typeof block.path === 'string'))
      )) return blocks;
    } catch (error) {
      // An unreadable block layout is shown as legacy text.
    }
  }
  return [
    ...(body ? [{type:'text', text:body}] : []),
    ...[...(post?.concept_files ?? [])].sort((a,b)=>a.position-b.position)
      .map(file=>({type:file.kind, path:file.path})),
  ];
}

export const encodeConceptBlocks = blocks => prefix + JSON.stringify(blocks);

export function conceptText(block) {
  const node = formatConceptText(block.html ?? '');
  node.className = 'concept-text';
  if (block.text !== undefined) node.textContent = block.text;
  return node;
}

export function conceptEditor(root, post) {
  const list = root.querySelector('.concept-blocks');
  const files = new Map((post?.concept_files ?? []).map(file=>[file.path,file]));
  const labels = {text:'텍스트', image:'이미지', video:'동영상', divider:'구분선'};
  const commands = [
    ['bold','굵게'], ['underline','밑줄'], ['justifyLeft','왼쪽 정렬'],
    ['justifyCenter','가운데 정렬'], ['justifyRight','오른쪽 정렬'],
  ];
  const state = new WeakMap();
  function updateMoves() {
    for (const card of list.children) {
      card.querySelector('[data-up]').disabled = !card.previousElementSibling;
      card.querySelector('[data-down]').disabled = !card.nextElementSibling;
    }
  }
  function add(block) {
    const card = document.createElement('div');
    card.className = 'concept-edit-block';
    card.innerHTML = `<div class="concept-block-header"><strong>${labels[block.type]}</strong><div class="concept-block-actions">
      <button type="button" data-up aria-label="위로 이동">↑</button><button type="button" data-down aria-label="아래로 이동">↓</button>
      <button type="button" data-remove>삭제</button></div></div>`;
    card.querySelector('[data-up]').onclick = () => {
      if (card.previousElementSibling) list.insertBefore(card,card.previousElementSibling);
      updateMoves();
    };
    card.querySelector('[data-down]').onclick = () => {
      if (card.nextElementSibling) list.insertBefore(card.nextElementSibling,card);
      updateMoves();
    };
    card.querySelector('[data-remove]').onclick = () => { card.remove(); updateMoves(); };
    const entry = {...block};
    state.set(card, entry);
    if (block.type === 'divider') {
      const divider = document.createElement('hr');
      divider.className = 'concept-divider';
      card.append(divider);
    } else if (block.type === 'text') {
      const editor = conceptText(block);
      editor.contentEditable = 'true';
      editor.setAttribute('role','textbox');
      editor.setAttribute('aria-multiline','true');
      editor.setAttribute('aria-label','개념 설명');
      const tools = document.createElement('div');
      tools.className = 'concept-format-tools';
      tools.innerHTML = commands.map(([command,label])=>`<button type="button" data-command="${command}">${label}</button>`).join('') +
        '<label>글자색 <input type="color" value="#b42318"></label>';
      let selection;
      const remember = () => {
        const current = window.getSelection();
        if (current?.rangeCount && editor.contains(current.getRangeAt(0).commonAncestorContainer)) {
          selection = current.getRangeAt(0).cloneRange();
        }
      };
      const apply = (command, value = null) => {
        remember();
        editor.focus();
        if (selection && editor.contains(selection.commonAncestorContainer)) {
          const current = window.getSelection();
          current.removeAllRanges();
          current.addRange(selection);
        }
        document.execCommand('styleWithCSS',false,true);
        document.execCommand(command,false,value);
        remember();
      };
      editor.addEventListener('mouseup',remember);
      editor.addEventListener('keyup',remember);
      editor.addEventListener('blur',remember);
      editor.addEventListener('paste',event=>{
        event.preventDefault();
        document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));
      });
      editor.addEventListener('drop',event=>event.preventDefault());
      for (const button of tools.querySelectorAll('button')) {
        button.onpointerdown = event => { remember(); event.preventDefault(); };
        button.onclick = () => apply(button.dataset.command);
      }
      const color = tools.querySelector('input');
      color.onpointerdown = remember;
      color.onchange = () => apply('foreColor',color.value);
      entry.editor = editor;
      card.append(tools,editor);
    } else {
      const label = document.createElement('label');
      label.textContent = files.get(block.path)?.name ?? `${labels[block.type]} 파일 선택`;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = block.type === 'image' ? '.png,.jpg,.jpeg,.webp,.gif' : '.mp4,.webm,.mov';
      input.required = !block.path;
      label.append(input);
      card.append(label);
      entry.input = input;
      if (block.type === 'video') {
        const loopLabel = document.createElement('label');
        const loop = document.createElement('input');
        loop.type = 'checkbox';
        loop.checked = block.loop === true;
        loopLabel.append(loop, ' 반복 재생');
        card.append(loopLabel);
        entry.loopControl = loop;
      }
    }
    list.append(card);
    updateMoves();
    return card;
  }
  const blocks = conceptBlocks(post);
  for (const block of blocks.length ? blocks : [{type:'text'}]) add(block);
  for (const button of root.querySelectorAll('[data-add-block]')) {
    button.onclick = () => add({type:button.dataset.addBlock}).querySelector('[contenteditable],input[type="file"]')?.focus();
  }
  return () => [...list.children].flatMap(card=>{
    const {type, editor, input, path, loopControl} = state.get(card);
    if (editor) {
      const content = formatConceptText(editor.innerHTML);
      return content.textContent.trim() ? [{type, html:content.innerHTML}] : [];
    }
    const playback = loopControl ? {loop:loopControl.checked} : {};
    if (type === 'divider') return [{type}];
    const file = input.files[0];
    if (file?.size) {
      const extension = file.name.split('.').at(-1).toLowerCase();
      const allowed = type === 'image' ? ['png','jpg','jpeg','webp','gif'] : ['mp4','webm','mov'];
      if (!allowed.includes(extension)) throw new Error(`${labels[type]} 파일 형식을 확인해줘.`);
      return [{type,file,...playback}];
    }
    if (!path) throw new Error(`${labels[type]} 파일을 선택해줘.`);
    return [{type,path,...playback}];
  });
}
