$html = Invoke-WebRequest -Uri 'https://lectorxd.com/grupos/noneone-scan/subir' -UseBasicParsing | Select-Object -ExpandProperty Content
$matches = [regex]::Matches($html, '<script[^>]*src=["'']([^'"']+)["'']')
$matches | ForEach-Object { $_.Groups[1].Value }