chrome.webRequest.onSendHeaders.addListener(
  async ({ url, requestHeaders }) => {
    const search = new URL(url).searchParams;
    const id = search.get('id');
    const index = search.get('index');
    const type = search.get('type');

    if (!id || !index || !type) return;

    const token = requestHeaders.find(e => e.name === 'Authorization')?.value;
    if (!token) return;

    const tabs = await chrome.tabs.query({ url: 'https://musescore.com/*' });
    for (const tab of tabs) {
      chrome.tabs.sendMessage(tab.id, {
        scoreData: [`${id}_${type}_${index}`, token]
      }).catch(() => {});
    }
  },
  { urls: ['https://musescore.com/api/jmuse*'] },
  ['requestHeaders']
);
