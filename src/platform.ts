export const desktopPlatform = new URLSearchParams(location.search).get('desktop')
export const mac = desktopPlatform === 'mac'
export const pathShortcut = mac ? '⌘L' : 'Ctrl + L'
