filepath = r'C:\CapiTest\src\main\ipc\system.js'

with open(filepath, 'r', encoding='utf8') as f:
    content = f.read()

# Find the position
idx = content.find("handle('settings:setHardwareAcceleration'")
if idx >= 0:
    print("Found at index:", idx)
    print("Context around match:")
    print(repr(content[idx:idx+250]))
else:
    print("Not found!")
    
# Also try to find the comment
idx2 = content.find("// Reinicia la app")
if idx2 >= 0:
    print("Comment found at index:", idx2)
    print("Context:", repr(content[idx2:idx2+100]))