/* global window, document, Blob, Element, FileReader, HTMLAnchorElement */

// Runs before the web app, on the school server's pages and in normal mode only (see DownloadBridge.kt).
// Farabi builds its PDF and Excel files as blobs and clicks a link with a `download` attribute. A WebView
// cannot download blobs, and the page's Content-Security-Policy keeps them from being fetched again, so this
// script remembers them while their address is valid and hands the clicked one to the app.
(() => {
  const bridge = window.farabiAndroidDownloads;
  if (!bridge || window !== window.top) return;

  const CHUNK_BYTES = 256 * 1024;
  const blobs = new Map();
  const createObjectURL = URL.createObjectURL.bind(URL);
  const revokeObjectURL = URL.revokeObjectURL.bind(URL);
  const click = HTMLAnchorElement.prototype.click;

  URL.createObjectURL = (object) => {
    const url = createObjectURL(object);
    if (object instanceof Blob) blobs.set(url, object);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    blobs.delete(url);
    revokeObjectURL(url);
  };

  let lastId = 0;
  let waiting = null;
  bridge.onmessage = (event) => {
    const { id, next } = JSON.parse(event.data);
    if (waiting?.id !== id) return;
    const { resolve } = waiting;
    waiting = null;
    resolve(next);
  };

  const ask = (message) =>
    new Promise((resolve) => {
      waiting = { id: message.id, resolve };
      bridge.postMessage(JSON.stringify(message));
    });

  const toBase64 = (part) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(part);
    });

  // The app answers every message before the next chunk is read, so a large file never piles up. It also
  // checks the size, and answers `next: false` to stop.
  const send = async (blob, name) => {
    lastId += 1;
    const id = lastId;
    let next = await ask({ type: "start", id, name, size: blob.size });
    for (let offset = 0; next && offset < blob.size; offset += CHUNK_BYTES) {
      const data = await toBase64(blob.slice(offset, offset + CHUNK_BYTES));
      // A newer download replaced this one.
      if (id !== lastId) return;
      next = await ask({ type: "chunk", id, data });
    }
    if (next) bridge.postMessage(JSON.stringify({ type: "end", id }));
  };

  const takeOver = (anchor) => {
    const blob = anchor.hasAttribute("download") ? blobs.get(anchor.href) : undefined;
    if (!blob) return false;
    void send(blob, anchor.download);
    return true;
  };

  HTMLAnchorElement.prototype.click = function () {
    if (!takeOver(this)) click.call(this);
  };
  document.addEventListener(
    "click",
    (event) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[download]") : null;
      if (anchor && takeOver(anchor)) event.preventDefault();
    },
    true,
  );
})();
