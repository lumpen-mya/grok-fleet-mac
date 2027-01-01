const { contextBridge, ipcRenderer } = require('electron');
const ask = op => (...a) => ipcRenderer.invoke('fleet', op, ...a);
contextBridge.exposeInMainWorld('fleet', {
  win: process.platform === 'win32',
  ...Object.fromEntries(['start', 'setKey', 'useMya', 'forgetKey', 'web', 'choose', 'rename', 'order', 'remove', 'erase', 'run', 'runEach', 'setLimit', 'joinAi', 'cancel', 'retry', 'resume', 'trash', 'starShown', 'starGo', 'answers', 'reveal', 'login', 'stopLogin', 'secret', 'open', 'place', 'back', 'reload', 'chromeLogin', 'allowChrome', 'webLogout', 'outside', 'link', 'headless', 'small', 'big', 'keep', 'size', 'fold', 'seen', 'asked', 'updateLook', 'updateTake', 'updateApply', 'updateState', 'updateSeen', 'updatePage'].map(op => [op, ask(op)])),
  onState: f => ipcRenderer.on('state', (_, s) => f(s)),
  onView: f => ipcRenderer.on('view', (_, v) => f(v)),
});
