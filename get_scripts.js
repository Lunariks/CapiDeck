const https = require('https');
https.get('https://lectorxd.com/grupos/noneone-scan/subir', (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    const matches = data.match(/<script[^>]*src=["'][^"']+["']/g);
    if (matches) matches.forEach(m => console.log(m));
    else console.log('NO_SCRIPT_SRCS_FOUND');
  });
});