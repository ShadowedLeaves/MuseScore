'use strict';

let scoreId = '';
let scorePagesSum = 0;
let scoreName = '';
let scoreComposer = '';
let firstImage = '';
let abortController = new AbortController();

const allTokens = {};

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (req && req.scoreData) {
    allTokens[req.scoreData[0]] = req.scoreData[1];
  }
  if (req && req.action === 'openDownloadModal') {
    const btn = document.querySelector('button[name="download"]');
    if (btn) btn.click();
  }
});

let sandbox = null;
let sandboxScript = null;
let tokenAlgorithmAvailable = false;

const prepareSandbox = () => new Promise(resolve => {
  if (sandbox) { resolve(); return; }
  const ifr = document.createElement('iframe');
  ifr.src = chrome.runtime.getURL('sandbox/sandbox.html');
  ifr.style.display = 'none';
  document.body.appendChild(ifr);
  sandbox = ifr;
  ifr.onload = resolve;
});

const executeAlgorithm = () => new Promise(resolve => {
  sandbox.contentWindow.postMessage({ executeScript: sandboxScript }, '*');
  const handler = e => {
    if (typeof e.data === 'object' && e.data.msdExecuteScript !== undefined) {
      window.removeEventListener('message', handler);
      resolve(e.data.msdExecuteScript);
    }
  };
  window.addEventListener('message', handler);
});

const generateTokenInSandbox = (id, type, index) => new Promise(resolve => {
  sandbox.contentWindow.postMessage({ generateToken: { id, type, index } }, '*');
  const handler = e => {
    if (typeof e.data === 'object' && e.data.msdGenerateToken) {
      window.removeEventListener('message', handler);
      resolve(e.data.msdGenerateToken);
    }
  };
  window.addEventListener('message', handler);
});

const getScriptUrlFromDocument = () => {
  for (const link of document.querySelectorAll('link')) {
    if (/https:\/\/musescore\.com\/static\/public\/build\/[\w\/]+\/\d+\/\d+\.\w+.js/.test(link.href)) {
      return link.href;
    }
  }
};

const getScriptStart = n => `(function(modules){var installedModules={};function __webpack_require__(id){if(installedModules[id])return installedModules[id].exports;var module=installedModules[id]={i:id,l:false,exports:{}};modules[id].call(module.exports,module,module.exports,__webpack_require__);module.l=true;return module.exports;}__webpack_require__.m=modules;__webpack_require__.c=installedModules;return __webpack_require__(__webpack_require__.s=${n});})(`;

const initTokenAlgorithm = async () => {
  try {
    const scriptUrl = getScriptUrlFromDocument();
    if (!scriptUrl) return;
    const stored = (await chrome.storage.local.get('tokenAlgorithm')).tokenAlgorithm;
    let scriptData;
    if (stored && stored.url === scriptUrl) {
      scriptData = stored;
    } else {
      let text = await fetch(scriptUrl).then(r => r.text()).catch(() => null);
      if (!text) return;
      const randomToken = text.match(/"([\W\w]{1,50})"\.substr\(0, *4\)/)?.[1];
      if (!randomToken) return;
      let parts = text.split(/, *(\d+): *(?:function)*\([\w,]{1,8}\)(?: *=> *|)\{/);
      let functionNumber;
      for (let i = 0; i < parts.length; i++) {
        if (parts[i].includes('_digestsize') && parts[i].includes('_blocksize')) {
          functionNumber = parts[i - 1];
          break;
        }
      }
      if (!functionNumber) return;
      text = text.replace(/\(self\.[^}]*(?=\{(\d+):)/, getScriptStart(functionNumber));
      text = text.replace(/}}]\)/, '}})')
      text = text.replace(/_digestsize=(\d+),\w+\.exports=function\(/, (m, a) => `_digestsize=${a},window.generateToken=function(`);
      scriptData = { url: scriptUrl, script: text, randomToken };
      await chrome.storage.local.set({ tokenAlgorithm: scriptData });
    }
    sandboxScript = scriptData;
    await prepareSandbox();
    tokenAlgorithmAvailable = await executeAlgorithm();
  } catch (e) {}
};

const delay = ms => new Promise(r => setTimeout(r, ms));

const fetchApiUrl = async (id, token, type, index = 0) => {
  return fetch(`https://musescore.com/api/jmuse?id=${id}&index=${index}&type=${type}`, {
    headers: { authorization: token },
    referrer: location.href
  })
    .then(r => r.ok ? r.json() : null)
    .then(r => r?.info?.url ?? null)
    .catch(() => null);
};

