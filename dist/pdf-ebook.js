const libraryUrl = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';

export async function openDesktopPdf(name, loadFile, openInline) {
  const mobile = navigator.userAgentData?.mobile
    || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    || matchMedia('(pointer: coarse)').matches;
  if (mobile || typeof BroadcastChannel === 'undefined') return openInline();
  const ticket = crypto.randomUUID();
  const channel = new BroadcastChannel('lesson-pdf-'+ticket);
  const url = new URL('./pdf-ebook.html?v=6', import.meta.url);
  url.hash = ticket;
  const tab = window.open(url.href, '_blank');
  if (!tab) {
    channel.close();
    return openInline();
  }

  let claimed = false;
  const timeout = setTimeout(() => {
    channel.close();
    if (!tab.closed) {
      tab.close();
      openInline();
    }
  }, 8000);
  channel.onmessage = async ({data}) => {
    if (claimed || data !== 'ready') return;
    claimed = true;
    clearTimeout(timeout);
    try {
      channel.postMessage({name,file:await loadFile()});
    } catch {
      channel.postMessage({error:true});
    } finally {
      channel.close();
    }
  };
}

export function receiveDesktopPdf() {
  const ticket = location.hash.slice(1);
  if (!/^[a-f0-9-]{36}$/.test(ticket)) return;
  const channel = new BroadcastChannel('lesson-pdf-'+ticket);
  const announce = () => channel.postMessage('ready');
  const ping = setInterval(announce,250);
  const close = () => {
    clearInterval(ping);
    channel.close();
  };
  channel.onmessage = ({data}) => {
    if (!data?.file && !data?.error) return;
    close();
    if (data.error) {
      document.body.textContent = 'PDF를 불러오지 못했습니다. 탭을 닫고 다시 열어주세요.';
      return;
    }
    renderDesktopPdf(data.name, data.file);
  };
  window.addEventListener('pagehide',close,{once:true});
  announce();
}

