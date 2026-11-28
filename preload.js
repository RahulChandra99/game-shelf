// The only bridge between the shelf page and the app. Covers and screenshots live in the data
// folder (%APPDATA%\Game Shelf\covers) and are served through the shelf-asset:// protocol.
const { contextBridge, ipcRenderer } = require('electron');

const asset = (rel) => `shelf-asset://covers/${rel.split('/').map(encodeURIComponent).join('/')}`;

contextBridge.exposeInMainWorld('shelfAPI', {
  getLibrary: () => ipcRenderer.invoke('get-library'),
  getInfo: () => ipcRenderer.invoke('get-info'),
  launch: (game) => ipcRenderer.invoke('launch', game.key),
  coverUrl: (file, v) => `${asset(file)}${v ? `?v=${v}` : ''}`,
  assetUrl: asset,
  getDetails: (key) => ipcRenderer.invoke('get-details', key),
  onLibraryChanged: (cb) => ipcRenderer.on('library-changed', () => cb()),
  onPlay: (cb) => ipcRenderer.on('play', (_e, key) => cb(key)),
  onLaunchStatus: (cb) => ipcRenderer.on('launch-status', (_e, s) => cb(s)),
  gameMenu: (key) => ipcRenderer.send('game-menu', key),
  shelfMenu: () => ipcRenderer.send('shelf-menu'),
  hideShelf: () => ipcRenderer.send('hide-shelf'),
  toggleFavourite: (key) => ipcRenderer.send('toggle-favourite', key),
  arrangeMenu: () => ipcRenderer.send('arrange-menu'),
  themeMenu: () => ipcRenderer.send('theme-menu'),
  setShopName: (name) => ipcRenderer.invoke('set-shop-name', name),
  onShopNameEdit: (cb) => ipcRenderer.on('shop-name-edit', () => cb()),
  hoverMenu: () => ipcRenderer.send('hover-menu'),
  onHoverSound: (cb) => ipcRenderer.on('hover-sound', (_e, id) => cb(id)),
  setup: {
    get: () => ipcRenderer.invoke('setup-get'),
    chooseFolder: () => ipcRenderer.invoke('setup-choose-folder'),
    makeGamesFolder: () => ipcRenderer.invoke('setup-make-games-folder'),
    apply: (s) => ipcRenderer.invoke('setup-apply', s),
    setDisplay: (id) => ipcRenderer.invoke('setup-display', id),
    setAutostart: (on) => ipcRenderer.invoke('setup-autostart', on),
    openFolder: (p) => ipcRenderer.invoke('setup-open-folder', p),
    start: () => ipcRenderer.send('setup-start'),
    done: () => ipcRenderer.send('setup-done'),
  },
  onShowGuide: (cb) => ipcRenderer.on('show-guide', () => cb()),
  coverSearch: (term) => ipcRenderer.invoke('cover-search', term),
  coverPick: (key, choice) => ipcRenderer.invoke('cover-pick', { key, ...choice }),
  onCoverPicker: (cb) => ipcRenderer.on('cover-picker', (_e, key) => cb(key)),
  onCoverStatus: (cb) => ipcRenderer.on('cover-status', (_e, s) => cb(s)),
  later: {
    get: () => ipcRenderer.invoke('later-get'),
    add: (item) => ipcRenderer.invoke('later-add', item),
    remove: (id) => ipcRenderer.invoke('later-remove', id),
    move: (id, dir) => ipcRenderer.invoke('later-move', { id, dir }),
    retryCover: (id) => ipcRenderer.invoke('later-retry-cover', id),
    onChanged: (cb) => ipcRenderer.on('later-changed', () => cb()),
    onToast: (cb) => ipcRenderer.on('later-toast', (_e, t) => cb(t)),
  },
});