const getMediaUrlWithAlgorithm = async (type, index = 0) => {
  if (!tokenAlgorithmAvailable) return null;
  try {
    const token = await Promise.race([
      generateTokenInSandbox(scoreId, type, index),
      new Promise((_, rej) => setTimeout(() => rej('timeout'), 1500))
    ]);
    if (!token) return null;
    return await fetchApiUrl(scoreId, token, type, index);
  } catch {
    return null;
  }
};

const getMediaUrlFromCache = async (type, index = 0) => {
  const key = `${scoreId}_${type}_${index}`;
  if (allTokens[key]) {
    const url = await fetchApiUrl(scoreId, allTokens[key], type, index);
    if (url) return url;
  }
  return null;
};

const scrapeMp3 = async () => {
  const btn = document.querySelector('button[title="Toggle Play"]');
  if (btn) {
    btn.click();
    await delay(3000);
    btn.click();
    await delay(500);
    if (allTokens[`${scoreId}_mp3_0`]) return;
  }
  const ifr = document.createElement('iframe');
  ifr.src = location.href + '/piano-tutorial';
  ifr.style.cssText = 'width:0;height:0;position:fixed;top:-9999px';
  document.body.appendChild(ifr);
  await new Promise(r => {
    ifr.addEventListener('load', async () => { await delay(4000); r(); });
    setTimeout(r, 15000);
  });
  ifr.remove();
};

const scrapeMidi = async () => {
  const midiBtn = document.querySelector('path[d^="M2 3.875V20.125C2 20.6223"]')
    ?.parentElement?.parentElement;
  if (midiBtn) {
    midiBtn.click();
    const ok = await new Promise(r => {
      if (location.pathname.endsWith('/piano-tutorial')) { r(true); return; }
      const iv = setInterval(() => { if (location.pathname.endsWith('/piano-tutorial')) { clearInterval(iv); r(true); } }, 50);
      setTimeout(() => { clearInterval(iv); r(false); }, 2000);
    });
    if (ok) { await delay(500); midiBtn.click(); return; }
  }
  const ifr = document.createElement('iframe');
  ifr.src = location.href + '/piano-tutorial';
  ifr.style.cssText = 'width:0;height:0;position:fixed;top:-9999px';
  document.body.appendChild(ifr);
  await new Promise(r => {
    ifr.addEventListener('load', async () => { await delay(2000); r(); });
    setTimeout(r, 10000);
  });
};

const isAllImageTokensSet = () => {
  for (let i = 1; i < scorePagesSum; i++) {
    if (!allTokens[`${scoreId}_img_${i}`]) return false;
  }
  return true;
};

const scrapeImages = async () => {
  const imgDiv = document.querySelector('#jmuse-scroller-component')?.parentElement;
  if (imgDiv) {
    document.body.style.overflow = 'hidden';
    imgDiv.style.height = '200000px';
    let rounds = 0;
    while (!isAllImageTokensSet()) {
      await delay(100);
      if (++rounds > 80) break;
    }
    imgDiv.style.height = 'auto';
    document.body.style.overflow = '';
    return;
  }
  const ifr = document.createElement('iframe');
  ifr.src = location.href;
  ifr.style.cssText = 'width:1000px;height:300000px;position:fixed;top:-9999px';
  document.body.appendChild(ifr);
  await new Promise(r => {
    ifr.addEventListener('load', async () => {
      let rounds = 0;
      while (!isAllImageTokensSet()) { await delay(100); if (++rounds > 80) break; }
      r();
    });
    setTimeout(r, 15000);
  });
};

const getMediaUrl = async (type, index = 0) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (abortController.signal.aborted) return null;
    let url = await getMediaUrlWithAlgorithm(type, index);
    if (url) return url;
    if (abortController.signal.aborted) return null;
    url = await getMediaUrlFromCache(type, index);
    if (url) return url;
    if (abortController.signal.aborted) return null;
    if (type === 'mp3') await scrapeMp3();
    else if (type === 'midi') await scrapeMidi();
    else if (type === 'img') await scrapeImages();
    await delay(500);
    url = await getMediaUrlFromCache(type, index);
    if (url) return url;
  }
  return null;
};

