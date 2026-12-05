import re

filepath = r'C:\CapiTest\src\renderer\index.html'

with open(filepath, 'r', encoding='utf8') as f:
    content = f.read()

# Replace id="keyModal" with id="prefsModal" in the modal section
# Looking for the specific pattern: the modal div with id="keyModal"
old_pattern = 'id="keyModal"'
new_pattern = 'id="prefsModal"'

if old_pattern in content:
    content = content.replace(old_pattern, new_pattern, 1)  # Only replace first occurrence
    with open(filepath, 'w', encoding='utf8') as f:
        f.write(content)
    print('SUCCESS: Modal ID changed from keyModal to prefsModal')
else:
    print('FAILED: pattern not found')
    # Show what's around keyModal
    idx = content.find('id="keyModal"')
    if idx >= 0:
        print('Found at index', idx)
        print('Context:', repr(content[idx:idx+30]))