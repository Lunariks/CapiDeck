import os

filepath = 'C:\\CapiTest\\src\\main\\ipc\\system.js'

with open(filepath, 'r', encoding='utf8') as f:
    content = f.read()

old_block = """handle('settings:setHardwareAcceleration', async (on) => {
    store.set('hardwareAcceleration', Boolean(on))
    return true
  })\n  // Reinicia la app"""

new_block = """handle('settings:setHardwareAcceleration', async (on) => {
    store.set('hardwareAcceleration', Boolean(on))
    return true
  })\n  /** Formato de conversión por defecto: 'webp' o 'png' */\n  handle('settings:getConversionFormat', async () => {
    return { ok: true, data: store.get('conversionFormat') || 'webp' }
  })\n  handle('settings:setConversionFormat', async (format) => {
    const valid = ['webp', 'png'].includes(format) ? format : 'webp'
    store.set('conversionFormat', valid)
    return { ok: true }
  })\n  // Reinicia la app"""

if old_block in content:
    content = content.replace(old_block, new_block)
    with open(filepath, 'w', encoding='utf8') as f:
        f.write(content)
    print('File modified successfully')
else:
    print('Old block not found - checking content...')
    # Print relevant portion
    idx = content.find("handle('settings:setHardwareAcceleration'")
    if idx >= 0:
        print(content[idx:idx+500])