const setScoreProps = async () => {
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const obj = JSON.parse(script.textContent);
      if (obj?.['@type'] !== 'MusicComposition') continue;
      if (obj?.thumbnailUrl) firstImage = obj.thumbnailUrl;
      if (obj?.composer?.name) scoreComposer = obj.composer.name.trim();
      if (obj?.name) scoreName = obj.name.trim();
      if (obj?.url) scoreId = obj.url.split('/').pop();
    } catch {}
  }
  if (!firstImage || firstImage.includes('score_0.png')) setFirstImage();
  if (!scoreComposer) scoreComposer = document.querySelector('meta[property="musescore:composer"]')?.content?.trim() || '';
  if (!scoreName) scoreName = document.querySelector('meta[property="og:title"]')?.content?.trim() || 'score';
  if (!scoreId) {
    const url = document.querySelector('meta[property="al:android:url"]')?.content
      ?? document.querySelector('meta[property="og:url"]')?.content;
    if (url) scoreId = url.split('/').pop();
  }
  if (!scorePagesSum) setScorePagesSum();
};

const setFirstImage = () => {
  for (const link of document.querySelectorAll('link[type="image/svg+xml"]')) {
    if (link.href.includes('score_0.svg')) { firstImage = link.href; return; }
  }
  for (const link of document.querySelectorAll('link[type="image/png"]')) {
    if (link.href.includes('score_0.png')) { firstImage = link.href; return; }
  }
};

