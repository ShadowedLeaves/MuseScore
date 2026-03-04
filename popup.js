const msg = document.getElementById('msg');
const btn = document.getElementById('btn');

chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (!tab || !/^https?:\/\/musescore\.com\//.test(tab.url)) {
    msg.textContent = 'Navigate to a MuseScore score page to use this extension!';
    return;
  }

  if (!/musescore\.com\/(?:user\/\d+|\w+)\/scores\/\d+/.test(tab.url)) {
    msg.textContent = 'Open a specific score on MuseScore to download it.';
    return;
  }

  msg.textContent = 'Click below to download this score in your desired format!';
  btn.style.display = 'block';

  btn.addEventListener('click', () => {
    chrome.tabs.sendMessage(tab.id, { action: 'openDownloadModal' });
    window.close();
  });
});