async function renderDesktopPdf(name, file) {
  const tab = window;
  const doc = document;
  doc.title = name;
  doc.documentElement.lang = 'ko';
  const style = doc.createElement('style');
  style.textContent = `
    body{margin:0;font:16px system-ui,sans-serif;background:#eef0f3;color:#222}
    nav{display:flex;justify-content:center;gap:.25rem;width:fit-content;margin:.25rem auto;padding:.2rem .3rem;background:#E9E5E3;border-radius:.35rem}
    button{font:inherit;font-size:.875rem;line-height:1.2;padding:.25rem .5rem;background:#FFFFFF;color:#292524;border:1px solid #A8A29E;border-radius:.25rem;cursor:pointer}
    .pdf-page-count{align-self:center;min-width:3.5em;text-align:center;font-size:.875rem;font-variant-numeric:tabular-nums;color:#57534E}
    button:disabled{opacity:.55;cursor:default}
    main{height:calc(100dvh - 2.8rem);overflow:auto}
    canvas{display:block;margin:auto}
    #status{text-align:center;margin:.5rem}
    #status:empty{display:none}
    .print-pages{display:none}
    @media print{
      @page{margin:8mm}
      body{background:white}
      nav,main,#status{display:none}
      .print-pages{display:block}
      .print-pages img{display:block;margin:auto;max-width:100%;max-height:95vh;break-after:page}
      .print-pages img:last-child{break-after:auto}
    }`;
  doc.head.append(style);
  doc.body.innerHTML = '<nav aria-label="PDF 도구"><button disabled>이전쪽</button><span class="pdf-page-count" role="status" aria-label="쪽 번호">—</span><button disabled>다음쪽</button><button disabled>인쇄</button><button aria-label="축소" disabled>−</button><button aria-label="확대" disabled>+</button></nav><p id="status" role="status">PDF를 불러오는 중입니다.</p><main aria-label="PDF 페이지"></main>';

  const [prev,next,print,zoomOut,zoomIn] = doc.querySelectorAll('button');
  const stage = doc.querySelector('main');
  const status = doc.querySelector('#status');
  const pageCount = doc.querySelector('.pdf-page-count');
  let task;
  let visibleRender;
  let closed = false;
  let resize;
  const printUrls = [];
  const releasePrintUrls = () => {
    for (const url of printUrls.splice(0)) tab.URL.revokeObjectURL(url);
  };
  tab.addEventListener('pagehide', () => {
    closed = true;
    resize?.disconnect();
    visibleRender?.cancel();
    task?.destroy().catch(() => {});
    releasePrintUrls();
  }, {once:true});

  try {
    const library = await import(libraryUrl+'/build/pdf.mjs');
    const data = await file.arrayBuffer();
    if (closed) return;
    library.GlobalWorkerOptions.workerSrc = libraryUrl+'/build/pdf.worker.mjs';
    task = library.getDocument({data,isEvalSupported:false,cMapUrl:libraryUrl+'/cmaps/',
      cMapPacked:true,standardFontDataUrl:libraryUrl+'/standard_fonts/'});
    const pdf = await task.promise;
    let number = 1;
    let zoom = 1;
    let revision = 0;

    function render(page, scale, density = 1) {
      const viewport = page.getViewport({scale});
      const canvas = doc.createElement('canvas');
      canvas.width = Math.max(1,Math.ceil(viewport.width*density));
      canvas.height = Math.max(1,Math.ceil(viewport.height*density));
      canvas.style.width = viewport.width+'px';
      canvas.style.height = viewport.height+'px';
      const renderTask = page.render({canvasContext:canvas.getContext('2d'),viewport,
        transform:[density,0,0,density,0,0]});
      return {canvas,renderTask};
    }

    async function showPage() {
      const request = ++revision;
      const pageNumber = number;
      pageCount.textContent = pageNumber + ' / ' + pdf.numPages;
      visibleRender?.cancel();
      prev.disabled = pageNumber === 1;
      next.disabled = pageNumber === pdf.numPages;
      zoomOut.disabled = zoom <= 0.75;
      zoomIn.disabled = zoom >= 3;
      try {
        const page = await pdf.getPage(pageNumber);
        if (closed || request !== revision) return;
        const natural = page.getViewport({scale:1});
        const fit = Math.max(.01,Math.min(stage.clientWidth/natural.width,stage.clientHeight/natural.height));
        const scale = fit * zoom;
        const density = Math.min(tab.devicePixelRatio || 1,2,Math.sqrt(12000000/(natural.width*natural.height*scale*scale)));
        const {canvas,renderTask} = render(page,scale,density);
        visibleRender = renderTask;
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label',pageNumber+' / '+pdf.numPages+'쪽');
        await renderTask.promise;
        if (!closed && request === revision) stage.replaceChildren(canvas);
      } catch (error) {
        if (!closed && request === revision && error.name !== 'RenderingCancelledException') {
          status.textContent = '이 쪽을 표시하지 못했습니다.';
        }
      }
    }

    function turn(step) {
      const target = number + step;
      if (target < 1 || target > pdf.numPages) return;
      number = target;
      stage.scrollTop = 0;
      showPage();
    }
    function resizePage(step) {
      zoom = Math.min(3, Math.max(0.75, zoom + step));
      showPage();
    }
    prev.onclick = () => turn(-1);
    next.onclick = () => turn(1);
    zoomOut.onclick = () => resizePage(-0.25);
    zoomIn.onclick = () => resizePage(0.25);
    resize = new tab.ResizeObserver(showPage);
    resize.observe(stage);
    status.textContent = '';
    print.disabled = false;
    print.onclick = async () => {
      print.disabled = true;
      status.textContent = '인쇄를 준비하고 있습니다.';
      const pages = doc.createElement('section');
      pages.className = 'print-pages';
      const cleanup = () => {
        pages.remove();
        releasePrintUrls();
        print.disabled = false;
      };
      try {
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const natural = page.getViewport({scale:1});
          const {canvas,renderTask} = render(page,1800/Math.max(natural.width,natural.height));
          await renderTask.promise;
          const blob = await new Promise(resolve => canvas.toBlob(resolve));
          canvas.width = canvas.height = 0;
          if (closed) return;
          if (!blob) throw new Error('Unable to prepare print page');
          const image = doc.createElement('img');
          image.src = tab.URL.createObjectURL(blob);
          printUrls.push(image.src);
          await image.decode();
          pages.append(image);
        }
        if (closed) return;
        doc.body.append(pages);
        status.textContent = '';
        tab.addEventListener('afterprint',cleanup,{once:true});
        tab.print();
      } catch {
        tab.removeEventListener('afterprint',cleanup);
        cleanup();
        if (!closed) status.textContent = '인쇄를 준비하지 못했습니다. 다시 시도해주세요.';
      }
    };
  } catch {
    if (!closed) status.textContent = 'PDF를 불러오지 못했습니다. 탭을 닫고 다시 열어주세요.';
  }
}
