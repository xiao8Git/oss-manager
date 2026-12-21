import { ipcRenderer } from 'electron'

// One-way menu actions only. The web page never receives Electron or the IPC event.
ipcRenderer.on('clouddock:menu', (_event, dialog: string) => {
  window.dispatchEvent(new CustomEvent('clouddock:menu', { detail: dialog }))
})