const setScorePagesSum = (retries = 0) => {
  if (scorePagesSum || retries > 10) return;
  const m1 = document.body.outerHTML.match(/\d+ of (\d+) pages/);
  if (m1) { scorePagesSum = Number(m1[1]); return; }
  const m2 = document.body.outerHTML.match(/Pages<\/h3><\/th><td><div[\w ="]+>(\d+)</);
  if (m2) { scorePagesSum = Number(m2[1]); return; }
  const cls = document.querySelector('#jmuse-scroller-component')?.firstChild?.classList[0];
  if (cls) { scorePagesSum = document.querySelectorAll('.' + cls).length; }
  if (!scorePagesSum) setTimeout(() => setScorePagesSum(retries + 1), 200);
};

const fetchImageData = async url => {
  return fetch(url)
    .then(r => r.blob())
    .then(blob => new Promise((res, rej) => {
      if (blob.type === 'application/xml') { res(''); return; }
      if (blob.type === 'image/svg+xml') { blob.text().then(res); return; }
      const reader = new FileReader();
      reader.onloadend = () => res(reader.result);
      reader.onerror = rej;
      if (blob.type === 'binary/octet-stream') reader.readAsText(blob);
      else reader.readAsDataURL(blob);
    }))
    .catch(() => '');
};

const imgToDataURL = (src) => new Promise((resolve) => {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    canvas.getContext('2d').drawImage(img, 0, 0);
    resolve({ dataUrl: canvas.toDataURL('image/jpeg', 0.92), width: canvas.width, height: canvas.height });
  };
  img.onerror = () => resolve(null);
  img.src = src;
});

const svgToDataURL = async (svgText, fallbackUrl) => {
  const blob = new Blob([svgText], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const result = await imgToDataURL(url);
  URL.revokeObjectURL(url);
  if (result) return result;
  if (fallbackUrl) return imgToDataURL(fallbackUrl.replace('.svg', '.png'));
  return null;
};

const buildPdfBytes = (pages) => {
  const objects = [];
  let objId = 1;
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const catalogId = objId++;
  const pagesId = objId++;

  objects.push({ id: catalogId, content: `<< /Type /Catalog /Pages ${pagesId} 0 R >>` });
  objects.push({ id: pagesId, content: null });
  const pagesPlaceholder = objects.length - 1;

  const pageIds = [];

  for (let i = 0; i < pages.length; i++) {
    const { dataUrl, width, height } = pages[i];
    const base64 = dataUrl.split(',')[1];
    const bytes = atob(base64);
    const byteArray = new Uint8Array(bytes.length);
    for (let j = 0; j < bytes.length; j++) byteArray[j] = bytes.charCodeAt(j);

    const isLandscape = width > height;
    const pw = isLandscape ? pageHeight : pageWidth;
    const ph = isLandscape ? pageWidth : pageHeight;

    const imgId = objId++;
    objects.push({
      id: imgId,
      content: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${byteArray.length} >>`,
      stream: byteArray
    });

    const contentStr = `q ${pw} 0 0 ${ph} 0 0 cm /Im${i} Do Q`;
    const contentBytes = new TextEncoder().encode(contentStr);
    const contentId = objId++;
    objects.push({
      id: contentId,
      content: `<< /Length ${contentBytes.length} >>`,
      stream: contentBytes
    });

    const pageId = objId++;
    objects.push({
      id: pageId,
      content: `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pw} ${ph}] /Contents ${contentId} 0 R /Resources << /XObject << /Im${i} ${imgId} 0 R >> >> >>`
    });
    pageIds.push(pageId);
  }

  objects[pagesPlaceholder].content = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const infoId = objId++;
  objects.push({ id: infoId, content: `<< /Title (${(scoreName || '').replace(/[()\\]/g, '')}) /Producer (MuseScore Downloader) >>` });

  const header = '%PDF-1.4\n';
  const parts = [new TextEncoder().encode(header)];
  const offsets = {};

  for (const obj of objects) {
    offsets[obj.id] = parts.reduce((a, b) => a + b.length, 0);
    parts.push(new TextEncoder().encode(`${obj.id} 0 obj\n`));
    parts.push(new TextEncoder().encode(obj.content + '\n'));
    if (obj.stream) {
      parts.push(new TextEncoder().encode('stream\n'));
      parts.push(obj.stream);
      parts.push(new TextEncoder().encode('\nendstream\n'));
    }
    parts.push(new TextEncoder().encode('endobj\n'));
  }

  const xrefOffset = parts.reduce((a, b) => a + b.length, 0);
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const obj of objects) {
    xref += String(offsets[obj.id]).padStart(10, '0') + ' 00000 n \n';
  }
  parts.push(new TextEncoder().encode(xref));
  parts.push(new TextEncoder().encode(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`));

  const total = parts.reduce((a, b) => a + b.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
};

const buildAndDownloadPdf = async (setStatus) => {
  setStatus('Fetching page 1…', true);

  let firstData = await fetchImageData(firstImage);
  if (/^data:text\/html/.test(firstData)) firstData = await fetchImageData(firstImage.replace('.svg', '.png'));

  let firstConverted;
  if (/^(<svg|<\?xml)/.test(firstData)) {
    firstConverted = await svgToDataURL(firstData, firstImage);
  } else if (/^data:image/.test(firstData)) {
    firstConverted = await new Promise(res => {
      const img = new Image();
      img.onload = () => res({ dataUrl: firstData, width: img.naturalWidth, height: img.naturalHeight });
      img.src = firstData;
    });
  } else {
    firstConverted = await imgToDataURL(firstImage);
  }

  const pageImages = firstConverted ? [firstConverted] : [];

  const total = scorePagesSum || 1;
  for (let i = 0; i < total - 1; i++) {
    if (abortController.signal.aborted) return;
    setStatus(`Fetching page ${i + 2}/${total}…`, true);
    const imgUrl = await getMediaUrl('img', i + 1);
    if (!imgUrl) continue;
    const imgData = await fetchImageData(imgUrl);
    const converted = /^(<svg|<\?xml)/.test(imgData)
      ? await svgToDataURL(imgData, imgUrl)
      : await imgToDataURL(imgUrl);
    if (converted) pageImages.push(converted);
  }

  if (abortController.signal.aborted) return;
  if (pageImages.length === 0) { setStatus('Failed to fetch pages', false); return; }

  setStatus('Building PDF…', true);
  const pdfBytes = buildPdfBytes(pageImages);
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = `${scoreComposer ? scoreComposer + ' - ' : ''}${scoreName}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
  setStatus('PDF downloaded!', false);
};

const downloadFile = async (url, ext, setStatus) => {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('fetch failed');
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${scoreComposer ? scoreComposer + ' - ' : ''}${scoreName}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(blobUrl);
    setStatus(`${ext.toUpperCase()} downloaded!`, false);
  } catch {
    window.location.assign(url);
    setStatus('Download started…', false);
  }
};

let statusEl = null;
let progressEl = null;
let spinnerEl = null;

const setStatus = (msg, loading) => {
  if (!statusEl) return;
  progressEl.textContent = msg;
  statusEl.style.display = msg ? 'flex' : 'none';
  spinnerEl.style.display = loading ? 'inline-block' : 'none';
  if (!loading) setTimeout(() => { if (statusEl) statusEl.style.display = 'none'; }, 4000);
};

const runTask = async (taskFn) => {
  abortController = new AbortController();
  try {
    await taskFn(setStatus);
  } catch (e) {
    if (!abortController.signal.aborted) setStatus('Error: ' + (e.message || 'unknown'), false);
  }
};

let lastUrl = location.href;

const onUrlChange = async () => {
  const newUrl = location.href;
  if (newUrl === lastUrl) return;
  lastUrl = newUrl;
  scoreId = '';
  scorePagesSum = 0;
  scoreName = '';
  scoreComposer = '';
  firstImage = '';
  statusEl = null;
  progressEl = null;
  spinnerEl = null;
  await setScoreProps();
};

const getClickedLabel = (e) => {
  let el = e.target;
  for (let i = 0; i < 6; i++) {
    if (!el) break;
    const label = el.querySelector?.('.q0JKL')?.textContent?.trim()
      || (el.classList?.contains('q0JKL') ? el.textContent?.trim() : null);
    if (label) return label;
    el = el.parentElement;
  }
  return null;
};

const ensureStatusEl = () => {
  if (statusEl && document.contains(statusEl)) return;
  const modal = document.querySelector('section:has(.q0JKL)');
  if (!modal) return;
  statusEl = document.createElement('div');
  statusEl.style.cssText = 'display:none;align-items:center;gap:8px;padding:10px 16px 6px;font-size:12px;color:#6b8fcc;font-family:-apple-system,BlinkMacSystemFont,sans-serif;border-top:1px solid rgba(107,143,204,0.2);margin-top:4px';
  spinnerEl = document.createElement('span');
  spinnerEl.className = 'msd-spinner';
  progressEl = document.createElement('span');
  statusEl.appendChild(spinnerEl);
  statusEl.appendChild(progressEl);
  modal.appendChild(statusEl);
};

const getSubtitleEl = (e) => {
  let el = e.target;
  for (let i = 0; i < 6; i++) {
    if (!el) break;
    const sub = el.querySelector?.('.C4LKv');
    if (sub) return sub;
    if (el.classList?.contains('C4LKv')) return el;
    el = el.parentElement;
  }
  return null;
};

document.addEventListener('click', e => {
  const label = getClickedLabel(e);
  if (!label) return;
  if (!['PDF', 'Audio', 'MIDI'].includes(label)) return;

  e.stopImmediatePropagation();
  e.preventDefault();

  ensureStatusEl();

  const subtitleEl = getSubtitleEl(e);
  const originalSubtitle = subtitleEl?.textContent || '';

  const findSubtitleByLabel = (lbl) => {
    for (const item of document.querySelectorAll('[role="button"]')) {
      if (item.querySelector('.q0JKL')?.textContent?.trim() === lbl) {
        return item.querySelector('.C4LKv');
      }
    }
    return null;
  };

  const setStatusAndSubtitle = (msg, loading) => {
    const el = findSubtitleByLabel(label);
    if (el) el.textContent = msg;
    setStatus(msg, loading);
    if (msg.endsWith('downloaded!')) {
      setTimeout(() => {
        const el = findSubtitleByLabel(label);
        if (el) el.textContent = originalSubtitle;
      }, 5000);
    }
  };

  if (label === 'PDF') {
    setStatusAndSubtitle('Starting…', true);
    runTask(async () => {
      await buildAndDownloadPdf(setStatusAndSubtitle);
    });
  } else if (label === 'Audio') {
    setStatusAndSubtitle('Retrieving MP3…', true);
    runTask(async () => {
      const url = await getMediaUrl('mp3');
      if (!url) { setStatusAndSubtitle('Failed to get MP3', false); return; }
      setStatusAndSubtitle('Downloading MP3…', true);
      await downloadFile(url, 'mp3', setStatusAndSubtitle);
    });
  } else if (label === 'MIDI') {
    setStatusAndSubtitle('Retrieving MIDI…', true);
    runTask(async () => {
      const url = await getMediaUrl('midi');
      if (!url) { setStatusAndSubtitle('Failed to get MIDI', false); return; }
      setStatusAndSubtitle('Downloading MIDI…', true);
      await downloadFile(url, 'mid', setStatusAndSubtitle);
    });
  }
}, true);

const hideUnlockBtn = () => {
  const unlockBtn = document.querySelector('#spinAndWinBannerBtn');
  if (unlockBtn) unlockBtn.style.display = 'none';
};

const dismissBanner = () => {
  const closeBtn = document.querySelector('button[aria-label="Close banner"]');
  if (closeBtn) closeBtn.click();
  hideUnlockBtn();
};

document.addEventListener('click', () => {
  hideUnlockBtn();
  setTimeout(hideUnlockBtn, 1000);
  setTimeout(hideUnlockBtn, 3000);
}, true);

window.addEventListener('load', async () => {
  await initTokenAlgorithm();
  await setScoreProps();
  dismissBanner();
  setTimeout(dismissBanner, 1000);
  setTimeout(dismissBanner, 3000);
  setInterval(onUrlChange, 800);
});
