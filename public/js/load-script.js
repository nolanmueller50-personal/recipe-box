// Load a library from a CDN only when it's needed, pinned with a subresource
// integrity hash so a changed file is refused by the browser.
const loading = new Map();

export function loadScript(url, integrity, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!loading.has(url)) {
    loading.set(url, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.integrity = integrity;
      s.crossOrigin = 'anonymous';
      s.onload = () => (window[globalName] ? resolve(window[globalName]) : reject(new Error(`${globalName} did not load.`)));
      s.onerror = () => {
        loading.delete(url);
        s.remove();
        reject(new Error("Couldn't load a part of the app that's needed for this. Check your internet connection and try again."));
      };
      document.head.appendChild(s);
    }));
  }
  return loading.get(url);
}
