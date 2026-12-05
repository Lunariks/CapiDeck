import subprocess
import sys

filepath = r'C:\CapiTest\src\main\ipc\system.js'

with open(filepath, 'r', encoding='utf8') as f:
    content = f.read()

# Find the position to insert after hardwareAcceleration settings
old_block = """  handle('settings:setHardwareAcceleration', async (on) => {
    store.set('hardwareAcceleration', Boolean(on))
    return true
  }
  // Reinicia la app"""

new_block = """  handle('settings:setHardwareAcceleration', async (on) => {
    store.set('hardwareAcceleration', Boolean(on))
    return true
  })
  /** Formato de conversión por defecto: 'webp' o 'png' */
  handle('settings:getConversionFormat', async () => {
    return { ok: true, data: store.get('conversionFormat') || 'webp' }
  })
  handle('settings:setConversionFormat', async (format) => {
    const valid = ['webp', 'png'].includes(format) ? format : 'webp'
    store.set('conversionFormat', valid)
    return { ok: true }
  }
  // Reinicia la app"""

if old_block in content:
    content = content.replace(old_block, new_block)
    with open(filepath, 'w', encoding='utf8') as f:
        f.write(content)
    print('SUCCESS: File modified')
else:
    print('FAILED: Old block not found')
    # Try to find what's actually there
    idx = content.find("handle('settings:setHardwareAcceleration'")
    if idx >= 0:
        print('Found at index', idx)
        print('Context:', repr(content[idx:idx+200]))