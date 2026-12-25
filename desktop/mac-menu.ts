import { app, Menu, type BrowserWindow } from 'electron'

export function installMacMenu(showWindow: () => BrowserWindow | undefined) {
  const open = (dialog: 'settings' | 'connection' | 'help' | 'updates') => () => {
    showWindow()?.webContents.send('clouddock:menu', dialog)
  }

  // Leave Cmd+R to the file pane so refreshing a list never reloads the transfer queue.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [
      { role: 'about', label: '关于 ' + app.name },
      { id: 'updates', label: '检查更新…', click: open('updates') },
      { type: 'separator' },
      { id: 'settings', label: '偏好设置…', accelerator: 'Command+,', click: open('settings') },
      { type: 'separator' },
      { role: 'services', label: '服务' },
      { type: 'separator' },
      { role: 'hide', label: '隐藏 ' + app.name },
      { role: 'hideOthers', label: '隐藏其他应用' },
      { role: 'unhide', label: '显示全部' },
      { type: 'separator' },
      { role: 'quit', label: '退出 ' + app.name }
    ] },
    { label: '文件', submenu: [
      { id: 'connection', label: '新建连接…', accelerator: 'Command+N', click: open('connection') },
      { type: 'separator' },
      { role: 'close', label: '关闭窗口' }
    ] },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' },
      { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' },
      { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }
    ] },
    { label: '显示', submenu: [{ role: 'togglefullscreen', label: '切换全屏' }] },
    { role: 'windowMenu', label: '窗口', submenu: [
      { role: 'minimize', label: '最小化' },
      { role: 'zoom', label: '缩放' },
      { type: 'separator' },
      { label: '显示主窗口', click: showWindow }
    ] },
    { role: 'help', label: '帮助', submenu: [
      { id: 'help', label: '使用帮助', click: open('help') }
    ] }
  ]))
}
